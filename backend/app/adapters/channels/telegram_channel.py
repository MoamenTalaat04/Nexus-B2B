"""Telegram Bot API channel adapter."""

from __future__ import annotations

from typing import Any

import httpx

from app.adapters.base import ChannelAdapter, SendResult, TemplateInfo
from app.models.enums import ChannelType


class TelegramChannelAdapter(ChannelAdapter):
    """Send messages via a tenant's connected Telegram Bot Token."""

    channel: ChannelType = ChannelType.TELEGRAM

    def __init__(self, *, bot_token: str) -> None:
        self.bot_token = bot_token.strip()
        self.base_url = f"https://api.telegram.org/bot{self.bot_token}"

    async def check_connection(self) -> tuple[bool, str]:
        if not self.bot_token:
            return False, "Missing Telegram bot token."
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.get(f"{self.base_url}/getMe")
                data = res.json()
                if res.status_code == 200 and data.get("ok"):
                    username = data["result"].get("username") or data["result"].get("first_name")
                    return True, f"@{username}" if username else "Telegram bot connected"
                return False, str(data.get("description") or f"HTTP {res.status_code}")
        except Exception as exc:
            return False, str(exc)

    async def send_text(self, to: str, body: str) -> SendResult:
        if not self.bot_token:
            return SendResult(ok=False, error="Missing Telegram bot token.")
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.post(
                    f"{self.base_url}/sendMessage",
                    json={"chat_id": to, "text": body},
                )
                data: dict[str, Any] = res.json()
                if res.status_code == 200 and data.get("ok"):
                    msg_id = str(data.get("result", {}).get("message_id") or "")
                    return SendResult(ok=True, provider_message_id=msg_id or None)
                return SendResult(ok=False, error=str(data.get("description") or f"HTTP {res.status_code}"))
        except Exception as exc:
            return SendResult(ok=False, error=str(exc))

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []
