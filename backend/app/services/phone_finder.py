"""Find missing phones (find-phones): the agent fills in mobile numbers for leads that have none, on its own.

find_missing_phones(session, tenant_id, lead_ids=None, *, run_id=None, use_places=True, trigger=)
    For each non-deleted, non-opted-out lead of the tenant without a mobile contact that was not searched in
    the last RETRY_AFTER, run every source of numbers and save what they find:
      1. the phone Google already returned (stored in lead.raw),
      2. the business website and its contact pages,
      3. a Google web search for the business's number, including Google's results for its Facebook and
         Instagram pages (Super Admin's search key; Facebook and Instagram themselves are never opened),
      4. when `use_places`, a Place Details lookup with the lead's Google place id (official Places API).
    A `no_contact` lead that gets a mobile moves to `enriched` and the outreach tick picks it up.

It runs by itself: after every sourcing run for the new leads (use_places=False: Text Search just returned the
same phone fields) and in the daily cycle for older leads still without a mobile. There is no button.
"""

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters import registry
from app.core import lead_state
from app.core.tracing import StepType, agent_run
from app.models.enums import AgentRunKind, ContactType, LeadStatus
from app.models.leads import Contact, Lead
from app.services.enrichment import collect_contacts
from app.services.search_registry import web_search_credentials

logger = logging.getLogger("app.services.phone_finder")

MAX_CONCURRENT_LEADS = 5
MAX_LEADS_PER_RUN = 200
RETRY_AFTER = timedelta(days=7)  # a lead whose search found nothing is searched again a week later


async def leads_without_mobile(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    lead_ids: list[uuid.UUID] | None = None,
    *,
    now: datetime | None = None,
) -> list[Lead]:
    has_mobile = exists().where(
        Contact.tenant_id == tenant_id,
        Contact.lead_id == Lead.id,
        Contact.type == ContactType.MOBILE.value,
    )
    cutoff = ((now or datetime.now(UTC)) - RETRY_AFTER).isoformat()
    last_search = Lead.raw["phone_search"]["at"].astext
    query = (
        select(Lead)
        .where(
            Lead.tenant_id == tenant_id,
            Lead.deleted_at.is_(None),
            Lead.status != LeadStatus.OPTED_OUT.value,
            ~has_mobile,
            or_(last_search.is_(None), last_search < cutoff),
        )
        .order_by(Lead.created_at.desc(), Lead.id)
        .limit(MAX_LEADS_PER_RUN)
    )
    if lead_ids is not None:
        query = query.where(Lead.id.in_(lead_ids))
    return list((await session.execute(query)).scalars().all())


def _area(lead: Lead) -> str | None:
    parts = [p for p in (lead.city, lead.governorate) if p]
    return " ".join(dict.fromkeys(parts)) or None


async def find_missing_phones(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    lead_ids: list[uuid.UUID] | None = None,
    *,
    run_id: uuid.UUID | None = None,
    use_places: bool = True,
    trigger: str = "chained",
) -> dict[str, int]:
    async with agent_run(
        tenant_id,
        AgentRunKind.ENRICHMENT,
        trigger=trigger,
        input={
            "find_phones": True,
            "lead_ids": [str(i) for i in lead_ids] if lead_ids is not None else None,
            "use_places": use_places,
        },
        run_id=run_id,
    ) as run:
        leads = await leads_without_mobile(session, tenant_id, lead_ids)
        summary = {"checked": len(leads), "found": 0, "still_missing": 0, "failed": 0}
        if not leads:
            run.output_summary = summary
            return summary

        credentials = await web_search_credentials(session)
        web = registry.get_phone_web_search(*credentials) if credentials else None
        extra: list[Any] = [web] if web is not None else []
        await run.step(
            StepType.DECISION,
            "find_phones.sources",
            output={"web_search": web is not None, "place_details": use_places},
        )

        semaphore = asyncio.Semaphore(MAX_CONCURRENT_LEADS)
        db_lock = asyncio.Lock()  # one AsyncSession: the network runs in parallel, the database one at a time

        async def process(lead: Lead) -> None:
            async with semaphore:
                place_id = lead.source_ref if use_places and lead.source == "google_places" else None
                try:
                    contacts = await collect_contacts(
                        session,
                        run,
                        lead,
                        db_lock=db_lock,
                        place_id=place_id,
                        area=_area(lead),
                        extra_enrichers=extra,
                    )
                except Exception as exc:
                    summary["failed"] += 1
                    logger.exception("find phones failed for tenant %s lead %s", tenant_id, lead.id)
                    await run.step(
                        StepType.ERROR,
                        "find_phones.lead_failed",
                        input={"lead_id": str(lead.id)},
                        output={"error": type(exc).__name__},
                        lead_id=lead.id,
                    )
                    return
                found = any(c.type == ContactType.MOBILE.value for c in contacts)
                async with db_lock:
                    raw = lead.raw if isinstance(lead.raw, dict) else {}
                    lead.raw = {**raw, "phone_search": {"at": datetime.now(UTC).isoformat(), "found": found}}
                    if found and lead.status == LeadStatus.NO_CONTACT.value:
                        await lead_state.transition(
                            session, lead, LeadStatus.ENRICHED, reason="mobile number found", actor="agent"
                        )
                        lead.next_action_at = datetime.now(UTC)  # the outreach tick picks it up
                summary["found" if found else "still_missing"] += 1

        await asyncio.gather(*(process(lead) for lead in leads))
        await session.commit()
        await run.step(StepType.DECISION, "find_phones.summary", output=summary)
        run.output_summary = summary
        return summary
