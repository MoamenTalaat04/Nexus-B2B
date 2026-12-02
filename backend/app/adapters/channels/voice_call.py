"""Phone AI Calling adapter (Twilio Programmable Voice + Browser WebRTC Demo)."""

from __future__ import annotations

import html
from typing import Any

import httpx

from app.adapters.base import ChannelAdapter, SendResult, TemplateInfo
from app.models.enums import ChannelType


class VoiceCallAdapter(ChannelAdapter):
    """Place outbound AI voice calls via Twilio or simulate in Browser Voice Demo."""

    channel: ChannelType = ChannelType.PHONE

    def __init__(self, *, config: dict[str, Any], secrets: dict[str, Any]) -> None:
        self.voice_provider = str(config.get("voice_provider") or "browser_webrtc_demo")
        self.from_number = str(config.get("account_label") or "")
        self.account_sid = str(config.get("twilio_account_sid") or secrets.get("account_sid") or "")
        self.auth_token = str(secrets.get("token") or secrets.get("auth_token") or "")

    async def check_connection(self) -> tuple[bool, str]:
        if self.voice_provider == "browser_webrtc_demo":
            return True, self.from_number or "Browser Voice Demo (STT/TTS)"
        if not (self.account_sid and self.auth_token and self.from_number):
            return False, "Twilio requires Account SID, Auth Token, and Caller ID."
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.get(
                    f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}.json",
                    auth=(self.account_sid, self.auth_token),
                )
                if res.status_code == 200:
                    return True, self.from_number
                return False, f"Twilio HTTP {res.status_code}"
        except Exception as exc:
            return False, str(exc)

    async def send_text(self, to: str, body: str) -> SendResult:
        if self.voice_provider == "browser_webrtc_demo":
            return SendResult(ok=True, provider_message_id=f"voice-demo:{to}")
        if not (self.account_sid and self.auth_token and self.from_number):
            return SendResult(ok=False, error="Twilio credentials are not configured.")
        twiml = f"<Response><Say language='ar-EG'>{html.escape(body)}</Say></Response>"
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.post(
                    f"https://api.twilio.com/2010-04-01/Accounts/{self.account_sid}/Calls.json",
                    auth=(self.account_sid, self.auth_token),
                    data={"To": to, "From": self.from_number, "Twiml": twiml},
                )
                if res.status_code < 400:
                    return SendResult(ok=True, provider_message_id=str(res.json().get("sid") or ""))
                return SendResult(ok=False, error=f"Twilio HTTP {res.status_code}: {res.text[:200]}")
        except Exception as exc:
            return SendResult(ok=False, error=str(exc))

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []
