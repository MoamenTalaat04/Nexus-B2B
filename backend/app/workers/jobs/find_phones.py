"""job_find_missing_phones (find-phones): fill in mobile numbers for leads that have none."""

import uuid
from typing import Any

from app.db import SessionLocal
from app.services.phone_finder import find_missing_phones


async def job_find_missing_phones(
    ctx: dict[str, Any],
    tenant_id: str,
    lead_ids: list[str] | None = None,
    run_id: str | None = None,
    use_places: bool = True,
) -> dict[str, Any]:
    tid = uuid.UUID(str(tenant_id))
    lids = [uuid.UUID(str(i)) for i in lead_ids] if lead_ids is not None else None
    async with SessionLocal() as session:
        summary = await find_missing_phones(
            session,
            tid,
            lids,
            run_id=uuid.UUID(str(run_id)) if run_id else None,
            use_places=use_places,
            trigger="manual" if run_id else "chained",  # the API pre-creates its run; sourcing does not
        )
    return {"status": "succeeded", **summary}
