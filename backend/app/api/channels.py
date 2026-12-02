"""Channels API (CONTRACTS section 11, P3-2). D's Settings → Channels page is built on these routes.

GET  /api/v1/channels                              → {"items": [ChannelOut], "webhook_url": str}
PUT  /api/v1/channels/whatsapp {phone_number_id, waba_id, access_token}
                                                   → ChannelOut (status "connected" or "error" + last_error)
POST /api/v1/channels/whatsapp/test {to}           → TestSendOut (hello_world, or the first approved template)
POST /api/v1/channels/whatsapp/templates/sync      → {"items": [TemplateOut], "total": n}
PUT  /api/v1/channels/whatsapp/templates/{id} {purpose: "intro"|"followup"|null}
                                                   → TemplateOut (the owner tags what each template is for)
The access token is stored encrypted (app.core.crypto) and is never returned. Only owners can change channels.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from urllib.parse import urlencode

import jwt
from fastapi import APIRouter, Depends, Query
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters import registry
from app.config import settings as app_settings
from app.core.crypto import CryptoError, encrypt_json
from app.core.errors import AppError, NotFoundError
from app.core.phones import normalize_eg_phone
from app.core.security import CurrentUser, get_current_user
from app.core.tenancy import get_settings_for
from app.db import get_session
from app.models.enums import ChannelType
from app.models.messaging import ChannelConnection, MessageTemplate
from app.services.messaging import get_whatsapp_connection

router = APIRouter(prefix="/channels", tags=["channels"])

META_STATUS = {
    "APPROVED": "approved",
    "PENDING": "pending",
    "IN_APPEAL": "pending",
}  # anything else: rejected
DEFAULT_PURPOSE_BY_NAME = {"intro": "intro", "followup": "followup", "follow_up": "followup"}


class TemplateOut(BaseModel):
    id: uuid.UUID
    name: str
    language: str
    category: str
    status: str  # approved | pending | rejected
    purpose: str | None  # intro | followup | null (not used by the agent)
    body_text: str
    param_count: int


class ChannelOut(BaseModel):
    channel: str
    status: str  # connected | error | disconnected
    provider: str | None = None
    account_label: str | None = None
    auth_mode: str | None = None
    phone_number_id: str | None = None
    waba_id: str | None = None
    display_phone_number: str | None = None
    verified_name: str | None = None
    quality_rating: str | None = None
    last_checked_at: datetime | None = None
    last_error: str | None = None
    templates: list[TemplateOut] = Field(default_factory=list)


class ChannelsOut(BaseModel):
    items: list[ChannelOut]
    webhook_url: str
    verify_token_configured: bool
    app_secret_configured: bool


class WhatsAppConnectIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    phone_number_id: str = Field(min_length=5, max_length=40, pattern=r"^\d+$")
    waba_id: str = Field(min_length=5, max_length=40, pattern=r"^\d+$")
    access_token: str = Field(min_length=20, max_length=1000)


class TestSendIn(BaseModel):
    to: str


class TestSendOut(BaseModel):
    ok: bool
    to: str
    template_name: str
    provider_message_id: str | None
    error: str | None


class TemplateList(BaseModel):
    items: list[TemplateOut]
    total: int


class TemplatePurposeIn(BaseModel):
    purpose: Literal["intro", "followup"] | None


def webhook_url() -> str:
    return f"{app_settings.PUBLIC_BASE_URL.rstrip('/')}/api/v1/webhooks/whatsapp"


def _owner(user: CurrentUser) -> None:
    if user.role != "owner":
        raise AppError("forbidden", "Only the account owner can change channels.", status_code=403)


def _template_out(t: MessageTemplate) -> TemplateOut:
    return TemplateOut(
        id=t.id,
        name=t.name,
        language=t.language,
        category=t.category,
        status=t.status,
        purpose=t.purpose,
        body_text=t.body_text,
        param_count=t.param_count,
    )


async def _templates(session: AsyncSession, tenant_id: uuid.UUID) -> list[MessageTemplate]:
    rows = await session.execute(
        select(MessageTemplate)
        .where(MessageTemplate.tenant_id == tenant_id, MessageTemplate.channel == ChannelType.WHATSAPP.value)
        .order_by(MessageTemplate.name, MessageTemplate.language)
    )
    return list(rows.scalars())


async def _channel_out(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    row: ChannelConnection | None,
    *,
    channel_name: str = ChannelType.WHATSAPP.value,
) -> ChannelOut:
    templates = (
        [_template_out(t) for t in await _templates(session, tenant_id)]
        if channel_name == ChannelType.WHATSAPP.value
        else []
    )
    if row is None:
        return ChannelOut(channel=channel_name, status="disconnected", templates=templates)
    config: dict[str, Any] = row.config or {}
    return ChannelOut(
        channel=row.channel,
        status=row.status,
        provider=config.get("provider"),
        account_label=config.get("account_label") or config.get("display_phone_number"),
        auth_mode=config.get("auth_mode"),
        phone_number_id=config.get("phone_number_id"),
        waba_id=config.get("waba_id"),
        display_phone_number=config.get("display_phone_number"),
        verified_name=config.get("verified_name"),
        quality_rating=config.get("quality_rating"),
        last_checked_at=row.last_checked_at,
        last_error=row.last_error,
        templates=templates,
    )


async def sync_templates(session: AsyncSession, tenant_id: uuid.UUID) -> list[MessageTemplate]:
    """Upsert message_templates from Meta (by name + language). Owner-set purposes are kept."""
    adapter = await registry.get_channel(session, tenant_id, ChannelType.WHATSAPP)
    remote = await adapter.list_templates()
    existing = {(t.name, t.language): t for t in await _templates(session, tenant_id)}
    for info in remote:
        status = META_STATUS.get(info.status.upper(), "rejected")
        row = existing.get((info.name, info.language))
        if row is None:
            row = MessageTemplate(
                tenant_id=tenant_id,
                channel=ChannelType.WHATSAPP.value,
                name=info.name,
                language=info.language,
                purpose=DEFAULT_PURPOSE_BY_NAME.get(info.name.lower()),
            )
            session.add(row)
        row.category = info.category
        row.status = status
        row.body_text = info.body_text
        row.param_count = info.param_count
    await session.flush()
    return await _templates(session, tenant_id)


# ---------------------------------------------------------------------------------------------- routes


ORDERED_CHANNELS = (
    ChannelType.WHATSAPP,
    ChannelType.TELEGRAM,
    ChannelType.FACEBOOK,
    ChannelType.INSTAGRAM,
    ChannelType.TWITTER,
    ChannelType.EMAIL,
    ChannelType.PHONE,
)


class AuthorizeChannelIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    provider: str | None = Field(default=None, max_length=60)
    account_label: str | None = Field(default=None, max_length=160)
    auth_mode: str | None = Field(default=None, max_length=60)
    config: dict[str, Any] = Field(default_factory=dict)
    secrets: dict[str, Any] = Field(default_factory=dict)


@router.get("", response_model=ChannelsOut)
async def list_channels(
    user: CurrentUser = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> ChannelsOut:
    rows = (
        (
            await session.execute(
                select(ChannelConnection).where(ChannelConnection.tenant_id == user.tenant_id)
            )
        )
        .scalars()
        .all()
    )
    by_channel = {row.channel: row for row in rows}
    items = [
        await _channel_out(
            session,
            user.tenant_id,
            by_channel.get(ch.value),
            channel_name=ch.value,
        )
        for ch in ORDERED_CHANNELS
    ]
    return ChannelsOut(
        items=items,
        webhook_url=webhook_url(),
        verify_token_configured=bool(app_settings.WHATSAPP_VERIFY_TOKEN),
        app_secret_configured=bool(app_settings.WHATSAPP_APP_SECRET),
    )


@router.post("/{channel}/authorize", response_model=ChannelOut)
async def authorize_channel(
    channel: ChannelType,
    body: AuthorizeChannelIn,
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ChannelOut:
    """Connect/authorize any communication channel for this tenant."""
    _owner(user)
    row = (
        await session.execute(
            select(ChannelConnection).where(
                ChannelConnection.tenant_id == user.tenant_id,
                ChannelConnection.channel == channel.value,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = ChannelConnection(tenant_id=user.tenant_id, channel=channel.value)
        session.add(row)

    config: dict[str, Any] = {**body.config}
    if body.provider:
        config["provider"] = body.provider
    if body.account_label:
        config["account_label"] = body.account_label
    if body.auth_mode:
        config["auth_mode"] = body.auth_mode
    if channel == ChannelType.WHATSAPP and body.account_label and "display_phone_number" not in config:
        config["display_phone_number"] = body.account_label

    if body.secrets:
        try:
            row.secrets_encrypted = encrypt_json(body.secrets)
        except CryptoError as exc:
            raise AppError("encryption_not_configured", str(exc), 500) from exc

    if channel == ChannelType.TELEGRAM and body.secrets.get("token"):
        from app.adapters.channels.telegram_channel import TelegramChannelAdapter

        ok, detail = await TelegramChannelAdapter(bot_token=str(body.secrets["token"])).check_connection()
        if not ok:
            raise AppError("telegram_invalid_token", f"Telegram verification failed: {detail}", 400)
        config["account_label"] = detail

    row.config = config
    row.status = "connected"
    row.last_error = None
    row.last_checked_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(row)
    return await _channel_out(session, user.tenant_id, row, channel_name=channel.value)


EMAIL_OAUTH_CONNECTIONS = {
    "google": ("google-oauth2", "google_gmail", "https://mail.google.com/"),
    "microsoft": ("windowslive", "microsoft_outlook", "Mail.Send offline_access"),
}


@router.get("/email/oauth/{provider}")
async def start_email_oauth(
    provider: Literal["google", "microsoft"],
    user: CurrentUser = Depends(get_current_user),
) -> RedirectResponse:
    """Start Auth0 OAuth consent popup for connecting Gmail or Microsoft Outlook."""
    from app.core.security import is_auth0_configured

    _owner(user)
    if not is_auth0_configured():
        raise AppError("auth0_not_configured", "Auth0 credentials are not configured in .env.", 503)

    connection, provider_key, conn_scope = EMAIL_OAUTH_CONNECTIONS[provider]
    state = jwt.encode(
        {
            "tenant_id": str(user.tenant_id),
            "user_id": str(user.user_id),
            "provider": provider_key,
            "exp": datetime.now(UTC) + timedelta(minutes=10),
        },
        app_settings.JWT_SECRET,
        algorithm="HS256",
    )
    callback_url = f"{app_settings.PUBLIC_BASE_URL.rstrip('/')}/api/v1/channels/email/oauth/callback"
    params = urlencode(
        {
            "response_type": "code",
            "client_id": app_settings.AUTH0_CLIENT_ID,
            "redirect_uri": callback_url,
            "scope": "openid profile email offline_access",
            "connection": connection,
            "connection_scope": conn_scope,
            "access_type": "offline",
            "prompt": "consent",
            "state": state,
        }
    )
    return RedirectResponse(url=f"https://{app_settings.AUTH0_DOMAIN}/authorize?{params}", status_code=302)


@router.get("/email/oauth/callback", response_class=HTMLResponse)
async def email_oauth_callback(
    code: str = Query(...),
    state: str = Query(...),
    session: AsyncSession = Depends(get_session),
) -> HTMLResponse:
    """Complete Auth0 Email OAuth popup and notify parent window via postMessage."""
    from app.core.security import auth0_exchange_code_with_tokens

    try:
        claims = jwt.decode(state, app_settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = uuid.UUID(claims["tenant_id"])
        provider_key = str(claims["provider"])
    except Exception as exc:
        raise AppError("invalid_state", "Invalid or expired OAuth state.", 400) from exc

    callback_url = f"{app_settings.PUBLIC_BASE_URL.rstrip('/')}/api/v1/channels/email/oauth/callback"
    tokens, userinfo = await auth0_exchange_code_with_tokens(code=code, redirect_uri=callback_url)
    email = str(userinfo.get("email") or userinfo.get("name") or "connected-email")

    row = (
        await session.execute(
            select(ChannelConnection).where(
                ChannelConnection.tenant_id == tenant_id,
                ChannelConnection.channel == ChannelType.EMAIL.value,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = ChannelConnection(tenant_id=tenant_id, channel=ChannelType.EMAIL.value)
        session.add(row)

    row.config = {
        "provider": provider_key,
        "account_label": email,
        "auth_mode": "auth0_oauth",
    }
    row.secrets_encrypted = encrypt_json(
        {
            "access_token": tokens.get("access_token"),
            "refresh_token": tokens.get("refresh_token"),
        }
    )
    row.status = "connected"
    row.last_error = None
    row.last_checked_at = datetime.now(UTC)
    await session.commit()

    return HTMLResponse(
        content=f"""<!doctype html>
