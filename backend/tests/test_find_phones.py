"""find-phones: fill in missing mobiles (Place Details + website crawl), and on_whatsapp (numbers WhatsApp
cannot reach are skipped, so the owner calls instead)."""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters import registry
from app.adapters.base import ContactCandidate
from app.adapters.channels.mock import MockChannelAdapter, simulate_status
from app.adapters.enrichment.places_details import PlaceDetailsEnricher
from app.models.enums import ContactType, LeadStatus, StepType
from app.models.leads import Contact, Lead
from app.models.messaging import Message
from app.models.runs import AgentRun
from app.models.tenants import Tenant
from app.services import messaging, phone_finder
from tests.test_whatsapp import (  # noqa: F401  (_mock_channel is an autouse fixture)
    MONDAY_NOON,
    PHONE_ID,
    _mock_channel,
    auth,
    make_lead,
    post_webhook,
    queued_template,
    setup_tenant,
)

# ===== Place Details enricher (official API)


def _details_client(status: int, body: dict[str, Any], seen: list[httpx.Request]) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(status, json=body)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_place_details_returns_the_mobile_with_the_field_mask() -> None:
    seen: list[httpx.Request] = []
    client = _details_client(
        200, {"internationalPhoneNumber": "+20 10 1234 5678", "nationalPhoneNumber": "010 12345678"}, seen
    )
    found = await PlaceDetailsEnricher("k", client=client).enrich(
        lead_name="x", website=None, known=[], place_id="ChIJabc"
    )
    assert [(c.type, c.value, c.source) for c in found] == [
        (ContactType.MOBILE, "+201012345678", "google_places")
    ]
    assert str(seen[0].url) == "https://places.googleapis.com/v1/places/ChIJabc"
    assert seen[0].headers["X-Goog-FieldMask"] == "nationalPhoneNumber,internationalPhoneNumber"


async def test_place_details_landline_and_not_found() -> None:
    seen: list[httpx.Request] = []
    landline = _details_client(200, {"nationalPhoneNumber": "02 2345 6789"}, seen)
    found = await PlaceDetailsEnricher("k", client=landline).enrich(
        lead_name="x", website=None, known=[], place_id="p"
    )
    assert [c.type for c in found] == [ContactType.LANDLINE]
    gone = _details_client(404, {}, seen)
    assert (
        await PlaceDetailsEnricher("k", client=gone).enrich(
            lead_name="x", website=None, known=[], place_id="p"
        )
        == []
    )


async def test_place_details_skips_without_place_id_key_or_when_a_phone_is_known() -> None:
    seen: list[httpx.Request] = []
    client = _details_client(200, {"nationalPhoneNumber": "01012345678"}, seen)
    known = [ContactCandidate(type=ContactType.MOBILE, value="+201099999999", source="google_places")]
    assert await PlaceDetailsEnricher("k", client=client).enrich(lead_name="x", website=None, known=[]) == []
    assert (
        await PlaceDetailsEnricher("", client=client).enrich(
            lead_name="x", website=None, known=[], place_id="p"
        )
        == []
    )
    assert (
        await PlaceDetailsEnricher("k", client=client).enrich(
            lead_name="x", website=None, known=known, place_id="p"
        )
        == []
    )
    assert seen == []  # never paid for a lookup


# ===== find_missing_phones (service)


class _Run:
    def __init__(self) -> None:
        self.steps: list[tuple[StepType, str, dict[str, Any]]] = []
        self.output_summary: dict[str, Any] | None = None

    async def step(self, step_type: StepType, name: str, **kwargs: Any) -> None:
        self.steps.append((step_type, name, kwargs))


class _Enricher:
    """Finds a mobile only for the lead named `hit`; records the place ids it was given."""

    name = "fake_details"

    def __init__(self, hit: str) -> None:
        self.hit = hit
        self.place_ids: dict[str, str | None] = {}

    async def enrich(
        self,
        *,
        lead_name: str,
        website: str | None,
        known: list[ContactCandidate],
        place_id: str | None = None,
    ) -> list[ContactCandidate]:
        self.place_ids[lead_name] = place_id
        if lead_name != self.hit:
            return []
        return [
            ContactCandidate(type=ContactType.MOBILE, value="+201155556666", source="website", confidence=0.6)
        ]


