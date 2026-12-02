"""Where business code gets external-system adapters (CONTRACTS section 7). Never import a concrete adapter.

How to add an adapter: put the module next to its siblings (e.g. app/adapters/search/<name>.py) with a
class that implements the Protocol from app/adapters/base.py, then map its name in the matching getter
below. Real adapters are imported lazily, so a missing module only fails when it is actually used.

Stand-in written in P2-1 with only get_search_source. P3-2 (B) added get_channel / build_channel for the
WhatsApp channel. P0-1 owns this file and adds the mocks plus get_enrichers / get_notifier.
"""

import importlib
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.base import ChannelAdapter, Enricher, Notifier, SearchSource
from app.config import settings
from app.models.enums import ChannelType

# name → (module, class, the task that adds it)
_SEARCH_SOURCES = {
    "google_places": ("app.adapters.search.google_places", "GooglePlacesSource", "P2-1"),
}
_MOCK_SEARCH = ("app.adapters.search.mock", "MockSearchSource", "P0-1")

# ------------------------------------------------------------------------------------ enrichers (P3-1)

_ENRICHERS = {
    "places_contacts": (
        "app.adapters.enrichment.places_contacts",
        "PlacesContactsEnricher",
        "P3-1",
    ),
    "website_crawler": (
        "app.adapters.enrichment.website_crawler",
        "WebsiteCrawlerEnricher",
        "P3-1",
    ),
}
_MOCK_ENRICHER = ("app.adapters.enrichment.mock", "MockEnricher", "P0-1")

# ------------------------------------------------------------------------------------ notifiers (P4-2)

_NOTIFIERS = {
    "telegram": ("app.adapters.notify.telegram", "TelegramNotifier", "P4-2"),
}
_MOCK_NOTIFIER = ("app.adapters.notify.mock", "MockNotifier", "P0-1")


def _load(module_name: str, class_name: str, task: str) -> type:
    try:
        module = importlib.import_module(module_name)
    except ModuleNotFoundError as exc:
        if exc.name != module_name:
            raise
        raise NotImplementedError(f"{module_name} does not exist yet; it is added in {task}.") from exc
    cls: type = getattr(module, class_name)
    return cls


def get_search_source(name: str = "google_places") -> SearchSource:
    """The search source `name`, or the mock when USE_MOCK_ADAPTERS=true."""
    if settings.USE_MOCK_ADAPTERS:
        source: SearchSource = _load(*_MOCK_SEARCH)()
        return source
    if name not in _SEARCH_SOURCES:
        raise ValueError(f"Unknown search source {name!r}. Known: {', '.join(_SEARCH_SOURCES)}.")
    source = _load(*_SEARCH_SOURCES[name])()
    return source


def get_enrichers() -> list[Enricher]:
    """All configured contact enrichers, or the deterministic mock in mock mode."""
    if settings.USE_MOCK_ADAPTERS:
        mock: Enricher = _load(*_MOCK_ENRICHER)()
        return [mock]

    enrichers: list[Enricher] = []
    for module_name, class_name, task in _ENRICHERS.values():
        enrichers.append(_load(module_name, class_name, task)())
    return enrichers


def get_notifier() -> Notifier:
    """The configured owner notifier, or the in-memory mock in mock mode."""
    if settings.USE_MOCK_ADAPTERS:
        mock: Notifier = _load(*_MOCK_NOTIFIER)()
        return mock
    module_name, class_name, task = _NOTIFIERS["telegram"]
    notifier: Notifier = _load(module_name, class_name, task)()
    return notifier


# ------------------------------------------------------------------------------------ channels (P3-2)

_CHANNELS = {
    ChannelType.WHATSAPP: ("app.adapters.channels.whatsapp_cloud", "WhatsAppCloudAdapter", "P3-2"),
}
_MOCK_CHANNEL = ("app.adapters.channels.mock", "MockChannel", "P0-1")


class ChannelNotConnected(Exception):
    """The tenant has no working connection for this channel (Settings → Channels)."""

    def __init__(self, channel: ChannelType, reason: str = "not connected") -> None:
        super().__init__(f"{channel.value} is {reason}")
        self.channel = channel
        self.reason = reason