<html><body style="font-family:sans-serif;text-align:center;padding:40px;">
<h3>Email Connected ({email})</h3>
<p>You can close this window.</p>
<script>
if (window.opener) {{
  window.opener.postMessage({{ type: "nexus:channel-authorized", channel: "email", email: {email!r} }}, "*");
}}
window.close();
</script>
</body></html>"""
    )


@router.get("/{channel}/oauth-info")
async def channel_oauth_info(
    channel: Literal["facebook", "instagram", "twitter"],
    user: CurrentUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Return OAuth authorize URL when developer app keys are set, or clear limitation details."""
    _owner(user)
    if channel in ("facebook", "instagram"):
        if app_settings.META_APP_ID:
            scope = (
                "pages_messaging,pages_manage_metadata"
                if channel == "facebook"
                else "instagram_basic,instagram_manage_messages"
            )
            redirect_uri = (
                f"{app_settings.PUBLIC_BASE_URL.rstrip('/')}/api/v1/channels/{channel}/oauth/callback"
            )
            query = urlencode(
                {"client_id": app_settings.META_APP_ID, "redirect_uri": redirect_uri, "scope": scope}
            )
            url = f"https://www.facebook.com/v20.0/dialog/oauth?{query}"
            return {"configured": True, "auth_url": url}
        return {
            "configured": False,
            "limitation": "Meta OAuth popup requires META_APP_ID & META_APP_SECRET in .env plus Meta App "
            "Review for external pages.",
        }
    if app_settings.TWITTER_CLIENT_ID:
        return {"configured": True, "auth_url": ""}
    return {
        "configured": False,
        "limitation": "X (Twitter) DM API requires TWITTER_CLIENT_ID & paid X API Basic+ tier (Free tier "
        "blocks DMs).",
    }


