// Commune's paid plans on the web. The phone app sells the same plans through
// the App Store; on the web they are sold through RevenueCat's own payment
// page (Web Billing, which charges through Stripe). Either way RevenueCat
// tells the email worker, which records the host's plan in the database
// (0049). The app only reads that record and links to the payment page.
import { formatDay } from "@commune/core";

export type PlanId = "standard" | "pro" | "collective";
export type PlanStatus = "none" | "trial" | "active" | "ending" | "billing_issue" | "lapsed";

/**
 * Why a commune is paused (0054): its host never had a plan, had one that
 * ended, or has more communes than it covers; or the landlord who pays for it
 * hasn't paid for two weeks (0057).
 */
export type Paused = "not_started" | "ended" | "over" | "sponsor";

export type PlanInfo = { id: PlanId; name: string; gbp: string; communes: number; people: number; line: string };

// Locked prices (Standard £4.99, Pro £9.99, Collective £29.99), one free week.
// `people` is one total for the plan, shared by the communes it covers (0052).
export const PLAN_LIST: PlanInfo[] = [
  { id: "standard", name: "Standard", gbp: "4.99", communes: 1, people: 8, line: "1 commune · 8 people" },
  { id: "pro", name: "Pro", gbp: "9.99", communes: 3, people: 30, line: "3 communes · 30 people shared" },
  { id: "collective", name: "Collective", gbp: "29.99", communes: 5, people: 100, line: "5 communes · 100 people shared" },
];
export const TRIAL_DAYS = 7;

export const isPlanId = (v: unknown): v is PlanId => v === "standard" || v === "pro" || v === "collective";
export const planById = (id: PlanId): PlanInfo => PLAN_LIST.find((p) => p.id === id)!;

/** The caller's own plan (public.my_plan). */
export type HostRecord = { plan: PlanId | null; status: PlanStatus; endsOn: string | null; store: string | null; trialUsed: boolean };
/** Whose plan covers a commune (public.commune_plan). */
export type CommunePlan = {
  hostName: string; youAreHost: boolean; plan: PlanId | null; status: PlanStatus; endsOn: string | null;
  covered: boolean;
  /** Null when it isn't, while pausing is switched off, and before 0054. */
  paused: Paused | null;
  /** The landlord or letting agent who pays for it instead of a host (0057), and until when. */
  paidBy: { name: string; endsOn: string | null } | null;
  /** Members of this commune. */
  people: number;
  /** Places taken across every commune the plan covers. Only the host is told; null to anyone else, and before 0052. */
  peopleUsed: number | null;
  /** The plan's total places. */
  peopleLimit: number | null;
};

