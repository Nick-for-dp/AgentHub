"""add suggested_questions to conversation_message

Revision ID: 8d3c1f6a92b4
Revises: ff9e215518ae
Create Date: 2026-11-03 10:40:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = '8d3c1f6a92b4'
down_revision = 'ff9e215518ae'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 先加可空列，回填后再收紧为 NOT NULL，避免存量行违反约束。
    op.add_column(
        'conversation_message',
        sa.Column('suggested_questions', sa.JSON(), nullable=True),
    )
    op.execute("UPDATE conversation_message SET suggested_questions = JSON_ARRAY() "
               "WHERE suggested_questions IS NULL")
    op.alter_column(
        'conversation_message',
        'suggested_questions',
        existing_type=sa.JSON(),
        nullable=False,
    )


def downgrade() -> None:
    op.drop_column('conversation_message', 'suggested_questions')