@router.delete("/{channel}", response_model=ChannelOut)
async def disconnect_channel(
    channel: ChannelType,
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ChannelOut:
    """Disconnect a channel and clear its stored secrets."""
    _owner(user)
    row = (
        await session.execute(
            select(ChannelConnection).where(
                ChannelConnection.tenant_id == user.tenant_id,
                ChannelConnection.channel == channel.value,
            )
        )
    ).scalar_one_or_none()
    if row is not None:
        row.status = "disconnected"
        row.secrets_encrypted = None
        row.last_error = None
        row.last_checked_at = datetime.now(UTC)
        await session.commit()
        await session.refresh(row)
    return await _channel_out(session, user.tenant_id, row, channel_name=channel.value)


class WhatsAppQROut(BaseModel):
    status: str  # STARTING | SCAN_QR_CODE | WORKING | FAILED | UNAVAILABLE
    qr_data_url: str | None = None
    me: dict[str, Any] | None = None
    waha_available: bool = True
    error: str | None = None


@router.get("/whatsapp/qr", response_model=WhatsAppQROut)
async def whatsapp_qr_status(
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> WhatsAppQROut:
    """Start/poll the tenant's WAHA WhatsApp QR session and auto-save when scanned."""
    _owner(user)
    from app.adapters.channels.waha import WhatsAppQRAdapter

    session_name = f"tenant_{str(user.tenant_id).replace('-', '')}"
    adapter = WhatsAppQRAdapter(session_name=session_name)
    try:
        state = await adapter.get_session_state()
    except Exception as exc:
        return WhatsAppQROut(
            status="UNAVAILABLE",
            waha_available=False,
            error=f"WAHA gateway unreachable: {exc}",
        )

    if state["status"] == "WORKING":
        me = state.get("me") or {}
        phone = str(me.get("id") or "").split("@")[0]
        label = (
            f"+{phone}"
            if phone and not phone.startswith("+")
            else (phone or str(me.get("pushName") or "WhatsApp QR"))
        )
        row = await get_whatsapp_connection(session, user.tenant_id)
        if row is None:
            row = ChannelConnection(tenant_id=user.tenant_id, channel=ChannelType.WHATSAPP.value)
            session.add(row)
        row.config = {
            "provider": "whatsapp_qr",
            "auth_mode": "qr_linked",
            "session_name": session_name,
            "tenant_id": str(user.tenant_id),
            "account_label": label,
            "display_phone_number": label,
            "verified_name": me.get("pushName"),
        }
        row.status = "connected"
        row.last_error = None
        row.last_checked_at = datetime.now(UTC)
        await session.commit()

    return WhatsAppQROut(
        status=state["status"],
        qr_data_url=state.get("qr_data_url"),
        me=state.get("me"),
        waha_available=True,
    )


@router.put("/whatsapp", response_model=ChannelOut)
async def connect_whatsapp(
    body: WhatsAppConnectIn,
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ChannelOut:
    _owner(user)
    taken = await session.scalar(
        select(ChannelConnection.tenant_id).where(
            ChannelConnection.channel == ChannelType.WHATSAPP.value,
            ChannelConnection.config["phone_number_id"].astext == body.phone_number_id,
            ChannelConnection.tenant_id != user.tenant_id,
        )
    )
    if taken is not None:
        raise AppError("phone_number_in_use", "This WhatsApp number is connected to another account.", 409)
    config: dict[str, Any] = {"phone_number_id": body.phone_number_id, "waba_id": body.waba_id}
    secrets = {"access_token": body.access_token}
    try:
        encrypted = encrypt_json(secrets)
    except CryptoError as exc:
        raise AppError("encryption_not_configured", str(exc), 500) from exc

    adapter = registry.build_channel(ChannelType.WHATSAPP, config, secrets)
    ok, detail = await adapter.check_connection()
    if ok:
        phone_details = getattr(adapter, "phone_details", None)  # optional extra on our adapters
        details: dict[str, Any] = await phone_details() if phone_details is not None else {}
        config["display_phone_number"] = details.get("display_phone_number") or detail
        for key in ("verified_name", "quality_rating"):
            if details.get(key):
                config[key] = details[key]

    row = await get_whatsapp_connection(session, user.tenant_id)
    if row is None:
        row = ChannelConnection(tenant_id=user.tenant_id, channel=ChannelType.WHATSAPP.value)
        session.add(row)
    row.config = config
    row.secrets_encrypted = encrypted
    row.status = "connected" if ok else "error"
    row.last_error = None if ok else detail
    row.last_checked_at = datetime.now(UTC)
    await session.flush()
    if ok:
        try:
            await sync_templates(session, user.tenant_id)
        except Exception as exc:  # templates can be synced later from the page
            row.last_error = f"connected, but templates could not be loaded: {exc}"[:500]
    await session.commit()
    return await _channel_out(session, user.tenant_id, row)


@router.post("/whatsapp/test", response_model=TestSendOut)
async def test_send(
    body: TestSendIn,
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TestSendOut:
    _owner(user)
    to = normalize_eg_phone(body.to)
    if to is None:
        raise AppError("invalid_phone", "Enter an Egyptian mobile number, e.g. 010 1234 5678.", 400)
    settings = await get_settings_for(session, user.tenant_id)
    if settings.demo_mode and to not in (settings.demo_whitelist or []):
        raise AppError(
            "not_whitelisted",
            "Demo mode is on: add this number to the demo phones (Settings) before sending a test.",
            400,
        )
    try:
        adapter = await registry.get_channel(session, user.tenant_id, ChannelType.WHATSAPP)
    except registry.ChannelNotConnected as exc:
        raise AppError("channel_not_connected", "Connect WhatsApp first.", 400) from exc
    approved = [t for t in await _templates(session, user.tenant_id) if t.status == "approved"]
    template = next((t for t in approved if t.name == "hello_world"), None) or (
        approved[0] if approved else None
    )
    name = template.name if template else "hello_world"
    language = template.language if template else "en_US"
    params = ["تجربة"] * (template.param_count if template else 0)
    result = await adapter.send_template(to=to, template_name=name, language=language, params=params)
    return TestSendOut(
        ok=result.ok,
        to=to,
        template_name=name,
        provider_message_id=result.provider_message_id,
        error=result.error,
    )


@router.post("/whatsapp/templates/sync", response_model=TemplateList)
async def sync(
    user: CurrentUser = Depends(get_current_user), session: AsyncSession = Depends(get_session)
) -> TemplateList:
    _owner(user)
    try:
        rows = await sync_templates(session, user.tenant_id)
    except registry.ChannelNotConnected as exc:
        raise AppError("channel_not_connected", "Connect WhatsApp first.", 400) from exc
    except Exception as exc:
        raise AppError("template_sync_failed", f"Could not load the templates from Meta: {exc}", 502) from exc
    await session.commit()
    return TemplateList(items=[_template_out(t) for t in rows], total=len(rows))


@router.put("/whatsapp/templates/{template_id}", response_model=TemplateOut)
async def tag_template(
    template_id: uuid.UUID,
    body: TemplatePurposeIn,
    user: CurrentUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> TemplateOut:
    _owner(user)
    row = (
        await session.execute(
            select(MessageTemplate).where(
                MessageTemplate.id == template_id, MessageTemplate.tenant_id == user.tenant_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundError("template")
    row.purpose = body.purpose
    await session.commit()
    return _template_out(row)
