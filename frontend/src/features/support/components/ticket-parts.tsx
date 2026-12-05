import { Badge } from "@/components/ui/badge";
import {
  PRIORITY_STYLES,
  STATUS_STYLES,
  formatWhen,
  type TicketPriority,
  type TicketStatus,
} from "@/features/support/support-types";
import { cn } from "@/lib/utils";

export function TicketStatusBadge({ status, labels }: { status: TicketStatus; labels: Record<TicketStatus, string> }) {
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap", STATUS_STYLES[status])}>
      {labels[status]}
    </Badge>
  );
}

export function TicketPriorityBadge({ priority }: { priority: TicketPriority }) {
  if (priority === "normal") return null;
  return (
    <Badge variant="outline" className={cn("capitalize", PRIORITY_STYLES[priority])}>
      {priority}
    </Badge>
  );
}

export interface ThreadMessage {
  id: string;
  createdAt: string;
  author: string;
  detail?: string | null; // e.g. the admin's email, shown to admins only
  body: string;
  ownSide: boolean; // drawn on the right
  fromTeam: boolean; // written by the NEXUS team
}

/** A ticket conversation, oldest first. Bodies are plain text typed by people: rendered as text, never HTML. */
export function TicketThread({ messages }: { messages: ThreadMessage[] }) {
  return (
    <ol className="space-y-3" aria-label="Conversation">
      {messages.map((m) => (
        <li key={m.id} className={cn("flex", m.ownSide ? "justify-end" : "justify-start")}>
          <div
            className={cn(
              "max-w-[85%] rounded-2xl border px-4 py-3",
              m.fromTeam ? "border-primary/25 bg-primary/5" : "border-border bg-card",
            )}
          >
            <p className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              <span dir="auto" className="font-semibold text-foreground">
                {m.author}
              </span>
              {m.detail && <span>{m.detail}</span>}
              <time dateTime={m.createdAt}>{formatWhen(m.createdAt)}</time>
            </p>
            <p dir="auto" className="whitespace-pre-wrap break-words text-sm text-foreground">
              {m.body}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