def build_channel(channel: ChannelType, config: dict[str, Any], secrets: dict[str, Any]) -> ChannelAdapter:
    """An adapter for explicit credentials (used to test them before saving), or the mock in mock mode."""
    import os

    if (
        channel == ChannelType.WHATSAPP
        and config.get("auth_mode") == "qr_linked"
        and not os.getenv("PYTEST_CURRENT_TEST")
    ):
        from app.adapters.channels.waha import WhatsAppQRAdapter

        session_name = str(config.get("session_name") or f"tenant_{config.get('tenant_id', '')}")
        return WhatsAppQRAdapter(session_name=session_name)
    if channel == ChannelType.EMAIL:
        from app.adapters.channels.email_adapter import EmailChannelAdapter

        return EmailChannelAdapter(config=config, secrets=secrets)
    if channel == ChannelType.TELEGRAM:
        from app.adapters.channels.telegram_channel import TelegramChannelAdapter

        return TelegramChannelAdapter(bot_token=str(secrets.get("token") or ""))
    if channel in (ChannelType.FACEBOOK, ChannelType.INSTAGRAM):
        from app.adapters.channels.social import MetaSocialAdapter

        return MetaSocialAdapter(
            access_token=str(secrets.get("token") or secrets.get("access_token") or ""),
            page_id=str(config.get("page_id") or config.get("account_label") or "me"),
            platform=channel.value,
        )
    if channel == ChannelType.TWITTER:
        from app.adapters.channels.social import TwitterDMAdapter

        return TwitterDMAdapter(access_token=str(secrets.get("token") or secrets.get("access_token") or ""))
    if channel == ChannelType.PHONE:
        from app.adapters.channels.voice_call import VoiceCallAdapter

        return VoiceCallAdapter(config=config, secrets=secrets)
    if settings.USE_MOCK_ADAPTERS:
        mock: ChannelAdapter = _load(*_MOCK_CHANNEL)(
            phone_number_id=str(config.get("phone_number_id") or "mock-phone-id"),
            access_token=str(secrets.get("access_token") or "mock-token"),
        )
        return mock
    if channel not in _CHANNELS:
        raise ChannelNotConnected(channel, "not supported yet")
    adapter: ChannelAdapter = _load(*_CHANNELS[channel])(
        phone_number_id=str(config["phone_number_id"]),
        waba_id=str(config.get("waba_id") or ""),
        access_token=str(secrets["access_token"]),
    )
    return adapter


async def get_channel(session: AsyncSession, tenant_id: uuid.UUID, channel: ChannelType) -> ChannelAdapter:
    """The tenant's adapter for `channel` from channel_connections (secrets decrypted), or the mock.

    Raises ChannelNotConnected when there is no connected row (real mode only).
    """
    import os

    from app.core.crypto import decrypt_json  # local: keeps the registry importable without a key
    from app.models.messaging import ChannelConnection

    row = (
        await session.execute(
            select(ChannelConnection).where(
                ChannelConnection.tenant_id == tenant_id,
                ChannelConnection.channel == ChannelType(channel).value,
            )
        )
    ).scalar_one_or_none()

    if (
        channel == ChannelType.WHATSAPP
        and row is not None
        and row.status == "connected"
        and (row.config or {}).get("auth_mode") == "qr_linked"
        and not os.getenv("PYTEST_CURRENT_TEST")
    ):
        return build_channel(ChannelType.WHATSAPP, dict(row.config or {}), {})

    if (
        channel
        in (
            ChannelType.EMAIL,
            ChannelType.TELEGRAM,
            ChannelType.FACEBOOK,
            ChannelType.INSTAGRAM,
            ChannelType.TWITTER,
            ChannelType.PHONE,
        )
        and row is not None
        and row.status == "connected"
        and not os.getenv("PYTEST_CURRENT_TEST")
    ):
        secrets = decrypt_json(row.secrets_encrypted) if row.secrets_encrypted else {}
        return build_channel(ChannelType(channel), dict(row.config or {}), secrets)

    if settings.USE_MOCK_ADAPTERS:
        return build_channel(channel, {}, {})

    if row is None or row.status != "connected" or not row.secrets_encrypted:
        raise ChannelNotConnected(ChannelType(channel))
    return build_channel(ChannelType(channel), dict(row.config or {}), decrypt_json(row.secrets_encrypted))
