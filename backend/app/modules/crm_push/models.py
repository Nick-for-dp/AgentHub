from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.enums import CrmPushStatus
from app.db.base import Base
from app.db.mixins import IDMixin, TimestampMixin


class CrmPushState(TimestampMixin, Base):
    """CRM 推送控制状态；单行记录首次历史补推是否已完成。"""

    __tablename__ = "crm_push_state"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    backfill_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    backfill_completed_by: Mapped[str | None] = mapped_column(String(100), nullable=True)


class LeadCrmPush(IDMixin, TimestampMixin, Base):
    """一条线索在 CRM 的首次创建任务。

    CRM 当前没有外部唯一键、查询或更新接口，因此一条线索只允许一条推送记录，
    且发送成功后永不自动重发。状态和流程 ID 是避免重复创建流程的唯一依据。
    """

    __tablename__ = "lead_crm_push"
    __table_args__ = (
        UniqueConstraint("lead_id", name="uq_lead_crm_push_lead_id"),
        Index("ix_lead_crm_push_status_next_attempt", "status", "next_attempt_at"),
        Index("ix_lead_crm_push_status_lease", "status", "lease_expires_at"),
    )

    lead_id: Mapped[str] = mapped_column(
        ForeignKey("sales_lead.id"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=CrmPushStatus.PENDING,
    )
    attempt_count: Mapped[int] = mapped_column(nullable=False, default=0)
    trace_invocation_record_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    request_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    workflow_instance_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    work_item_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    last_http_status: Mapped[int | None] = mapped_column(nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(100), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    # 每次领取生成新的租约令牌；结果回写前必须仍持有该令牌，防止过期 worker
    # 的迟到结果覆盖另一个进程写入的 UNCERTAIN 或人工处理结果。
    lease_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # UNCERTAIN 记录在隔离期内不能由人工改回 PENDING，给 CRM 留出请求收尾和
    # 流程可见的时间，避免把仍在处理的请求误判为“未创建”。
    rearm_not_before: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)
