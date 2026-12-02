"""Social messaging channel adapters: Facebook Messenger, Instagram Direct, and X (Twitter)."""

from __future__ import annotations

import httpx

from app.adapters.base import ChannelAdapter, SendResult, TemplateInfo
from app.models.enums import ChannelType


class MetaSocialAdapter(ChannelAdapter):
    """Facebook Messenger & Instagram Direct via Meta Graph API."""

    channel: ChannelType = ChannelType.FACEBOOK

    def __init__(self, *, access_token: str, page_id: str = "", platform: str = "facebook") -> None:
        self.access_token = access_token.strip()
        self.page_id = page_id.strip() or "me"
        self.platform = platform
        self.channel = ChannelType(platform)

    async def check_connection(self) -> tuple[bool, str]:
        if not self.access_token:
            return False, f"Missing {self.platform} access token."
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.get(
                    f"https://graph.facebook.com/v20.0/{self.page_id}",
                    params={"fields": "id,name,username", "access_token": self.access_token},
                )
                data = res.json()
                if res.status_code == 200 and "id" in data:
                    return True, str(data.get("name") or data.get("username") or data["id"])
                err = (data.get("error") or {}).get("message") or f"HTTP {res.status_code}"
                return False, str(err)
        except Exception as exc:
            return False, str(exc)

    async def send_text(self, to: str, body: str) -> SendResult:
        if not self.access_token:
            return SendResult(ok=False, error=f"Missing {self.platform} access token.")
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.post(
                    f"https://graph.facebook.com/v20.0/{self.page_id}/messages",
                    params={"access_token": self.access_token},
                    json={"recipient": {"id": to}, "message": {"text": body}},
                )
                data = res.json()
                if res.status_code < 400 and "message_id" in data:
                    return SendResult(ok=True, provider_message_id=str(data["message_id"]))
                err = (data.get("error") or {}).get("message") or f"HTTP {res.status_code}"
                return SendResult(ok=False, error=str(err))
        except Exception as exc:
            return SendResult(ok=False, error=str(exc))

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []


class TwitterDMAdapter(ChannelAdapter):
    """X (Twitter) Direct Messages v2 adapter (requires paid X API Basic+ tier)."""

    channel: ChannelType = ChannelType.TWITTER

    def __init__(self, *, access_token: str) -> None:
        self.access_token = access_token.strip()

    async def check_connection(self) -> tuple[bool, str]:
        if not self.access_token:
            return False, "Missing X (Twitter) OAuth token."
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.get(
                    "https://api.twitter.com/2/users/me",
                    headers={"Authorization": f"Bearer {self.access_token}"},
                )
                if res.status_code == 200:
                    username = res.json().get("data", {}).get("username")
                    return True, f"@{username}" if username else "X connected"
                return False, f"X API HTTP {res.status_code}"
        except Exception as exc:
            return False, str(exc)

    async def send_text(self, to: str, body: str) -> SendResult:
        if not self.access_token:
            return SendResult(ok=False, error="Missing X (Twitter) OAuth token.")
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.post(
                    f"https://api.twitter.com/2/dm_conversations/with/{to}/messages",
                    headers={"Authorization": f"Bearer {self.access_token}"},
                    json={"text": body},
                )
                if res.status_code < 400:
                    event_id = res.json().get("data", {}).get("dm_event_id")
                    return SendResult(ok=True, provider_message_id=str(event_id or ""))
                return SendResult(ok=False, error=f"X API HTTP {res.status_code}: {res.text[:200]}")
        except Exception as exc:
            return SendResult(ok=False, error=str(exc))

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []
