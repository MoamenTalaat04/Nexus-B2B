// The subscription plans, shared by the public pricing section and the in-app billing page, so the price a
// visitor sees on the landing page is the price they are charged inside the app.

export type PlanId = "starter" | "growth" | "enterprise";

export interface PlanQuota {
  label: string;
  value: string;
}

export interface Plan {
  id: PlanId;
  name: string;
  /** Monthly price in USD; 0 when `custom` is true. */
  baseMonthlyUsd: number;
  description: string;
  quotas: readonly PlanQuota[];
  features: readonly string[];
  recommended: boolean;
  /** Priced per customer: show "Custom Pricing" and a contact button instead of a price. */
  custom: boolean;
}

export const PLANS: readonly Plan[] = [
  {
    id: "starter",
    name: "Starter",
    baseMonthlyUsd: 29,
    description: "For automating leads, discovery, and first-touch outreach.",
    quotas: [
      { label: "Messages", value: "3,000" },
      { label: "AI Agents", value: "3" },
      { label: "Team Members", value: "3" },
    ],
    features: [
      "AI-powered prospect discovery",
      "Lead scoring & qualification",
      "Assisted & template outreach",
      "Built-in CRM pipeline",
    ],
    recommended: false,
    custom: false,
  },
  {
    id: "growth",
    name: "Growth",
    baseMonthlyUsd: 99,
    description: "For businesses scaling high-volume B2B pipelines and replies.",
    quotas: [
      { label: "Messages", value: "15,000" },
      { label: "AI Agents", value: "15" },
      { label: "Team Members", value: "10" },
    ],
    features: [
      "Everything in Starter",
      "Autonomous AI Reply Agent",
      "Hot-lead alerts in the dashboard",
      "Cost & conversion analytics",
    ],
    recommended: true,
    custom: false,
  },
  {
    id: "enterprise",
    name: "Enterprise",
    baseMonthlyUsd: 0,
    description: "For established sales orgs with custom volumes & integrations.",
    quotas: [
      { label: "Messages", value: "Unlimited" },
      { label: "AI Agents", value: "Unlimited" },
      { label: "Team Members", value: "Unlimited" },
    ],
    features: [
      "Everything in Growth",
      "Dedicated onboarding & SLA",
      "Custom CRM & webhook sync",
      "Multi-region workspaces",
    ],
    recommended: false,
    custom: true,
  },
];