const STATUSES: PlanStatus[] = ["none", "trial", "active", "ending", "billing_issue", "lapsed"];
const asStatus = (v: unknown): PlanStatus => (STATUSES.includes(v as PlanStatus) ? (v as PlanStatus) : "none");
const asPaused = (v: unknown): Paused | null => (v === "not_started" || v === "ended" || v === "over" || v === "sponsor" ? v : null);
const asDay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const record = (raw: unknown) => (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

export function parseHostRecord(raw: unknown): HostRecord {
  const v = record(raw);
  return {
    plan: isPlanId(v.plan) ? v.plan : null, status: asStatus(v.status), endsOn: asDay(v.endsAt),
    store: typeof v.store === "string" && v.store ? v.store : null, trialUsed: v.trialUsed === true,
  };
}

export function parseCommunePlan(raw: unknown): CommunePlan {
  const v = record(raw);
  const payer = record(v.paidBy);
  return {
    hostName: typeof v.hostName === "string" && v.hostName.trim() ? v.hostName.trim() : "The host",
    youAreHost: v.youAreHost === true, plan: isPlanId(v.plan) ? v.plan : null, status: asStatus(v.status), endsOn: asDay(v.endsAt),
    covered: v.covered === true, paused: asPaused(v.paused),
    paidBy: typeof payer.name === "string" && payer.name ? { name: payer.name, endsOn: asDay(payer.endsOn) } : null,
    people: typeof v.people === "number" ? v.people : 0,
    peopleUsed: typeof v.peopleUsed === "number" ? v.peopleUsed : null,
    peopleLimit: typeof v.peopleLimit === "number" ? v.peopleLimit : null,
  };
}

/** What a paused commune says (0054), to its host and to everyone else, or null when it isn't paused. */
export function pausedNotice(commune: CommunePlan | null): { title: string; line: string } | null {
  if (!commune?.paused) return null;
  // Theirs to fix, so nobody here is asked for a plan.
  if (commune.paused === "sponsor") {
    return { title: "This commune is paused", line: `It starts again as soon as ${commune.paidBy?.name ?? "your landlord"} pays for it. Everything here is kept, and you can still pay each other back.` };
  }
  if (!commune.youAreHost) {
    return commune.paused === "not_started"
      ? { title: "This commune hasn’t started yet", line: `${commune.hostName} needs to pick a plan before anyone can add to it.` }
      : { title: "This commune is paused", line: `Everything here is kept, and you can still pay each other back. ${commune.hostName} can start it again by picking a plan.` };
  }
  if (commune.paused === "not_started") return { title: "Pick a plan to get started", line: "You can invite people now. Bills, chores and notes start with your plan." };
  if (commune.paused === "ended") return { title: "Your plan has ended", line: "Everything here is kept, and you can still pay each other back. Pick a plan to carry on." };
  const covers = commune.plan ? planById(commune.plan).communes : 1;
  return { title: "This commune is paused", line: `Your plan covers ${covers} ${covers === 1 ? "commune" : "communes"}, and this is one more. A bigger plan brings it back.` };
}

/** How full the plan is, for its host; otherwise how many live in the open commune. */
export function peopleLine(commune: CommunePlan | null, members: number): string {
  if (commune?.covered && commune.peopleUsed !== null && commune.peopleLimit !== null) {
    return `${commune.peopleUsed} of ${commune.peopleLimit} people`;
  }
  return `${members} ${members === 1 ? "member" : "members"}`;
}

/** Where a plan is managed, in words, for "change or cancel it ...". */
export function manageWhere(store: string | null): string {
  if (store === "APP_STORE" || store === "MAC_APP_STORE") return "in the App Store on your phone";
  if (store === "PLAY_STORE") return "in Google Play on your phone";
  if (store === "RC_BILLING" || store === "STRIPE") return "from your Commune receipt email";
  return "where you bought it";
}

/** Day of the free week (1 to 7), from the day it ends. */
export function trialDayOf(endsOn: string, today: string): number {
  const left = Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return Math.min(TRIAL_DAYS, Math.max(1, TRIAL_DAYS - left + 1));
}

export type PlanCard = { kicker: string; title: string; lede: string; note: string | null; canBuy: boolean; freeWeek: boolean };

/** What the Settings plan card says, for one host record and the open commune. */
export function planCard(host: HostRecord, commune: CommunePlan | null, today: string): PlanCard {
  if (commune?.paidBy) {
    const until = commune.paidBy.endsOn ? ` until ${formatDay(commune.paidBy.endsOn, today)}` : "";
    return {
      kicker: "Covered", title: `${commune.paidBy.name} pays`,
      lede: `${commune.paidBy.name} pays for this commune${until}. Nothing to pay from you.`, note: null, canBuy: false, freeWeek: false,
    };
  }
  if (commune && !commune.youAreHost && commune.covered && commune.plan) {
    return {
      kicker: "Covered", title: `${commune.hostName}'s ${planById(commune.plan).name} plan`,
      lede: `${commune.hostName} pays for this commune. Nothing to pay from you.`, note: null, canBuy: false, freeWeek: false,
    };
  }
  const plan = host.plan ? planById(host.plan) : null;
  const ends = host.endsOn ? formatDay(host.endsOn, today) : null;
  if (plan && host.status === "trial") {
    const day = host.endsOn ? trialDayOf(host.endsOn, today) : 1;
    return {
      kicker: "Free week", title: `${plan.name} · day ${day} of ${TRIAL_DAYS}`,
      lede: ends ? `Then £${plan.gbp} a month from ${ends}.` : `Then £${plan.gbp} a month.`,
      note: `Cancel before then ${manageWhere(host.store)} and you pay nothing.`, canBuy: false, freeWeek: false,
    };
  }
  if (plan && host.status === "active") {
    return {
      kicker: "Your plan", title: plan.name, lede: `£${plan.gbp} a month${ends ? `, renews ${ends}` : ""}.`,
      note: `Change or cancel ${manageWhere(host.store)}.`, canBuy: false, freeWeek: false,
    };
  }
  if (plan && host.status === "ending") {
    return {
      kicker: "Your plan", title: plan.name, lede: ends ? `Ends ${ends}. It won't renew.` : "It won't renew.",
      note: `Changed your mind? Turn renewal back on ${manageWhere(host.store)}.`, canBuy: false, freeWeek: false,
    };
  }
  if (plan && host.status === "billing_issue") {
    return {
      kicker: "Your plan", title: `${plan.name} · payment failed`, lede: "The last payment didn't go through.",
      note: `Update your card ${manageWhere(host.store)} to keep your plan.`, canBuy: false, freeWeek: false,
    };
  }
  if (commune && !commune.youAreHost && !commune.covered) {
    return {
      kicker: "Plan", title: `${commune.hostName}'s plan has ended`,
      lede: "Ask them to pick a plan, or start your own commune with one.", note: null, canBuy: false, freeWeek: false,
    };
  }
  if (host.status === "lapsed" || host.trialUsed) {
    return {
      kicker: "Plans", title: host.status === "lapsed" ? "Plan ended" : "Pick a plan",
      lede: host.status === "lapsed" ? "Pick a plan to carry on." : "Your free week has been used. Each host gets one.",
      note: null, canBuy: true, freeWeek: false,
    };
  }
  return {
    kicker: "Plans", title: "One week free",
    lede: "Nothing to pay this week. Cancel any time before it renews.", note: null, canBuy: true, freeWeek: true,
  };
}

/**
 * RevenueCat's payment page for this person and plan, or null where the web
 * app has no link set up yet. Each link is one offering: the first with the
 * free week, the second ("returning") without it. Packages in both offerings
 * are $rc_custom_standard_monthly, $rc_custom_pro_monthly and
 * $rc_custom_collective_monthly (as RevenueCat set them up), so package_id picks the plan.
 */
export function webPurchaseUrl(
  links: { withFreeWeek?: string; returning?: string },
  userId: string, email: string | null, plan: PlanId, freeWeek: boolean,
): string | null {
  const base = (freeWeek ? links.withFreeWeek : links.returning)?.trim();
  if (!base || !/^https:\/\/pay\.rev\.cat\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)?\/?$/.test(base) || !userId) return null;
  const url = new URL(`${base.replace(/\/$/, "")}/${encodeURIComponent(userId)}`);
  url.searchParams.set("package_id", `$rc_custom_${plan}_monthly`);
  if (email) url.searchParams.set("email", email);
  return url.toString();
}
