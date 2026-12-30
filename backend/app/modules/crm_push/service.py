"""CRM 线索推送的编排、状态机和人工处理。

发送采用保守的至多一次策略：CRM 没有幂等键和查询接口，因此只有明确没有创建
流程的失败才自动重试；超时、5xx、响应缺 ID 或发送中进程退出都停在 UNCERTAIN，
必须人工核对后再决定是否重发。
"""

from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import logging
from uuid import uuid4

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.datetime import to_beijing_iso
from app.core.enums import CrmPushStatus
from app.db.mixins import utcnow
from app.integrations.crm.client import (
    CrmClient,
    CrmClientError,
    CrmClientProtocol,
    CrmRejectedError,
    CrmStartResult,
    CrmTemporaryError,
    CrmTokenError,
    CrmUncertainError,
    build_workflow_request,
)
from app.modules.crm_push.mapping import (
    LeadEvaluation,
    LeadSnapshot,
    build_crm_data,
    evaluate_lead,
)
from app.modules.crm_push.models import CrmPushState, LeadCrmPush
from app.modules.crm_push.repository import CrmPushRepository
from app.modules.lead.models import SalesLead

logger = logging.getLogger(__name__)
BACKFILL_STATE_KEY = "default"


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class CrmPushError(Exception):
    """CRM 推送业务错误。"""


class CrmPushDisabledError(CrmPushError):
    pass


class CrmPushNotFoundError(CrmPushError):
    pass


class CrmPushStateError(CrmPushError):
    pass


@dataclass
class DryRunReport:
    total_leads: int = 0
    eligible_leads: int = 0
    new_candidates: int = 0
    existing_unsubmitted: int = 0
    push_by_status: dict[str, int] = field(default_factory=dict)
    skip_reasons: dict[str, int] = field(default_factory=dict)


@dataclass
class RunSummary:
    created: int = 0
    recovered: int = 0
    attempted: int = 0
    submitted: int = 0
    rejected: int = 0
    uncertain: int = 0
    retry_scheduled: int = 0
    failed: int = 0
    late_ignored: int = 0
    backfill_completed: bool = False


