"""CRM 线索推送运维命令。

用法示例：
    python -m app.modules.crm_push.cli dry-run
    python -m app.modules.crm_push.cli backfill --limit 10
    python -m app.modules.crm_push.cli daily
    python -m app.modules.crm_push.cli status
"""

import argparse
from datetime import datetime, timezone
import getpass
import os
import sys
from typing import Sequence

from pydantic import ValidationError

from app.core.config import get_settings
from app.core.datetime import to_beijing_iso
from app.core.logging import configure_logging
from app.db.session import session_scope
from app.integrations.crm.client import CrmClientError
from app.modules.crm_push.service import CrmPushError, CrmPushService, RunSummary


def _parse_datetime(value: str) -> datetime:
    normalized = value.strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is None:
        raise ValueError("--submitted-at must include a timezone offset, for example +08:00")
    # 数据库连接固定按 UTC 解释 DATETIME，带 +08:00 的输入必须先换算为 UTC。
    return parsed.astimezone(timezone.utc)


def _format_time(value: datetime | None) -> str:
    return to_beijing_iso(value) or "-"


def _detect_operator(explicit: str | None = None) -> str:
    if explicit and explicit.strip():
        return explicit.strip()
    sudo_user = os.environ.get("SUDO_USER", "").strip()
    if sudo_user:
        return sudo_user
    return getpass.getuser()


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="crm-push", description="AgentHub CRM 线索推送")
    subparsers = parser.add_subparsers(dest="command", required=True)

    subparsers.add_parser("dry-run", help="只读统计符合条件与待推送线索")

    backfill_parser = subparsers.add_parser(
        "backfill",
        help="人工执行首次历史补推；到期积压清空后自动写入完成标记",
    )
    backfill_parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="本次最多尝试发送的条数",
    )
    backfill_parser.add_argument("--operator", default=None, help="实际操作人")

    subparsers.add_parser(
        "daily",
        help="每日任务入口；首次历史补推完成前拒绝执行",
    )

    status_parser = subparsers.add_parser("status", help="查看推送状态统计和明细")
    status_parser.add_argument("--state", default=None, help="按状态筛选明细")
    status_parser.add_argument("--limit", type=int, default=50, help="明细最多显示条数")

    resolve_parser = subparsers.add_parser(
        "resolve",
        help="人工处理 UNCERTAIN 记录：登记已创建的流程或确认未创建",
    )
    resolve_parser.add_argument("lead_id")
    resolve_parser.add_argument("--submitted", action="store_true")
    resolve_parser.add_argument("--not-created", action="store_true")
    resolve_parser.add_argument("--workflow-instance-id")
    resolve_parser.add_argument("--work-item-id")
    resolve_parser.add_argument("--note", default="")
    resolve_parser.add_argument("--operator", default=None, help="实际操作人")

    retry_parser = subparsers.add_parser(
        "retry",
        help="将 PENDING/REJECTED/FAILED 记录重新排队；UNCERTAIN 必须用 resolve",
    )
    retry_parser.add_argument("lead_id")
    retry_parser.add_argument("--note", default="")
    retry_parser.add_argument("--operator", default=None, help="实际操作人")

    record_parser = subparsers.add_parser(
        "record-existing",
        help="登记 CRM 已经存在的流程；可补记未发送或历史失败的本地记录",
    )
    record_parser.add_argument("lead_id")
    record_parser.add_argument("--workflow-instance-id", required=True)
    record_parser.add_argument("--work-item-id", required=True)
    record_parser.add_argument("--submitted-at", default=None)
    record_parser.add_argument("--note", default="")
    record_parser.add_argument("--operator", default=None, help="实际操作人")
    return parser


def _print_counts(counts: dict[str, int]) -> None:
    if not counts:
        print("  (none)")
        return
    for key, value in counts.items():
        print(f"  {key}: {value}")


