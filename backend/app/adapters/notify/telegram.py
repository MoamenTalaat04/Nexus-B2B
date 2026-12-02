"""Telegram Bot owner notifier adapter (P4-2)."""

from __future__ import annotations

import logging

import httpx

from app.config import settings

logger = logging.getLogger("app.adapters.notify.telegram")


class TelegramNotifier:
    """Send owner escalation & alert messages via the platform Telegram bot."""

    def __init__(self, *, bot_token: str | None = None) -> None:
        self.bot_token = (bot_token if bot_token is not None else settings.TELEGRAM_BOT_TOKEN).strip()

    async def notify(self, *, chat_id: str, text: str) -> bool:
        if not self.bot_token or not chat_id:
            return False
        url = f"https://api.telegram.org/bot{self.bot_token}/sendMessage"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.post(
                    url,
                    json={"chat_id": chat_id, "text": text, "disable_web_page_preview": True},
                )
                data = res.json()
                ok = bool(res.status_code == 200 and data.get("ok"))
                if not ok:
                    logger.warning("Telegram notify failed: %s", data)
                return ok
        except Exception as exc:
            logger.warning("Telegram notify error: %s", exc)
            return False
