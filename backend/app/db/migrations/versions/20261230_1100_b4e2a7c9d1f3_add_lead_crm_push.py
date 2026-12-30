"""add lead_crm_push

Revision ID: b4e2a7c9d1f3
Revises: 8d3c1f6a92b4
Create Date: 2026-12-30 11:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "b4e2a7c9d1f3"
down_revision = "8d3c1f6a92b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 只新增推送台账，不把 CRM 结果写进线索主表，避免业务线索与外部集成状态耦合。
    op.create_table(
        "lead_crm_push",
        sa.Column("lead_id", sa.String(length=36), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("trace_invocation_record_id", sa.String(length=36), nullable=True),
        sa.Column("source_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("request_payload", sa.JSON(), nullable=True),
        sa.Column("workflow_instance_id", sa.String(length=128), nullable=True),
        sa.Column("work_item_id", sa.String(length=128), nullable=True),
        sa.Column("last_http_status", sa.Integer(), nullable=True),
        sa.Column("last_error_code", sa.String(length=100), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_token", sa.String(length=36), nullable=True),
        sa.Column("rearm_not_before", sa.DateTime(timezone=True), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.String(length=100), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolution_note", sa.Text(), nullable=True),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["lead_id"], ["sales_lead.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("lead_id", name="uq_lead_crm_push_lead_id"),
    )
    op.create_index(
        "ix_lead_crm_push_status_next_attempt",
        "lead_crm_push",
        ["status", "next_attempt_at"],
        unique=False,
    )
    op.create_index(
        "ix_lead_crm_push_status_lease",
        "lead_crm_push",
        ["status", "lease_expires_at"],
        unique=False,
    )
    # 单行控制表：backfill 命令在清空到期积压后自动写入完成标记，daily 据此放行。
    op.create_table(
        "crm_push_state",
        sa.Column("key", sa.String(length=32), nullable=False),
        sa.Column("backfill_completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("backfill_completed_by", sa.String(length=100), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    op.drop_table("crm_push_state")
    op.drop_index("ix_lead_crm_push_status_lease", table_name="lead_crm_push")
    op.drop_index("ix_lead_crm_push_status_next_attempt", table_name="lead_crm_push")
    op.drop_table("lead_crm_push")
