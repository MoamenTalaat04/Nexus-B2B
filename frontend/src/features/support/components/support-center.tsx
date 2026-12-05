"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, LifeBuoy, Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CUSTOMER_ROUTES } from "@/config/routes";
import { TicketStatusBadge } from "@/features/support/components/ticket-parts";
import {
  CATEGORY_LABELS,
  SELECT,
  STATUS_LABELS,
  TEXTAREA,
  formatAgo,
  type Ticket,
  type TicketCategory,
  type TicketDetail,
  type TicketPage,
} from "@/features/support/support-types";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Tab = "active" | "closed" | "all";
const TABS: { value: Tab; label: string }[] = [
  { value: "active", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];
const PAGE_SIZE = 20;

function NewTicketForm({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<TicketCategory>("other");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = subject.trim().length >= 3 && body.trim().length >= 5;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const ticket = await api.post<TicketDetail>("/support/tickets", {
        subject: subject.trim(),
        category,
        body: body.trim(),
      });
      router.push(CUSTOMER_ROUTES.supportDetail(ticket.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send your ticket.");
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">New ticket</CardTitle>
        <CardDescription>Tell us what went wrong. The NEXUS team answers here, and you get a notification.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
            <div className="space-y-1.5">
              <Label htmlFor="ticket-subject">Subject</Label>
              <Input
                id="ticket-subject"
                dir="auto"
                maxLength={200}
                placeholder="e.g. The WhatsApp QR code does not appear"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ticket-category">Topic</Label>
              <select
                id="ticket-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TicketCategory)}
                className={cn(SELECT, "w-full")}
              >
                {(Object.keys(CATEGORY_LABELS) as TicketCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ticket-body">What happened?</Label>
            <textarea
              id="ticket-body"
              dir="auto"
              rows={6}
              maxLength={5000}
              placeholder="What did you do, what did you expect, and what happened instead?"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={TEXTAREA}
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Send ticket
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function SupportCenter() {
  const [tab, setTab] = useState<Tab>("active");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [data, setData] = useState<TicketPage<Ticket> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ status: tab, page: String(page), page_size: String(PAGE_SIZE) });
      setData(await api.get<TicketPage<Ticket>>(`/support/tickets?${params.toString()}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your tickets.");
    } finally {
      setLoading(false);
    }
  }, [tab, page]);

  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);

  const lastPage = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
            <LifeBuoy className="size-5 text-primary" /> Support
          </h1>
          <p className="text-sm text-muted-foreground">Ask the NEXUS team for help and follow their answers.</p>
        </div>
        {!creating && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New ticket
          </Button>
        )}
      </div>

      {creating && <NewTicketForm onCancel={() => setCreating(false)} />}

      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Your tickets</CardTitle>
            <div className="flex gap-1.5" role="tablist" aria-label="Ticket status">
              {TABS.map((t) => (
                <Button
                  key={t.value}
                  role="tab"
                  aria-selected={tab === t.value}
                  size="sm"
                  variant={tab === t.value ? "default" : "outline"}
                  onClick={() => {
                    setTab(t.value);
                    setPage(1);
                  }}
                >
                  {t.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {error && (
            <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {loading && !data ? (
            <div className="flex justify-center py-10 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : data && data.items.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {tab === "closed" ? "No closed tickets." : "No open tickets. Need help? Open a new ticket."}
            </div>
          ) : (
            <ul className={cn("divide-y divide-border/70", loading && "opacity-60")}>
              {data?.items.map((t) => (
                <li key={t.id}>
                  <Link
                    href={CUSTOMER_ROUTES.supportDetail(t.id)}
                    className="flex items-center gap-3 rounded-lg px-1 py-3 hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="text-xs tabular-nums text-muted-foreground">#{t.number}</span>
                        <span dir="auto" className={cn("truncate text-sm", t.has_new_reply ? "font-bold" : "font-medium")}>
                          {t.subject}
                        </span>
                        {t.has_new_reply && <Badge>New reply</Badge>}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {CATEGORY_LABELS[t.category]} · {t.message_count} message{t.message_count === 1 ? "" : "s"} ·
                        updated {formatAgo(t.last_message_at)}
                      </p>
                    </div>
                    <TicketStatusBadge status={t.status} labels={STATUS_LABELS} />
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data && data.total > PAGE_SIZE && (
            <div className="mt-4 flex items-center justify-between text-sm">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span className="text-muted-foreground">
                Page {page} of {lastPage}
              </span>
              <Button size="sm" variant="outline" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
