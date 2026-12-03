"""contacts.on_whatsapp: whether WhatsApp can deliver to a mobile number.

null = unknown, false = WhatsApp reported the number undeliverable (error 131026: not on WhatsApp, or it blocked
the business), true = a message to it was delivered. Sending skips mobiles marked false.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-03 15:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("contacts", sa.Column("on_whatsapp", sa.Boolean(), nullable=True))


def downgrade() -> None:
    op.drop_column("contacts", "on_whatsapp")
