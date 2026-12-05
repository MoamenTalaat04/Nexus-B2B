// Shapes of /api/v1/admin/overview and /api/v1/admin/customers (backend/app/api/admin_customers.py,
// CONTRACTS section 11).

export interface DayPoint {
  day: string;
  signups: number;
  messages_sent: number;
  messages_received: number;
}

export interface WorkspaceBrief {
  id: string;
  name: string;
  owner_email: string | null;
  created_at: string;
}

export interface AttentionItem {
  id: string;
  name: string;
  reasons: string[];
}

export interface AdminOverview {
  workspaces_total: number;
  workspaces_new_7d: number;
  workspaces_active_7d: number;
  workspaces_suspended: number;
  agents_enabled: number;
  whatsapp_connected: number;
  users_total: number;
  users_banned: number;
  leads_total: number;
  leads_new_7d: number;
  messages_sent_7d: number;
  messages_received_7d: number;
  runs_7d: number;
  runs_failed_7d: number;
  llm_cost_usd_30d: string;
  open_flags: number;
  open_high_flags: number;
  daily: DayPoint[];
  recent_signups: WorkspaceBrief[];
  attention: AttentionItem[];
}

export interface CustomerOwner {
  id: string;
  email: string;
  full_name: string;
  banned_at: string | null;
}

export interface CustomerRow {
  id: string;
  name: string;
  company_name: string;
  created_at: string;
  suspended_at: string | null;
  owner: CustomerOwner | null;
  users_count: number;
  onboarding_completed: boolean;
  agent_enabled: boolean;
  whatsapp_status: string;
  leads_count: number;
  messages_7d: number;
  last_activity_at: string | null;
  open_flags: number;
}

export interface CustomerUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  created_at: string;
  banned_at: string | null;
  banned_reason: string | null;
}

export interface CustomerDetail {
  id: string;
  name: string;
  created_at: string;
  suspended_at: string | null;
  suspended_reason: string | null;
  settings: {
    company_name: string;
    website: string | null;
    language: string;
    autonomy_mode: string;
    agent_enabled: boolean;
    demo_mode: boolean;
    onboarding_completed: boolean;
    daily_send_cap: number;
  } | null;
  users: CustomerUser[];
  usage: {
    leads_total: number;
    leads_by_status: Record<string, number>;
    messages_sent_total: number;
    messages_received_total: number;
    messages_sent_7d: number;
    messages_received_7d: number;
    messages_failed_7d: number;
    runs_7d: number;
    runs_failed_7d: number;
    llm_cost_usd_30d: string;
    last_activity_at: string | null;
  };
  channels: { channel: string; status: string; last_checked_at: string | null; last_error: string | null }[];
  flags: {
    id: string;
    created_at: string;
    severity: "low" | "medium" | "high";
    status: string;
    source: string;
    categories: string[];
    excerpt: string;
  }[];
  history: {
    id: string;
    created_at: string;
    action: string;
    message: string;
    actor_email: string | null;
    target_email: string | null;
  }[];
}

export const WHATSAPP_LABELS: Record<string, string> = {
  connected: "Connected",
  disconnected: "Disconnected",
  error: "Error",
  not_set_up: "Not set up",
};

export function formatCount(n: number): string {
  return n.toLocaleString();
}

export function formatAgo(iso: string | null): string {
  if (!iso) return "Never";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(iso).toLocaleDateString();
}
