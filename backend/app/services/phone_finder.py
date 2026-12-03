"""Find missing phones (find-phones): fill in mobile numbers for leads that have none.

find_missing_phones(session, tenant_id, lead_ids=None, *, run_id=None, use_places=True, trigger=)
    For each non-deleted, non-opted-out lead of the tenant without a mobile contact, run the contact enrichers
    (Google's stored number, the website crawler, and, when `use_places`, a Place Details lookup with the
    lead's
    Google place id) and save what they find. A `no_contact` lead that gets a mobile moves to `enriched` and
    is
    picked up by the outreach tick; other statuses are left alone.

Facebook and Instagram pages are never scraped (their terms forbid it, and they need a login): the crawler
saves
the page link when the website shows one, and the owner adds the number by hand (POST /leads/{id}/contacts).
"""

import asyncio
import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import lead_state
from app.core.tracing import StepType, agent_run
from app.models.enums import AgentRunKind, ContactType, LeadStatus
from app.models.leads import Contact, Lead
from app.services.enrichment import collect_contacts

logger = logging.getLogger("app.services.phone_finder")

MAX_CONCURRENT_LEADS = 5
MAX_LEADS_PER_RUN = 500


async def leads_without_mobile(
    session: AsyncSession, tenant_id: uuid.UUID, lead_ids: list[uuid.UUID] | None = None
) -> list[Lead]:
    has_mobile = exists().where(
        Contact.tenant_id == tenant_id,
        Contact.lead_id == Lead.id,
        Contact.type == ContactType.MOBILE.value,
    )
    query = (
        select(Lead)
        .where(
            Lead.tenant_id == tenant_id,
            Lead.deleted_at.is_(None),
            Lead.status != LeadStatus.OPTED_OUT.value,
            ~has_mobile,
        )
        .order_by(Lead.created_at.desc(), Lead.id)
        .limit(MAX_LEADS_PER_RUN)
    )
    if lead_ids is not None:
        query = query.where(Lead.id.in_(lead_ids))
    return list((await session.execute(query)).scalars().all())


async def find_missing_phones(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    lead_ids: list[uuid.UUID] | None = None,
    *,
    run_id: uuid.UUID | None = None,
    use_places: bool = True,
    trigger: str = "manual",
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
        semaphore = asyncio.Semaphore(MAX_CONCURRENT_LEADS)
        db_lock = (
            asyncio.Lock()
        )  # one AsyncSession: the network runs in parallel, the database one lead at a time

        async def process(lead: Lead) -> None:
            async with semaphore:
                place_id = lead.source_ref if use_places and lead.source == "google_places" else None
                try:
                    contacts = await collect_contacts(session, run, lead, db_lock=db_lock, place_id=place_id)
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
                if not found:
                    summary["still_missing"] += 1
                    return
                summary["found"] += 1
                if lead.status == LeadStatus.NO_CONTACT.value:
                    async with db_lock:
                        await lead_state.transition(
                            session, lead, LeadStatus.ENRICHED, reason="mobile number found", actor="agent"
                        )
                        lead.next_action_at = datetime.now(UTC)  # the outreach tick picks it up

        await asyncio.gather(*(process(lead) for lead in leads))
        await session.commit()
        await run.step(StepType.DECISION, "find_phones.summary", output=summary)
        run.output_summary = summary
        return summary
