"""WAHA (WhatsApp HTTP API) QR-linked adapter for per-tenant WhatsApp sessions."""

from __future__ import annotations

import base64
import logging
from typing import Any

import httpx

from app.adapters.base import ChannelAdapter, SendResult, TemplateInfo
from app.config import settings
from app.models.enums import ChannelType

logger = logging.getLogger("app.adapters.waha")


class WhatsAppQRAdapter(ChannelAdapter):
    """Per-tenant WhatsApp adapter backed by a WAHA (WhatsApp HTTP API) container."""

    channel: ChannelType = ChannelType.WHATSAPP

    def __init__(
        self,
        *,
        session_name: str,
        base_url: str | None = None,
        api_key: str | None = None,
    ) -> None:
        self.session_name = session_name
        self.base_url = (base_url or settings.WAHA_BASE_URL).rstrip("/")
        self.api_key = api_key if api_key is not None else settings.WAHA_API_KEY

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["X-Api-Key"] = self.api_key
        return headers

    @staticmethod
    def _chat_id(phone: str) -> str:
        digits = "".join(ch for ch in phone if ch.isdigit())
        return f"{digits}@c.us"

    async def get_session_state(self) -> dict[str, Any]:
        """Return WAHA session info + QR image data URL if waiting for scan."""
        async with httpx.AsyncClient(timeout=15.0) as client:
            res = await client.get(
                f"{self.base_url}/api/sessions/{self.session_name}",
                headers=self._headers(),
            )
            if res.status_code == 404:
                start_res = await client.post(
                    f"{self.base_url}/api/sessions",
                    headers=self._headers(),
                    json={"name": self.session_name, "start": True},
                )
                start_res.raise_for_status()
                info = start_res.json()
            else:
                res.raise_for_status()
                info = res.json()

            status = str(info.get("status") or "STARTING").upper()
            if status == "STOPPED":
                await client.post(
                    f"{self.base_url}/api/sessions/{self.session_name}/start",
                    headers=self._headers(),
                )
                status = "STARTING"

            qr_data_url: str | None = None
            if status == "SCAN_QR_CODE":
                qr_res = await client.get(
                    f"{self.base_url}/api/{self.session_name}/auth/qr",
                    headers=self._headers(),
                    params={"format": "image"},
                )
                if qr_res.status_code == 200 and qr_res.content:
                    b64 = base64.b64encode(qr_res.content).decode("ascii")
                    mime = qr_res.headers.get("content-type", "image/png").split(";")[0]
                    qr_data_url = f"data:{mime};base64,{b64}"

            return {
                "status": status,
                "me": info.get("me"),
                "qr_data_url": qr_data_url,
            }

    async def logout_session(self) -> None:
        async with httpx.AsyncClient(timeout=10.0) as client:
            await client.post(
                f"{self.base_url}/api/sessions/{self.session_name}/logout",
                headers=self._headers(),
            )

    async def check_connection(self) -> tuple[bool, str]:
        try:
            state = await self.get_session_state()
            if state["status"] == "WORKING":
                me = state.get("me") or {}
                return True, str(me.get("id") or me.get("pushName") or "WhatsApp QR connected")
            return False, f"Session status: {state['status']}"
        except Exception as exc:
            return False, str(exc)

    async def send_text(self, to: str, body: str) -> SendResult:
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                res = await client.post(
                    f"{self.base_url}/api/sendText",
                    headers=self._headers(),
                    json={
                        "session": self.session_name,
                        "chatId": self._chat_id(to),
                        "text": body,
                    },
                )
                if res.status_code >= 400:
                    return SendResult(ok=False, error=f"WAHA HTTP {res.status_code}: {res.text[:200]}")
                data = res.json()
                msg_id = str(data.get("id") or data.get("_data", {}).get("id", {}).get("_serialized") or "")
                return SendResult(ok=True, provider_message_id=msg_id or None)
        except Exception as exc:
            logger.exception("WAHA send_text failed")
            return SendResult(ok=False, error=str(exc))

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        # QR-linked WhatsApp sends free-form text directly without Meta template restrictions.
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []
