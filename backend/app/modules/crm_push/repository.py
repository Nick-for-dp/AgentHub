"""CRM 推送的只读查询与数据访问。"""

from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.core.enums import CrmPushStatus, LeadCaptureEventStatus
from app.modules.crm_push.mapping import LeadSnapshot
from app.modules.crm_push.models import CrmPushState, LeadCrmPush
from app.modules.invocation.models import AgentInvocationRecord
from app.modules.lead.models import LeadCaptureEvent, SalesLead
from app.modules.org.models import UserAccount


class CrmPushRepository:
    def __init__(self, db: Session):
        self.db = db

    def _latest_capture_events_subquery(self, lead_id: str | None = None):
        """每个线索最近一次带来源调用记录的成功捕获事件。

        管理端线索详情里的 latest_event 并非为推送定义；这里明确只取
        `CAPTURED` 且 `invocation_record_id` 非空的最新事件，并按时间、ID 倒序。
        """
        ranked = (
            select(
                LeadCaptureEvent.sales_lead_id.label("lead_id"),
                LeadCaptureEvent.invocation_record_id.label("invocation_record_id"),
                func.row_number()
                .over(
                    partition_by=LeadCaptureEvent.sales_lead_id,
                    order_by=(
                        LeadCaptureEvent.created_at.desc(),
                        LeadCaptureEvent.id.desc(),
                    ),
                )
                .label("row_number"),
            )
            .where(
                LeadCaptureEvent.sales_lead_id.is_not(None),
                LeadCaptureEvent.status == LeadCaptureEventStatus.CAPTURED,
                LeadCaptureEvent.invocation_record_id.is_not(None),
            )
        )
        if lead_id is not None:
            ranked = ranked.where(LeadCaptureEvent.sales_lead_id == lead_id)
        ranked_subquery = ranked.subquery()
        return (
            select(
                ranked_subquery.c.lead_id,
                ranked_subquery.c.invocation_record_id,
            )
            .where(ranked_subquery.c.row_number == 1)
            .subquery()
        )

    def list_lead_snapshots(
        self,
        *,
        statuses: Sequence[str] | None = None,
        lead_id: str | None = None,
    ) -> list[LeadSnapshot]:
        events = self._latest_capture_events_subquery(lead_id)
        stmt = (
            select(
                SalesLead,
                events.c.invocation_record_id,
                UserAccount.name,
                UserAccount.phone_normalized,
            )
            .outerjoin(events, events.c.lead_id == SalesLead.id)
            .outerjoin(
                AgentInvocationRecord,
                AgentInvocationRecord.id == events.c.invocation_record_id,
            )
            .outerjoin(UserAccount, UserAccount.id == AgentInvocationRecord.user_id)
        )
        if statuses is not None:
            stmt = stmt.where(SalesLead.status.in_(list(statuses)))
        if lead_id is not None:
            stmt = stmt.where(SalesLead.id == lead_id)
        stmt = stmt.order_by(SalesLead.created_at.asc(), SalesLead.id.asc())

        snapshots: list[LeadSnapshot] = []
        for lead, invocation_record_id, user_name, phone_normalized in self.db.execute(stmt).all():
            snapshots.append(
                LeadSnapshot(
                    lead_id=lead.id,
                    status=lead.status,
                    requirement_summary=lead.requirement_summary,
                    requirement_types=lead.requirement_types,
                    updated_at=lead.updated_at,
                    invocation_record_id=invocation_record_id,
                    user_name=user_name,
                    phone_normalized=phone_normalized,
                )
            )
        return snapshots

    def get_lead_snapshot(self, lead_id: str) -> LeadSnapshot | None:
        snapshots = self.list_lead_snapshots(lead_id=lead_id)
        return snapshots[0] if snapshots else None

    def get_push_by_lead_id(
        self,
        lead_id: str,
        *,
        for_update: bool = False,
    ) -> LeadCrmPush | None:
        stmt = select(LeadCrmPush).where(LeadCrmPush.lead_id == lead_id)
        if for_update:
            stmt = stmt.with_for_update()
        return self.db.scalars(stmt).first()

    def get_push_by_id(self, push_id: str) -> LeadCrmPush | None:
        return self.db.get(LeadCrmPush, push_id)

    def add_push(self, push: LeadCrmPush) -> LeadCrmPush:
        self.db.add(push)
        self.db.flush()
        return push

    def existing_lead_ids(self) -> set[str]:
        return set(self.db.scalars(select(LeadCrmPush.lead_id)).all())

    def push_status_by_lead_id(self) -> dict[str, str]:
        rows = self.db.execute(
            select(LeadCrmPush.lead_id, LeadCrmPush.status)
        ).all()
        return {lead_id: status for lead_id, status in rows}

    def count_by_status(self) -> dict[str, int]:
        rows = self.db.execute(
            select(LeadCrmPush.status, func.count()).group_by(LeadCrmPush.status)
        ).all()
        return {status: count for status, count in rows}

    def list_by_status(
        self,
        *,
        status: CrmPushStatus | None = None,
        limit: int = 50,
    ) -> list[LeadCrmPush]:
        stmt = select(LeadCrmPush)
        if status is not None:
            stmt = stmt.where(LeadCrmPush.status == status)
        stmt = stmt.order_by(LeadCrmPush.updated_at.desc(), LeadCrmPush.id.desc()).limit(limit)
        return list(self.db.scalars(stmt))

    def count_active_tasks(self, now: datetime) -> int:
        """统计正在发送或已到期的待发任务，用于判断补推是否可以写入完成标记。"""
        stmt = select(func.count()).select_from(LeadCrmPush).where(
            or_(
                LeadCrmPush.status == CrmPushStatus.SENDING,
                and_(
                    LeadCrmPush.status == CrmPushStatus.PENDING,
                    or_(
                        LeadCrmPush.next_attempt_at.is_(None),
                        LeadCrmPush.next_attempt_at <= now,
                    ),
                ),
            ),
        )
        return int(self.db.scalar(stmt) or 0)

    def get_state(self, key: str) -> CrmPushState | None:
        return self.db.get(CrmPushState, key)

    def add_state(self, state: CrmPushState) -> CrmPushState:
        self.db.add(state)
        self.db.flush()
        return state
