"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Building2,
  ChevronRight,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ADMIN_ROUTES } from "@/config/routes";
import {
  formatCount,
  type AdminOverview,
  type DayPoint,
} from "@/features/admin/customers-types";
import { formatWhen } from "@/features/admin/moderation-types";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

function Kpi({
  label,
  value,
  hint,
  icon: Icon,
  tone,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Users;
  tone?: string;
  href?: string;
}) {
  const body = (
    <Card className={cn("h-full", href && "transition-colors hover:border-primary/40")}>
      <CardContent className="flex items-start gap-3 py-4">
        <div className={cn("rounded-xl bg-muted p-2.5", tone)}>
          <Icon className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="text-2xl font-bold tabular-nums text-foreground">{value}</p>
          <p className="text-xs font-medium text-foreground">{label}</p>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="block h-full rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

/** One measure over 14 days: single-hue bars on a baseline, hover shows the exact value. */
function DailyBars({ title, points, pick }: { title: string; points: DayPoint[]; pick: (p: DayPoint) => number }) {
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map(pick);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const shown = hover ?? values.length - 1;
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatCount(total)} in 14 days
        </p>
      </div>
      <div
        className="relative flex h-28 items-end gap-[2px] border-b border-border"
        role="img"
        aria-label={`${title}: ${total} in the last 14 days`}
        onMouseLeave={() => setHover(null)}
      >
        {values.map((v, i) => (
          <div
            key={points[i].day}
            className="group flex h-full flex-1 cursor-default items-end"
            onMouseEnter={() => setHover(i)}
          >
            <div
              className={cn(
                "w-full rounded-t-[4px] bg-primary transition-opacity",
                hover !== null && hover !== i && "opacity-40",
              )}
              style={{ height: v === 0 ? 0 : `max(${(v / max) * 100}%, 3px)` }}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {shortDay(points[shown].day)}: <span className="font-medium text-foreground">{formatCount(values[shown])}</span>
      </p>
    </div>
  );
}

function ActivityTable({ points }: { points: DayPoint[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="py-1.5 pr-3 font-medium">Day</th>
            <th className="py-1.5 pr-3 text-right font-medium">Messages sent</th>
            <th className="py-1.5 pr-3 text-right font-medium">Replies received</th>
            <th className="py-1.5 text-right font-medium">New workspaces</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {[...points].reverse().map((p) => (
            <tr key={p.day} className="border-b border-border/60 last:border-0">
              <td className="py-1.5 pr-3">{shortDay(p.day)}</td>
              <td className="py-1.5 pr-3 text-right">{p.messages_sent}</td>
              <td className="py-1.5 pr-3 text-right">{p.messages_received}</td>
              <td className="py-1.5 text-right">{p.signups}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminDashboard() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<AdminOverview>("/admin/overview"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Admin Dashboard</h1>
          <p className="text-sm text-muted-foreground">How NEXUS customers are doing across the platform.</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          Refresh
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {!data ? (
        loading && (
          <div className="flex justify-center py-16 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              label="Customer workspaces"
              value={formatCount(data.workspaces_total)}
              hint={`+${data.workspaces_new_7d} this week · ${data.workspaces_active_7d} active`}
              icon={Building2}
              href={ADMIN_ROUTES.customers}
            />
            <Kpi
              label="Customer users"
              value={formatCount(data.users_total)}
              hint={data.users_banned ? `${data.users_banned} banned` : "None banned"}
              icon={Users}
            />
            <Kpi
              label="Messages this week"
              value={formatCount(data.messages_sent_7d)}
              hint={`${formatCount(data.messages_received_7d)} replies received`}
              icon={MessageSquare}
            />
            <Kpi
              label="Open moderation flags"
              value={formatCount(data.open_flags)}
              hint={`${data.open_high_flags} high severity`}
              icon={ShieldAlert}
              tone={data.open_high_flags ? "text-destructive" : undefined}
              href={ADMIN_ROUTES.moderation}
            />
            <Kpi
              label="AI agents on"
              value={formatCount(data.agents_enabled)}
              hint={`${data.whatsapp_connected} WhatsApp connected`}
              icon={Bot}
            />
            <Kpi
              label="Leads"
              value={formatCount(data.leads_total)}
              hint={`+${formatCount(data.leads_new_7d)} this week`}
              icon={Users}
            />
            <Kpi
              label="AI runs this week"
              value={formatCount(data.runs_7d)}
              hint={`${data.runs_failed_7d} failed · $${Number(data.llm_cost_usd_30d).toFixed(2)} LLM cost (30 d)`}
              icon={Bot}
              tone={data.runs_failed_7d ? "text-amber-600 dark:text-amber-300" : undefined}
            />
            <Kpi
              label="Suspended workspaces"
              value={formatCount(data.workspaces_suspended)}
              icon={Building2}
              href={`${ADMIN_ROUTES.customers}?status=suspended`}
            />
          </div>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Last 14 days</CardTitle>
                <CardDescription>Daily totals across all customers (UTC days). Hover a bar for its value.</CardDescription>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setAsTable((v) => !v)}>
                {asTable ? "Show as charts" : "Show as table"}
              </Button>
            </CardHeader>
            <CardContent>
              {asTable ? (
                <ActivityTable points={data.daily} />
              ) : (
                <div className="grid gap-6 md:grid-cols-3">
                  <DailyBars title="Messages sent" points={data.daily} pick={(p) => p.messages_sent} />
                  <DailyBars title="Replies received" points={data.daily} pick={(p) => p.messages_received} />
                  <DailyBars title="New workspaces" points={data.daily} pick={(p) => p.signups} />
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangle className="size-4 text-amber-600 dark:text-amber-300" /> Needs attention
                </CardTitle>
                <CardDescription>Failed AI runs or messages, WhatsApp errors and open high flags.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.attention.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Nothing needs attention right now.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.attention.map((a) => (
                      <li key={a.id}>
                        <Link
                          href={`${ADMIN_ROUTES.customers}/${a.id}`}
                          className="flex items-center justify-between gap-3 py-2.5 hover:text-primary"
                        >
                          <div className="min-w-0">
                            <p dir="auto" className="truncate font-medium">{a.name}</p>
                            <p className="text-xs text-muted-foreground">{a.reasons.join(" · ")}</p>
                          </div>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Newest customers</CardTitle>
                <CardDescription>The latest workspaces to sign up.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.recent_signups.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">No customers yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.recent_signups.map((w) => (
                      <li key={w.id}>
                        <Link
                          href={`${ADMIN_ROUTES.customers}/${w.id}`}
                          className="flex items-center justify-between gap-3 py-2.5 hover:text-primary"
                        >
                          <div className="min-w-0">
                            <p dir="auto" className="truncate font-medium">{w.name}</p>
                            <p className="truncate text-xs text-muted-foreground">{w.owner_email ?? "No owner"}</p>
                          </div>
                          <span className="shrink-0 text-xs text-muted-foreground">{formatWhen(w.created_at)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