@pytest.fixture
def run(monkeypatch: pytest.MonkeyPatch) -> _Run:
    ctx = _Run()

    @asynccontextmanager
    async def fake_agent_run(*args: Any, **kwargs: Any) -> AsyncIterator[_Run]:
        yield ctx

    monkeypatch.setattr(phone_finder, "agent_run", fake_agent_run)
    return ctx


async def _lead(session: AsyncSession, tenant: Tenant, name: str, status: LeadStatus, **kw: Any) -> Lead:
    lead = Lead(
        tenant_id=tenant.id,
        name=name,
        status=status.value,
        dedupe_key=str(uuid.uuid4()),
        source=kw.get("source", "google_places"),
        source_ref=kw.get("source_ref", f"place-{name}"),
        deleted_at=kw.get("deleted_at"),
    )
    session.add(lead)
    await session.flush()
    return lead


async def test_find_missing_phones_fills_in_and_unblocks_no_contact(
    session: AsyncSession, run: _Run, monkeypatch: pytest.MonkeyPatch
) -> None:
    a, b = Tenant(name="Phones A"), Tenant(name="Phones B")
    session.add_all([a, b])
    await session.flush()
    hit = await _lead(session, a, "hit", LeadStatus.NO_CONTACT)
    miss = await _lead(session, a, "miss", LeadStatus.NEW, source="mock_search")
    opted = await _lead(session, a, "opted", LeadStatus.OPTED_OUT)
    has_mobile = await make_lead(session, a, status=LeadStatus.NEW)
    other_tenant = await _lead(session, b, "hit", LeadStatus.NO_CONTACT)
    enricher = _Enricher("hit")
    monkeypatch.setattr(registry, "get_enrichers", lambda: [enricher])

    summary = await phone_finder.find_missing_phones(session, a.id, use_places=True)

    assert summary == {"checked": 2, "found": 1, "still_missing": 1, "failed": 0}
    assert enricher.place_ids == {"hit": "place-hit", "miss": None}  # only Google leads get a Places lookup
    await session.refresh(hit)
    assert hit.status == LeadStatus.ENRICHED.value and hit.next_action_at is not None
    contacts = (await session.execute(select(Contact).where(Contact.lead_id == hit.id))).scalars().all()
    assert [(c.type, c.value, c.is_primary) for c in contacts] == [("mobile", "+201155556666", True)]
    await session.refresh(other_tenant)
    assert other_tenant.status == LeadStatus.NO_CONTACT.value  # tenant isolation
    for untouched in (miss, opted, has_mobile):
        await session.refresh(untouched)
    assert opted.status == LeadStatus.OPTED_OUT.value
    assert run.steps[-1][1] == "find_phones.summary"


