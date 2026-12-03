import { api } from "@/lib/api";
import type { RunOut } from "@/lib/leads-types";

export interface FindPhonesSummary {
  checked: number;
  found: number;
  still_missing: number;
  failed: number;
}

/**
 * POST /leads/find-phones, then wait for the run: Google's stored number, a Place Details lookup and the
 * website crawl are tried for every lead without a mobile (or only `leadIds`). Facebook / Instagram pages are
 * never scraped; their links appear in the lead's contacts so the owner can add the number by hand.
 */
export async function findMissingPhones(leadIds?: string[]): Promise<FindPhonesSummary> {
  const { run_id } = await api.post<{ run_id: string }>(
    "/leads/find-phones",
    leadIds ? { lead_ids: leadIds } : {},
    { suppressUnauthorizedRedirect: true },
  );
  for (let i = 0; i < 150; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const run = await api.get<RunOut>(`/runs/${run_id}`, { suppressUnauthorizedRedirect: true });
    if (run.status === "succeeded") {
      const s = (run.output_summary ?? {}) as Partial<FindPhonesSummary>;
      return {
        checked: s.checked ?? 0,
        found: s.found ?? 0,
        still_missing: s.still_missing ?? 0,
        failed: s.failed ?? 0,
      };
    }
    if (run.status === "failed" || run.status === "cancelled") {
      throw new Error(run.error || "Finding phone numbers failed.");
    }
  }
  throw new Error("Still looking for phone numbers. Check back in a few minutes.");
}

export function findPhonesMessage(s: FindPhonesSummary): string {
  if (s.checked === 0) return "Every lead already has a mobile number.";
  const found = `Found ${s.found} new mobile number${s.found === 1 ? "" : "s"}`;
  return s.still_missing > 0
    ? `${found}. ${s.still_missing} lead${s.still_missing === 1 ? "" : "s"} still need a number: open the Google Maps or Facebook link and add it by hand.`
    : `${found}.`;
}