def _run_exit_code(summary: RunSummary) -> int:
    if any(
        (
            summary.recovered,
            summary.rejected,
            summary.failed,
            summary.uncertain,
            summary.late_ignored,
        )
    ):
        return 4
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        settings = get_settings()
    except ValidationError as exc:
        for error in exc.errors(include_url=False, include_input=False):
            location = ".".join(str(part) for part in error.get("loc", ())) or "settings"
            message = error.get("msg", "invalid configuration")
            print(f"配置错误 [{location}]: {message}", file=sys.stderr)
        return 2
    configure_logging(settings.log_level)
    operator = _detect_operator(getattr(args, "operator", None))

    try:
        with session_scope() as db:
            service = CrmPushService(db, settings=settings)
            if args.command == "dry-run":
                report = service.dry_run()
                print(f"线索总数: {report.total_leads}")
                print(f"当前符合条件: {report.eligible_leads}")
                print(f"尚未建账、首次可推送: {report.new_candidates}")
                print(f"已建账但尚未成功: {report.existing_unsubmitted}")
                print("已有推送记录（全部线索）:")
                _print_counts(report.push_by_status)
                print("跳过原因:")
                _print_counts(report.skip_reasons)
                return 0

            if args.command in {"backfill", "daily"}:
                if args.command == "backfill":
                    summary = service.run_backfill(
                        limit=args.limit,
                        operator=operator,
                    )
                else:
                    summary = service.run_daily()
                print(
                    "推送完成: "
                    f"新建任务={summary.created}, "
                    f"租约过期转不确定={summary.recovered}, "
                    f"尝试发送={summary.attempted}, "
                    f"成功={summary.submitted}, "
                    f"明确拒绝={summary.rejected}, "
                    f"待重试={summary.retry_scheduled}, "
                    f"失败={summary.failed}, "
                    f"结果不确定={summary.uncertain}, "
                    f"迟到结果已忽略={summary.late_ignored}"
                )
                if args.command == "backfill":
                    if summary.backfill_completed:
                        print("历史补推标记: 已写入")
                    else:
                        print("历史补推标记: 尚未写入（仍有到期历史待发任务）")
                return _run_exit_code(summary)

            if args.command == "status":
                print("推送状态统计:")
                _print_counts(service.status_counts())
                rows = service.list_by_status(status=args.state, limit=args.limit)
                if args.state:
                    print(f"明细（最多 {args.limit} 条）:")
                    for row in rows:
                        print(
                            " | ".join(
                                [
                                    row.lead_id,
                                    row.status,
                                    f"attempts={row.attempt_count}",
                                    f"workflow={row.workflow_instance_id or '-'}",
                                    f"error={row.last_error_code or '-'}",
                                    f"next={_format_time(row.next_attempt_at)}",
                                    f"rearm={_format_time(row.rearm_not_before)}",
                                ]
                            )
                        )
                return 0

            if args.command == "resolve":
                if args.submitted == args.not_created:
                    parser.error("resolve requires exactly one of --submitted or --not-created")
                row = service.resolve_uncertain(
                    args.lead_id,
                    submitted=args.submitted,
                    workflow_instance_id=args.workflow_instance_id,
                    work_item_id=args.work_item_id,
                    note=args.note,
                    resolved_by=operator,
                )
                print(f"{row.lead_id} 已处理为 {row.status}")
                return 0

            if args.command == "retry":
                row = service.retry(
                    args.lead_id,
                    note=args.note,
                    resolved_by=operator,
                )
                print(f"{row.lead_id} 已重新排队，状态 {row.status}")
                return 0

            if args.command == "record-existing":
                submitted_at = (
                    _parse_datetime(args.submitted_at) if args.submitted_at else None
                )
                row = service.record_existing(
                    args.lead_id,
                    workflow_instance_id=args.workflow_instance_id,
                    work_item_id=args.work_item_id,
                    submitted_at=submitted_at,
                    note=args.note,
                    resolved_by=operator,
                )
                print(f"{row.lead_id} 已登记为 SUBMITTED")
                return 0
    except CrmClientError as exc:
        print(f"CRM 调用失败 [{exc.code}]: {exc.message}", file=sys.stderr)
        return 3
    except (CrmPushError, ValueError) as exc:
        print(f"执行失败: {exc}", file=sys.stderr)
        return 2

    parser.print_help()
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
