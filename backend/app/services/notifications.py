"""Owner notifications (CONTRACTS section 9, P4-2)."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters import registry
from app.models.notifications import NOTIFICATION_KINDS, Notification
from app.models.tenants import BusinessSettings

logger = logging.getLogger("app.services.notifications")


async def notify_owner(
    session: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    kind: str,
    title: str,
    body: str,
    lead_id: uuid.UUID | None = None,
) -> Notification:
    normalized_kind = (
        kind if kind in NOTIFICATION_KINDS else ("wants_management" if kind == "escalation" else "hot_lead")
    )
    row = Notification(
        tenant_id=tenant_id,
        kind=normalized_kind,
        title=title,
        body=body,
        lead_id=lead_id,
    )
    session.add(row)
    await session.flush()

    chat_id = (
        await session.execute(
            select(BusinessSettings.telegram_chat_id).where(BusinessSettings.tenant_id == tenant_id)
        )
    ).scalar_one_or_none()
    if chat_id:
        try:
            notifier = registry.get_notifier()
            text = f"🔔 {title}\n\n{body}".strip()
            sent = await notifier.notify(chat_id=chat_id, text=text)
            if sent:
                row.telegram_sent_at = datetime.now(UTC)
                await session.flush()
        except Exception as exc:
            logger.warning("Telegram dispatch failed for tenant %s: %s", tenant_id, exc)
    return row
