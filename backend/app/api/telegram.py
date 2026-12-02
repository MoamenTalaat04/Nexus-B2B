"""Telegram owner-alert linking & webhook API (P4-2)."""

from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters import registry
from app.config import settings as app_settings
from app.core.errors import AppError
from app.core.security import CurrentUser, get_current_user
from app.core.tenancy import get_settings_for
from app.db import get_session
from app.models.tenants import BusinessSettings

router = APIRouter(prefix="/telegram", tags=["telegram"])


class TelegramStatusOut(BaseModel):
    connected: bool
    chat_id: str | None = None
    bot_username: str | None = None
    bot_configured: bool = False
    link_code: str | None = None
    link_url: str | None = None


def _build_link_url(code: str | None) -> str | None:
    bot = app_settings.TELEGRAM_BOT_USERNAME.strip().lstrip("@")
    if bot and code:
        return f"https://t.me/{bot}?start={code}"
    return None


@router.get("/status", response_model=TelegramStatusOut)
async def telegram_status(
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TelegramStatusOut:
    biz = await get_settings_for(session, user.tenant_id)
    bot = app_settings.TELEGRAM_BOT_USERNAME.strip().lstrip("@") or None
    return TelegramStatusOut(
        connected=bool(biz.telegram_chat_id),
        chat_id=biz.telegram_chat_id,
        bot_username=bot,
        bot_configured=bool(app_settings.TELEGRAM_BOT_TOKEN and bot),
        link_code=biz.telegram_link_code,
        link_url=_build_link_url(biz.telegram_link_code),
    )


@router.post("/link", response_model=TelegramStatusOut)
async def generate_telegram_link(
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TelegramStatusOut:
    biz = await get_settings_for(session, user.tenant_id)
    code = f"nx_{secrets.token_urlsafe(10)}"
    biz.telegram_link_code = code
    await session.commit()
    bot = app_settings.TELEGRAM_BOT_USERNAME.strip().lstrip("@") or None
    return TelegramStatusOut(
        connected=bool(biz.telegram_chat_id),
        chat_id=biz.telegram_chat_id,
        bot_username=bot,
        bot_configured=bool(app_settings.TELEGRAM_BOT_TOKEN and bot),
        link_code=code,
        link_url=_build_link_url(code),
    )


@router.post("/unlink", response_model=TelegramStatusOut)
async def unlink_telegram(
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TelegramStatusOut:
    biz = await get_settings_for(session, user.tenant_id)
    biz.telegram_chat_id = None
    biz.telegram_link_code = None
    await session.commit()
    bot = app_settings.TELEGRAM_BOT_USERNAME.strip().lstrip("@") or None
    return TelegramStatusOut(
        connected=False,
        chat_id=None,
        bot_username=bot,
        bot_configured=bool(app_settings.TELEGRAM_BOT_TOKEN and bot),
        link_code=None,
        link_url=None,
    )


@router.post("/test")
async def test_telegram_alert(
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, bool]:
    biz = await get_settings_for(session, user.tenant_id)
    if not biz.telegram_chat_id:
        raise AppError("telegram_not_linked", "Link your Telegram account first.", 400)
    ok = await registry.get_notifier().notify(
        chat_id=biz.telegram_chat_id,
        text="✅ Test alert from NEXUS B2B: Your Telegram notifications are active!",
    )
    return {"ok": ok}


@router.post("/webhook")
async def telegram_webhook(request: Request, session: AsyncSession = Depends(get_session)) -> dict[str, Any]:
    """Handle Telegram Bot `/start <code>` linking webhook."""
    try:
        payload = await request.json()
    except Exception:
        return {"ok": True, "ignored": "invalid_json"}

    msg = payload.get("message") or {}
    text = str(msg.get("text") or "").strip()
    chat_id = str((msg.get("chat") or {}).get("id") or "")
    if not chat_id or not text.startswith("/start"):
        return {"ok": True, "ignored": True}

    parts = text.split(maxsplit=1)
    if len(parts) < 2 or not parts[1].strip():
        return {"ok": True, "ignored": "missing_code"}

    code = parts[1].strip()
    biz = (
        await session.execute(select(BusinessSettings).where(BusinessSettings.telegram_link_code == code))
    ).scalar_one_or_none()
    if biz is None:
        return {"ok": True, "ignored": "unknown_code"}

    biz.telegram_chat_id = chat_id
    biz.telegram_link_code = None
    await session.commit()
    await registry.get_notifier().notify(
        chat_id=chat_id,
        text=f"✅ Linked to {biz.company_name or 'your NEXUS workspace'}! You will receive hot lead & "
        f"escalation alerts here.",
    )
    return {"ok": True, "linked": True}