class CrmPushService:
    def __init__(
        self,
        db: Session,
        *,
        settings: Settings | None = None,
        client: CrmClientProtocol | None = None,
    ):
        self.db = db
        self.settings = settings or get_settings()
        self.client = client
        self.repository = CrmPushRepository(db)

    @property
    def allowed_statuses(self) -> set[str]:
        return set(self.settings.crm_allowed_lead_status_list)

    def _evaluate(self, snapshot: LeadSnapshot) -> LeadEvaluation:
        return evaluate_lead(snapshot, self.allowed_statuses)

    def dry_run(self) -> DryRunReport:
        """只读统计当前符合条件、待新建任务和跳过的线索。"""
        snapshots = self.repository.list_lead_snapshots()
        existing = self.repository.existing_lead_ids()
        status_by_lead = self.repository.push_status_by_lead_id()
        report = DryRunReport(
            total_leads=len(snapshots),
            push_by_status=self.repository.count_by_status(),
        )
        skip_counter: Counter[str] = Counter()
        for snapshot in snapshots:
            evaluation = self._evaluate(snapshot)
            if not evaluation.eligible:
                skip_counter[evaluation.reason or "unknown"] += 1
                continue
            report.eligible_leads += 1
            if snapshot.lead_id not in existing:
                report.new_candidates += 1
            elif status_by_lead.get(snapshot.lead_id) != CrmPushStatus.SUBMITTED:
                report.existing_unsubmitted += 1
        report.skip_reasons = dict(sorted(skip_counter.items()))
        return report

    def discover_eligible(self) -> int:
        """为尚未建账的合格线索创建 PENDING 任务，不发送任何请求。"""
        snapshots = self.repository.list_lead_snapshots(statuses=list(self.allowed_statuses))
        existing = self.repository.existing_lead_ids()
        created = 0
        for snapshot in snapshots:
            if snapshot.lead_id in existing:
                continue
            evaluation = self._evaluate(snapshot)
            if not evaluation.eligible:
                continue
            push = LeadCrmPush(
                lead_id=snapshot.lead_id,
                status=CrmPushStatus.PENDING,
                attempt_count=0,
                # 空值表示立即到期，避免 MySQL DATETIME(0) 对当前时间四舍五入后
                # 新任务在同一轮 run 中不被领取。
                next_attempt_at=None,
            )
            try:
                with self.db.begin_nested():
                    self.db.add(push)
                    self.db.flush()
            except IntegrityError:
                # 另一个进程可能已经为同一线索建账；唯一约束保证只保留一条任务。
                if push in self.db:
                    self.db.expunge(push)
                existing.add(snapshot.lead_id)
                continue
            existing.add(snapshot.lead_id)
            created += 1
        self.db.commit()
        return created

    def _recover_expired_leases(self, now: datetime) -> int:
        # 用行锁恢复租约，避免与正在回写成功结果的 worker 互相覆盖。
        # SKIP LOCKED 让正被其它进程处理的记录留到下一轮，而不是等待长事务。
        rows = self.db.scalars(
            select(LeadCrmPush)
            .where(
                LeadCrmPush.status == CrmPushStatus.SENDING,
                or_(
                    LeadCrmPush.lease_expires_at.is_(None),
                    LeadCrmPush.lease_expires_at <= now,
                ),
            )
            .with_for_update(skip_locked=True)
        ).all()
        for row in rows:
            row.status = CrmPushStatus.UNCERTAIN
            row.lease_expires_at = None
            row.lease_token = None
            row.next_attempt_at = None
            row.rearm_not_before = now + timedelta(
                seconds=self.settings.crm_uncertain_rearm_grace_seconds
            )
            row.last_error_code = "CRM_LEASE_EXPIRED"
            row.last_error_message = (
                "worker lease expired while sending; verify the workflow in CRM before retrying"
            )
        if rows:
            self.db.commit()
        else:
            self.db.rollback()
        return len(rows)

    def _claim_next(self, now: datetime) -> LeadCrmPush | None:
        """原子领取一条到期任务，并在提交 SENDING 前按当前数据生成请求。"""
        while True:
            row = self.db.scalars(
                select(LeadCrmPush)
                .where(
                    LeadCrmPush.status == CrmPushStatus.PENDING,
                    or_(
                        LeadCrmPush.next_attempt_at.is_(None),
                        LeadCrmPush.next_attempt_at <= now,
                    ),
                )
                .order_by(LeadCrmPush.created_at.asc(), LeadCrmPush.id.asc())
                .limit(1)
                .with_for_update(skip_locked=True)
            ).first()
            if row is None:
                self.db.rollback()
                return None

            snapshot = self.repository.get_lead_snapshot(row.lead_id)
            evaluation = self._evaluate(snapshot) if snapshot is not None else None
            if evaluation is None or not evaluation.eligible:
                # 线索在建账后发生变化而不再合格：本次不调用 CRM，下一轮再判断。
                row.next_attempt_at = now + timedelta(
                    seconds=self.settings.crm_retry_delay_seconds
                )
                row.lease_expires_at = None
                row.lease_token = None
                row.last_error_code = "LEAD_NOT_ELIGIBLE"
                row.last_error_message = (
                    evaluation.reason if evaluation is not None else "lead_not_found"
                )
                self.db.commit()
                continue

            data = build_crm_data(evaluation)
            request_payload = build_workflow_request(
                data,
                user_id=self._required_setting("crm_user_id"),
                department_id=self._required_setting("crm_department_id"),
            )
            row.status = CrmPushStatus.SENDING
            row.attempt_count = (row.attempt_count or 0) + 1
            row.trace_invocation_record_id = evaluation.snapshot.invocation_record_id
            row.source_updated_at = evaluation.snapshot.updated_at
            row.request_payload = request_payload
            row.last_attempt_at = now
            row.lease_expires_at = now + timedelta(seconds=self.settings.crm_lease_seconds)
            row.lease_token = uuid4().hex
            row.next_attempt_at = None
            row.rearm_not_before = None
            row.last_error_code = None
            row.last_error_message = None
            row.last_http_status = None
            self.db.commit()
            return row

    def _required_setting(self, name: str) -> str:
        value = getattr(self.settings, name)
        if not value or not str(value).strip():
            raise CrmPushError(f"CRM push setting is missing: {name}")
        return str(value).strip()

    def _mark_safe_failure(
        self,
        row: LeadCrmPush,
        error: CrmClientError,
        now: datetime,
    ) -> CrmPushStatus:
        row.last_http_status = error.http_status
        row.last_error_code = error.code
        row.last_error_message = error.message
        row.lease_expires_at = None
        row.lease_token = None
        row.next_attempt_at = None
        row.rearm_not_before = None
        if row.attempt_count >= self.settings.crm_max_attempts:
            row.status = CrmPushStatus.FAILED
            return CrmPushStatus.FAILED
        row.status = CrmPushStatus.PENDING
        row.next_attempt_at = now + timedelta(seconds=self.settings.crm_retry_delay_seconds)
        return CrmPushStatus.PENDING

    def _mark_rejected(self, row: LeadCrmPush, error: CrmClientError) -> None:
        row.status = CrmPushStatus.REJECTED
        row.lease_expires_at = None
        row.lease_token = None
        row.next_attempt_at = None
        row.rearm_not_before = None
        row.last_http_status = error.http_status
        row.last_error_code = error.code
        row.last_error_message = error.message

    def _mark_uncertain(
        self,
        row: LeadCrmPush,
        error: CrmClientError,
        now: datetime,
    ) -> None:
        row.status = CrmPushStatus.UNCERTAIN
        row.lease_expires_at = None
        row.lease_token = None
        row.next_attempt_at = None
        row.rearm_not_before = now + timedelta(
            seconds=self.settings.crm_uncertain_rearm_grace_seconds
        )
        row.last_http_status = error.http_status
        row.last_error_code = error.code
        row.last_error_message = error.message

    def _send_claimed(
        self,
        row: LeadCrmPush,
        client: CrmClientProtocol,
    ) -> CrmPushStatus | None:
        """发送已领取任务，并只在仍持有租约时回写结果。

        HTTP 调用期间不持有数据库事务锁。返回前用行锁重新读取任务并校验令牌：
        如果租约已过期并被其他进程改为 UNCERTAIN，本进程的迟到结果必须丢弃，
        不得覆盖别人已经写入的状态。返回 None 表示迟到结果被忽略。
        """
        push_id = row.id
        lead_id = row.lead_id
        owned_lease_token = row.lease_token
        outcome_kind: str
        outcome_value: CrmStartResult | CrmClientError | Exception | None = None
        unexpected_error: Exception | None = None
        try:
            outcome_kind = "success"
            outcome_value = client.start_workflow(row.request_payload or {})
        except CrmTokenError as exc:
            outcome_kind = "token"
            outcome_value = exc
        except CrmTemporaryError as exc:
            outcome_kind = "temporary"
            outcome_value = exc
        except CrmRejectedError as exc:
            outcome_kind = "rejected"
            outcome_value = exc
        except CrmUncertainError as exc:
            outcome_kind = "uncertain"
            outcome_value = exc
        except Exception as exc:
            # 请求可能已经发出；任何未知异常都不能自动重试。只记录异常类型，
            # 避免底层异常文本意外带出请求内容或凭据。
            outcome_kind = "unexpected"
            unexpected_error = exc
            outcome_value = CrmUncertainError(
                "CRM_UNEXPECTED_CLIENT_ERROR",
                "unexpected error while calling CRM",
            )

        now = utcnow()
        current = self.db.get(
            LeadCrmPush,
            push_id,
            populate_existing=True,
            with_for_update=True,
        )
        if (
            current is None
            or not owned_lease_token
            or current.status != CrmPushStatus.SENDING
            or current.lease_token != owned_lease_token
        ):
            self.db.rollback()
            late_workflow_id = (
                outcome_value.workflow_instance_id
                if outcome_kind == "success" and isinstance(outcome_value, CrmStartResult)
                else None
            )
            logger.warning(
                "CRM push lead=%s late result ignored kind=%s current_status=%s workflow=%s",
                lead_id,
                outcome_kind,
                current.status if current is not None else "missing",
                late_workflow_id or "-",
            )
            if outcome_kind == "token" and isinstance(outcome_value, CrmTokenError):
                raise outcome_value
            return None

        if outcome_kind == "success":
            result = outcome_value
            if not isinstance(result, CrmStartResult):
                unexpected_error = TypeError("successful CRM call returned an invalid result")
                outcome_value = CrmUncertainError(
                    "CRM_UNEXPECTED_CLIENT_ERROR",
                    "unexpected error while calling CRM",
                )
            else:
                current.status = CrmPushStatus.SUBMITTED
                current.workflow_instance_id = result.workflow_instance_id
                current.work_item_id = result.work_item_id
                current.submitted_at = now
                current.next_attempt_at = None
                current.lease_expires_at = None
                current.lease_token = None
                current.last_http_status = 200
                current.last_error_code = None
                current.last_error_message = None
                self.db.commit()
                logger.info(
                    "CRM push lead=%s submitted workflow_instance_id=%s",
                    current.lead_id,
                    result.workflow_instance_id,
                )
                return CrmPushStatus.SUBMITTED

        if outcome_kind == "temporary" and isinstance(outcome_value, CrmClientError):
            status = self._mark_safe_failure(current, outcome_value, now)
            self.db.commit()
            logger.warning(
                "CRM push lead=%s safe failure code=%s status=%s",
                current.lead_id,
                outcome_value.code,
                status,
            )
            return status
        if outcome_kind == "token" and isinstance(outcome_value, CrmTokenError):
            status = self._mark_safe_failure(current, outcome_value, now)
            self.db.commit()
            logger.warning(
                "CRM push lead=%s token failure code=%s status=%s; stop this run",
                current.lead_id,
                outcome_value.code,
                status,
            )
            # 没有 Token 就无法发后续请求；停止本轮，避免把整批任务逐条记成失败。
            raise outcome_value
        if outcome_kind == "rejected" and isinstance(outcome_value, CrmClientError):
            self._mark_rejected(current, outcome_value)
            self.db.commit()
            logger.warning(
                "CRM push lead=%s rejected code=%s",
                current.lead_id,
                outcome_value.code,
            )
            return CrmPushStatus.REJECTED

        uncertain_error = (
            outcome_value
            if isinstance(outcome_value, CrmClientError)
            else CrmUncertainError(
                "CRM_UNEXPECTED_CLIENT_ERROR",
                "unexpected error while calling CRM",
            )
        )
        self._mark_uncertain(current, uncertain_error, now)
        self.db.commit()
        if unexpected_error is not None:
            logger.error(
                "CRM push lead=%s uncertain unexpected_error=%s",
                current.lead_id,
                type(unexpected_error).__name__,
            )
        else:
            logger.warning(
                "CRM push lead=%s uncertain code=%s",
                current.lead_id,
                uncertain_error.code,
            )
        return CrmPushStatus.UNCERTAIN

    def _require_enabled(self) -> None:
        if not self.settings.crm_push_enabled:
            raise CrmPushDisabledError(
                "CRM_PUSH_ENABLED is false; refuse to send data to CRM"
            )

    def is_backfill_completed(self) -> bool:
        state = self.repository.get_state(BACKFILL_STATE_KEY)
        return bool(state and state.backfill_completed_at is not None)

    def _mark_backfill_completed(self, operator: str | None) -> None:
        state = self.repository.get_state(BACKFILL_STATE_KEY)
        if state is not None and state.backfill_completed_at is not None:
            self.db.rollback()
            return
        now = utcnow()
        completed_by = (operator or "system").strip()[:100]
        if state is None:
            state = CrmPushState(
                key=BACKFILL_STATE_KEY,
                backfill_completed_at=now,
                backfill_completed_by=completed_by,
            )
            try:
                self.repository.add_state(state)
                self.db.commit()
            except IntegrityError:
                self.db.rollback()
            return
        state.backfill_completed_at = now
        state.backfill_completed_by = completed_by
        self.db.commit()

    def run_backfill(
        self,
        *,
        limit: int | None = None,
        operator: str | None = None,
    ) -> RunSummary:
        """人工执行首次历史补推；到期积压清空后自动写入完成标记。"""
        self._require_enabled()
        summary = self._execute(limit=limit)
        # 仍有正在发送或到期的待发任务，说明本次只是分批中的一批，不写完成标记。
        if self.repository.count_active_tasks(utcnow()) == 0:
            self._mark_backfill_completed(operator)
        else:
            self.db.rollback()
        summary.backfill_completed = self.is_backfill_completed()
        self.db.rollback()
        return summary

    def run_daily(self, *, limit: int | None = None) -> RunSummary:
        """每日增量入口；首次历史补推完成标记不存在时拒绝执行。"""
        self._require_enabled()
        completed = self.is_backfill_completed()
        self.db.rollback()
        if not completed:
            raise CrmPushError(
                "historical backfill is not completed; daily run refuses to start"
            )
        return self._execute(limit=limit)

    def _execute(self, *, limit: int | None = None) -> RunSummary:
        effective_limit = limit if limit is not None else self.settings.crm_batch_limit
        if effective_limit < 1 or effective_limit > 1000:
            raise ValueError("limit must be between 1 and 1000")

        client = self.client or CrmClient.from_settings(self.settings)
        close_client = self.client is None
        try:
            summary = RunSummary()
            # 租约恢复只修正在途状态，不发送请求；即使随后取不到 Token 也应先完成。
            summary.recovered = self._recover_expired_leases(utcnow())
            # Token 预检在领取任何新任务之前完成；取不到 Token 时不会入队或发送。
            client.get_access_token()
            summary.created = self.discover_eligible()

            for _ in range(effective_limit):
                row = self._claim_next(utcnow())
                if row is None:
                    break
                summary.attempted += 1
                status = self._send_claimed(row, client)
                if status == CrmPushStatus.SUBMITTED:
                    summary.submitted += 1
                elif status == CrmPushStatus.REJECTED:
                    summary.rejected += 1
                elif status == CrmPushStatus.UNCERTAIN:
                    summary.uncertain += 1
                elif status == CrmPushStatus.FAILED:
                    summary.failed += 1
                elif status == CrmPushStatus.PENDING:
                    summary.retry_scheduled += 1
                elif status is None:
                    summary.late_ignored += 1
            return summary
        finally:
            if close_client:
                client.close()

    def get_push(self, lead_id: str, *, for_update: bool = False) -> LeadCrmPush:
        row = self.repository.get_push_by_lead_id(lead_id, for_update=for_update)
        if row is None:
            raise CrmPushNotFoundError(f"CRM push record not found for lead {lead_id}")
        return row

    def resolve_uncertain(
        self,
        lead_id: str,
        *,
        submitted: bool,
        workflow_instance_id: str | None = None,
        work_item_id: str | None = None,
        note: str,
        resolved_by: str,
    ) -> LeadCrmPush:
        row = self.get_push(lead_id, for_update=True)
        if row.status != CrmPushStatus.UNCERTAIN:
            current_status = row.status
            self.db.rollback()
            raise CrmPushStateError(
                f"only UNCERTAIN records can be resolved; current status is {current_status}"
            )
        now = utcnow()
        if submitted:
            workflow_id = (workflow_instance_id or "").strip()
            item_id = (work_item_id or "").strip()
            if not workflow_id or not item_id:
                self.db.rollback()
                raise CrmPushStateError(
                    "workflow_instance_id and work_item_id are required for a submitted resolution"
                )
            if len(workflow_id) > 128 or len(item_id) > 128:
                self.db.rollback()
                raise CrmPushStateError("CRM workflow IDs are too long")
            row.status = CrmPushStatus.SUBMITTED
            row.workflow_instance_id = workflow_id
            row.work_item_id = item_id
            row.submitted_at = now
            row.next_attempt_at = None
            row.lease_expires_at = None
            row.lease_token = None
            row.rearm_not_before = None
            row.last_error_code = None
            row.last_error_message = None
        else:
            # 人工确认 CRM 没有创建流程后才能重新排队，并给新的发送轮次完整重试次数。
            if row.rearm_not_before is not None and _as_utc(row.rearm_not_before) > now:
                cooldown_until = to_beijing_iso(row.rearm_not_before)
                self.db.rollback()
                raise CrmPushStateError(
                    "record is still in the uncertain cooldown until "
                    f"{cooldown_until}; "
                    "the previous request may still be processing"
                )
            row.status = CrmPushStatus.PENDING
            row.attempt_count = 0
            row.next_attempt_at = None
            row.lease_expires_at = None
            row.lease_token = None
            row.rearm_not_before = None
            row.workflow_instance_id = None
            row.work_item_id = None
            row.submitted_at = None
        row.resolved_by = resolved_by.strip()[:100]
        row.resolved_at = now
        row.resolution_note = note.strip()[:1000] or None
        self.db.commit()
        return row

    def retry(
        self,
        lead_id: str,
        *,
        note: str,
        resolved_by: str,
    ) -> LeadCrmPush:
        row = self.get_push(lead_id, for_update=True)
        if row.status not in {
            CrmPushStatus.PENDING,
            CrmPushStatus.REJECTED,
            CrmPushStatus.FAILED,
        }:
            current_status = row.status
            self.db.rollback()
            raise CrmPushStateError(
                "retry only supports PENDING, REJECTED or FAILED records; "
                f"current status is {current_status}"
            )
        row.status = CrmPushStatus.PENDING
        row.attempt_count = 0
        row.next_attempt_at = None
        row.lease_expires_at = None
        row.lease_token = None
        row.rearm_not_before = None
        row.resolved_by = resolved_by.strip()[:100]
        row.resolved_at = utcnow()
        row.resolution_note = note.strip()[:1000] or None
        self.db.commit()
        return row

    def record_existing(
        self,
        lead_id: str,
        *,
        workflow_instance_id: str,
        work_item_id: str,
        submitted_at: datetime | None,
        note: str,
        resolved_by: str,
    ) -> LeadCrmPush:
        """登记 CRM 已存在的流程，避免首次扫描或失败重跑时重复创建。

        可补记尚未建账的线索，也可把 PENDING/REJECTED/FAILED/UNCERTAIN 的
        本地记录登记为已提交；正在 SENDING 的记录必须等发送结果或租约恢复。
        """
        workflow_id = (workflow_instance_id or "").strip()
        item_id = (work_item_id or "").strip()
        if not workflow_id or not item_id:
            raise CrmPushStateError("workflow_instance_id and work_item_id are required")
        if len(workflow_id) > 128 or len(item_id) > 128:
            raise CrmPushStateError("CRM workflow IDs are too long")
        if self.db.get(SalesLead, lead_id) is None:
            raise CrmPushNotFoundError(f"lead not found: {lead_id}")
        existing = self.repository.get_push_by_lead_id(lead_id, for_update=True)
        now = utcnow()
        resolution_note = note.strip()[:1000] or "imported previously submitted workflow"
        if existing is not None:
            if existing.status == CrmPushStatus.SENDING:
                self.db.rollback()
                raise CrmPushStateError(
                    "CRM push is currently SENDING; wait for the result or lease recovery "
                    "before registering an existing workflow"
                )
            if existing.status == CrmPushStatus.SUBMITTED:
                same_ids = (
                    existing.workflow_instance_id == workflow_id
                    and existing.work_item_id == item_id
                )
                if not same_ids:
                    self.db.rollback()
                    raise CrmPushStateError(
                        f"lead {lead_id} is already SUBMITTED with different CRM workflow IDs"
                    )
                self.db.commit()
                return existing
            existing.status = CrmPushStatus.SUBMITTED
            existing.workflow_instance_id = workflow_id
            existing.work_item_id = item_id
            existing.submitted_at = submitted_at or now
            existing.next_attempt_at = None
            existing.lease_expires_at = None
            existing.lease_token = None
            existing.rearm_not_before = None
            existing.last_error_code = None
            existing.last_error_message = None
            existing.last_http_status = None
            existing.resolved_by = resolved_by.strip()[:100]
            existing.resolved_at = now
            existing.resolution_note = resolution_note
            self.db.commit()
            return existing

        row = LeadCrmPush(
            lead_id=lead_id,
            status=CrmPushStatus.SUBMITTED,
            attempt_count=0,
            workflow_instance_id=workflow_id,
            work_item_id=item_id,
            submitted_at=submitted_at or now,
            resolved_by=resolved_by.strip()[:100],
            resolved_at=now,
            resolution_note=resolution_note,
        )
        try:
            self.repository.add_push(row)
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise CrmPushStateError(
                f"CRM push record already exists for lead {lead_id}"
            ) from exc
        return row

    def status_counts(self) -> dict[str, int]:
        counts = self.repository.count_by_status()
        return {
            status.value: counts.get(status.value, 0)
            for status in CrmPushStatus
        }

    def list_by_status(
        self,
        *,
        status: str | None = None,
        limit: int = 50,
    ) -> list[LeadCrmPush]:
        status_enum = None
        if status is not None:
            try:
                status_enum = CrmPushStatus(status.upper())
            except ValueError as exc:
                raise ValueError(f"unknown CRM push status: {status}") from exc
        if limit < 1 or limit > 500:
            raise ValueError("status limit must be between 1 and 500")
        return self.repository.list_by_status(status=status_enum, limit=limit)