async def test_find_missing_phones_after_sourcing_skips_places_and_respects_lead_ids(
    session: AsyncSession, run: _Run, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant = Tenant(name="Phones C")
    session.add(tenant)
    await session.flush()
    first = await _lead(session, tenant, "hit", LeadStatus.NEW)
    await _lead(session, tenant, "other", LeadStatus.NEW)
    enricher = _Enricher("hit")
    monkeypatch.setattr(registry, "get_enrichers", lambda: [enricher])

    summary = await phone_finder.find_missing_phones(session, tenant.id, [first.id], use_places=False)

    assert summary["checked"] == 1 and summary["found"] == 1
    assert enricher.place_ids == {"hit": None}
    await session.refresh(first)
    assert first.status == LeadStatus.NEW.value  # only no_contact leads change status


# ===== POST /leads/find-phones


async def test_find_phones_endpoint_queues_the_job_for_the_callers_tenant(
    client: AsyncClient, session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant = await setup_tenant(session)
    calls: list[tuple[str, dict[str, Any]]] = []

    async def fake_enqueue(job: str, **kwargs: Any) -> str:
        calls.append((job, kwargs))
        return "job"

    monkeypatch.setattr("app.workers.queue.enqueue", fake_enqueue)
    lead_id = uuid.uuid4()
    resp = await client.post(
        "/api/v1/leads/find-phones",
        json={"lead_ids": [str(lead_id)], "tenant_id": str(uuid.uuid4())},
        headers=auth(tenant.id),
    )
    assert resp.status_code == 202, resp.text
    run_id = resp.json()["run_id"]
    assert calls == [
        (
            "job_find_missing_phones",
            {"tenant_id": str(tenant.id), "run_id": run_id, "lead_ids": [str(lead_id)]},
        )
    ]
    agent_run = await session.get(AgentRun, uuid.UUID(run_id))
    assert agent_run is not None and agent_run.tenant_id == tenant.id and agent_run.kind == "enrichment"

    no_body = await client.post("/api/v1/leads/find-phones", headers=auth(tenant.id))
    assert no_body.status_code == 202 and "lead_ids" not in calls[-1][1]
    assert (await client.post("/api/v1/leads/find-phones")).status_code == 401


# ===== on_whatsapp (not on WhatsApp)


async def _mobiles(session: AsyncSession, lead: Lead) -> dict[str, bool | None]:
    rows = (await session.execute(select(Contact).where(Contact.lead_id == lead.id))).scalars().all()
    return {c.value: c.on_whatsapp for c in rows}


async def test_undeliverable_number_is_marked_and_skipped(client: AsyncClient, session: AsyncSession) -> None:
    tenant = await setup_tenant(session, demo=False)
    lead = await make_lead(session, tenant, mobile="+201011112222")
    session.add(
        Contact(tenant_id=tenant.id, lead_id=lead.id, type="mobile", value="+201233334444", source="website")
    )
    await session.flush()
    first = await queued_template(session, tenant, lead)
    assert (await messaging.send_message_in(session, first.id, now=MONDAY_NOON)).status == "sent"
    await session.refresh(first)
    await post_webhook(
        client,
        simulate_status(
            phone_number_id=PHONE_ID,
            message_id=str(first.provider_message_id),
            status="failed",
            error_code=131026,
        ),
    )
    await session.refresh(first)
    assert first.error and first.error.startswith("undeliverable")
    assert await _mobiles(session, lead) == {"+201011112222": False, "+201233334444": None}

    # the next message goes to the other mobile, and a delivery marks it reachable
    assert await messaging.primary_mobile(session, tenant.id, lead.id) == "+201233334444"
    second = await queued_template(session, tenant, lead)
    assert (await messaging.send_message_in(session, second.id, now=MONDAY_NOON)).status == "sent"
    await session.refresh(second)
    assert MockChannelAdapter.outbox[-1].to == "+201233334444"
    await post_webhook(
        client,
        simulate_status(
            phone_number_id=PHONE_ID, message_id=str(second.provider_message_id), status="delivered"
        ),
    )
    assert (await _mobiles(session, lead))["+201233334444"] is True


async def test_every_mobile_undeliverable_fails_with_not_on_whatsapp(session: AsyncSession) -> None:
    tenant = await setup_tenant(session, demo=False)
    lead = await make_lead(session, tenant)
    contact = (await session.execute(select(Contact).where(Contact.lead_id == lead.id))).scalar_one()
    contact.on_whatsapp = False
    message = await queued_template(session, tenant, lead)
    outcome = await messaging.send_message_in(session, message.id, now=MONDAY_NOON)
    assert (outcome.status, outcome.error) == ("failed", "not_on_whatsapp")


async def test_send_time_undeliverable_marks_the_number(session: AsyncSession) -> None:
    tenant = await setup_tenant(session, demo=False)
    lead = await make_lead(session, tenant, mobile="+201055556666")
    message = await queued_template(session, tenant, lead)
    MockChannelAdapter.fail_next = "undeliverable: Message undeliverable (code 131026)"
    outcome = await messaging.send_message_in(session, message.id, now=MONDAY_NOON)
    assert outcome.status == "failed"
    assert await _mobiles(session, lead) == {"+201055556666": False}


async def test_demo_routed_failures_never_mark_the_leads_number(
    client: AsyncClient, session: AsyncSession
) -> None:
    tenant = await setup_tenant(session)  # demo mode: sent to the whitelisted test phone
    lead = await make_lead(session, tenant, mobile="+201077778888")
    message = await queued_template(session, tenant, lead)
    await messaging.send_message_in(session, message.id, now=MONDAY_NOON)
    await session.refresh(message)
    assert message.redirected_to
    await post_webhook(
        client,
        simulate_status(
            phone_number_id=PHONE_ID,
            message_id=str(message.provider_message_id),
            status="failed",
            error_code=131026,
        ),
    )
    assert await _mobiles(session, lead) == {"+201077778888": None}
    rows = (await session.execute(select(Message).where(Message.lead_id == lead.id))).scalars().all()
    assert len(rows) == 1
