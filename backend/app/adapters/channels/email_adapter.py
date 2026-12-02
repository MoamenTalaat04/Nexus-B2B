"""Email channel adapter (Gmail API / Microsoft Graph / SMTP)."""

from __future__ import annotations

import asyncio
import base64
import logging
import smtplib
from email.message import EmailMessage
from typing import Any

import httpx

from app.adapters.base import ChannelAdapter, SendResult, TemplateInfo
from app.models.enums import ChannelType

logger = logging.getLogger("app.adapters.email")


class EmailChannelAdapter(ChannelAdapter):
    """Send outreach emails via Google Gmail API, Microsoft Graph, or SMTP."""

    channel: ChannelType = ChannelType.EMAIL

    def __init__(self, *, config: dict[str, Any], secrets: dict[str, Any]) -> None:
        self.provider = str(config.get("provider") or "google_gmail")
        self.from_email = str(config.get("account_label") or config.get("email") or "")
        self.secrets = secrets

    async def check_connection(self) -> tuple[bool, str]:
        token = self.secrets.get("access_token") or self.secrets.get("token")
        if self.provider == "google_gmail" and token:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    res = await client.get(
                        "https://gmail.googleapis.com/gmail/v1/users/me/profile",
                        headers={"Authorization": f"Bearer {token}"},
                    )
                    if res.status_code == 200:
                        return True, str(res.json().get("emailAddress") or self.from_email)
            except Exception as exc:
                return False, str(exc)
        if self.provider == "microsoft_outlook" and token:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    res = await client.get(
                        "https://graph.microsoft.com/v1.0/me",
                        headers={"Authorization": f"Bearer {token}"},
                    )
                    if res.status_code == 200:
                        data = res.json()
                        return True, str(data.get("mail") or data.get("userPrincipalName") or self.from_email)
            except Exception as exc:
                return False, str(exc)
        if self.from_email:
            return True, self.from_email
        return False, "No email credentials configured."

    async def send_text(self, to: str, body: str) -> SendResult:
        subject = "Quick introduction from our team"
        token = self.secrets.get("access_token") or self.secrets.get("token")

        if self.provider == "google_gmail" and token:
            msg = EmailMessage()
            msg["To"] = to
            if self.from_email:
                msg["From"] = self.from_email
            msg["Subject"] = subject
            msg.set_content(body)
            raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    res = await client.post(
                        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"raw": raw},
                    )
                    if res.status_code < 400:
                        return SendResult(ok=True, provider_message_id=str(res.json().get("id") or ""))
                    return SendResult(ok=False, error=f"Gmail HTTP {res.status_code}: {res.text[:200]}")
            except Exception as exc:
                return SendResult(ok=False, error=str(exc))

        if self.provider == "microsoft_outlook" and token:
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    res = await client.post(
                        "https://graph.microsoft.com/v1.0/me/sendMail",
                        headers={"Authorization": f"Bearer {token}"},
                        json={
                            "message": {
                                "subject": subject,
                                "body": {"contentType": "Text", "content": body},
                                "toRecipients": [{"emailAddress": {"address": to}}],
                            }
                        },
                    )
                    if res.status_code < 400:
                        return SendResult(ok=True, provider_message_id=f"msgraph:{to}")
                    return SendResult(ok=False, error=f"Graph HTTP {res.status_code}: {res.text[:200]}")
            except Exception as exc:
                return SendResult(ok=False, error=str(exc))

        smtp_host = str(self.secrets.get("smtp_host") or "")
        smtp_user = str(self.secrets.get("smtp_user") or self.from_email)
        smtp_pass = str(self.secrets.get("smtp_password") or token or "")
        smtp_port = int(self.secrets.get("smtp_port") or 587)
        if smtp_host and smtp_user and smtp_pass:
            try:

                def _send_smtp() -> None:
                    msg = EmailMessage()
                    msg["From"] = smtp_user
                    msg["To"] = to
                    msg["Subject"] = subject
                    msg.set_content(body)
                    with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
                        server.starttls()
                        server.login(smtp_user, smtp_pass)
                        server.send_message(msg)

                await asyncio.to_thread(_send_smtp)
                return SendResult(ok=True, provider_message_id=f"smtp:{to}")
            except Exception as exc:
                return SendResult(ok=False, error=str(exc))

        return SendResult(
            ok=False, error="Email OAuth token with Mail.Send/Gmail scope or SMTP credentials required."
        )

    async def send_template(
        self, to: str, template_name: str, language: str, params: list[str]
    ) -> SendResult:
        text = " ".join(p.strip() for p in params if p and p.strip()) or template_name
        return await self.send_text(to, text)

    async def list_templates(self) -> list[TemplateInfo]:
        return []
