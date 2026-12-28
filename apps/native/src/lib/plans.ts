/**
 * Commune's paid plans and how a store's answer becomes one plan state.
 *
 * Prices are the UK list prices (Edem, locked 31 Oct 2026). On a phone the
 * App Store or Google Play price wins, since it is in the buyer's own
 * currency and is what they are charged. Every plan has every feature; the
 * plans differ only in how many communes and people they cover. There is no
 * free plan: each plan starts with a free week, once per host.
 *
 * Store set-up these names must match (RevenueCat and App Store Connect):
 *   entitlements  standard, pro, collective
 *   products      commune_standard_monthly, commune_pro_monthly,
 *                 commune_collective_monthly (one subscription group,
 *                 Collective highest, a one-week free introductory offer)
 *   offerings     "default" (those three), and optionally "returning":
 *                 the same plans with no free week, for a host whose week is
 *                 used up (see `offeringFor`).
 */

export type PlanId = "standard" | "pro" | "collective";

export type PlanInfo = {
  id: PlanId;
  name: string;
  /** UK list price, pounds and pence. */
  gbp: string;
  communes: number;
  /** One total, shared by the communes the plan covers. */
  people: number;
  lead: string;
  line: string;
  product: string;
};

export const PLAN_LIST: PlanInfo[] = [
  { id: "standard", name: "Standard", gbp: "4.99", communes: 1, people: 8, lead: "Up to 8 people · 1 commune.", line: "For a flatshare or a family.", product: "commune_standard_monthly" },
  { id: "pro", name: "Pro", gbp: "9.99", communes: 3, people: 30, lead: "3 communes · 30 people shared.", line: "For a home, a trip and a team.", product: "commune_pro_monthly" },
  { id: "collective", name: "Collective", gbp: "29.99", communes: 5, people: 100, lead: "5 communes · 100 people shared.", line: "For every group you look after.", product: "commune_collective_monthly" },
];

export const TRIAL_DAYS = 7;

export const planById = (id: PlanId) => PLAN_LIST.find((p) => p.id === id)!;
export const isPlanId = (v: unknown): v is PlanId => v === "standard" || v === "pro" || v === "collective";
/** Highest first, so the best active entitlement wins. */
const RANK: PlanId[] = ["collective", "pro", "standard"];

export type PlanStatus =
  /** Never had a plan. */
  | "none"
  /** In the free week; charged when it ends unless cancelled. */
  | "trial"
  /** Paid and renewing. */
  | "active"
  /** Still covered until `endsOn`, but set not to renew (free week included). */
  | "ending"
  /** The store could not take payment; still covered while the store retries. */
  | "billing_issue"
  /** Had a plan, now over. The communes stay readable; nothing is deleted. */
  | "lapsed";

export type PlanState = {
  status: PlanStatus;
  plan: PlanId | null;
  /** Last covered day (yyyy-mm-dd): the trial's end, the renewal or the end. */
  endsOn: string | null;
  /** Whether that day is the free week's end. */
  inTrial: boolean;
  store: "app_store" | "play_store" | "web" | "demo" | "other" | null;
};

export const NO_PLAN: PlanState = { status: "none", plan: null, endsOn: null, inTrial: false, store: null };

/** The parts of a store entitlement this needs; RevenueCat's shape. */
export type EntitlementLike = {
  identifier: string;
  isActive: boolean;
  willRenew: boolean;
  periodType: string;
  expirationDate: string | null;
  store?: string;
  billingIssueDetectedAt?: string | null;
};

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : null);

function storeOf(store: string | undefined): PlanState["store"] {
  if (store === "APP_STORE" || store === "MAC_APP_STORE") return "app_store";
  if (store === "PLAY_STORE") return "play_store";
  if (store === "RC_BILLING" || store === "STRIPE" || store === "PADDLE") return "web";
  if (store === "TEST_STORE") return "demo";
  return store ? "other" : null;
}

/** One plan state from all of a customer's entitlements, active or not. */
export function planFromEntitlements(all: Record<string, EntitlementLike>): PlanState {
  const ours = Object.values(all).filter((e) => isPlanId(e.identifier));
  const active = RANK.map((id) => ours.find((e) => e.identifier === id && e.isActive)).find(Boolean);
  if (active) {
    const inTrial = active.periodType === "TRIAL";
    const status: PlanStatus = active.billingIssueDetectedAt ? "billing_issue" : !active.willRenew ? "ending" : inTrial ? "trial" : "active";
    return { status, plan: active.identifier as PlanId, endsOn: day(active.expirationDate), inTrial, store: storeOf(active.store) };
  }
  if (!ours.length) return NO_PLAN;
  const last = [...ours].sort((a, b) => (b.expirationDate ?? "").localeCompare(a.expirationDate ?? ""))[0];
  return { status: "lapsed", plan: last.identifier as PlanId, endsOn: day(last.expirationDate), inTrial: false, store: storeOf(last.store) };
}

/** Whether the plan still covers its communes today. */
export const covers = (s: PlanState) => s.status === "trial" || s.status === "active" || s.status === "ending" || s.status === "billing_issue";

/** Day N of the free week (1 to 7) from its last day, or null outside it. */
export function trialDayOf(s: PlanState, today: string): number | null {
  if (!s.inTrial || !s.endsOn || !covers(s)) return null;
  const left = Math.round((Date.parse(`${s.endsOn}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  const n = TRIAL_DAYS - left + 1;
  return n >= 1 && n <= TRIAL_DAYS ? n : null;
}

/**
 * Which store offering to show. The App Store and Google Play give one free
 * week per store account; Commune also gives one per host, so a host whose
 * week is used (on any account or phone, per Commune's records) is shown the
 * "returning" plans with no free week, when the store has them.
 */
export function offeringFor(trialUsed: boolean, available: string[]): string | null {
  if (trialUsed && available.includes("returning")) return "returning";
  return available.includes("default") ? "default" : available[0] ?? null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "11 January" from yyyy-mm-dd. */
export const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** Words for a plan state, for Settings and the plan page. */
export function planSummary(s: PlanState, longDate: (iso: string) => string): string {
  const name = s.plan ? planById(s.plan).name : "";
  switch (s.status) {
    case "none": return "No plan yet";
    case "trial": return `${name} · free until ${longDate(s.endsOn!)}`;
    case "active": return `${name} · renews ${longDate(s.endsOn!)}`;
    case "ending": return `${name} · ends ${longDate(s.endsOn!)}`;
    case "billing_issue": return `${name} · payment didn’t go through`;
    case "lapsed": return `${name} ended ${longDate(s.endsOn!)}`;
  }
}

/** Whether this many communes, and people across all of them, fit the plan. */
export function fits(plan: PlanId | null, what: { communes?: number; people?: number }): boolean {
  if (!plan) return false;
  const p = planById(plan);
  return (what.communes ?? 0) <= p.communes && (what.people ?? 0) <= p.people;
}

/**
 * Why a commune is paused (0054): its host never had a plan, had one that ended, or has more communes than it covers;
 * or the landlord who pays for it hasn't paid for two weeks (0057).
 */
export type Paused = "not_started" | "ended" | "over" | "sponsor";

/** The caller's plan as Commune's own records have it (public.my_plan, 0049). */
export type HostRecord = { plan: PlanId | null; status: PlanStatus; endsOn: string | null; trialUsed: boolean };
/**
 * Whose plan covers a commune (public.commune_plan, 0052). `people` lives in
 * this commune; `peopleUsed` is the plan's total across the host's communes,
 * which only the host is given; `peopleLimit` is the most that total can be.
 * `paused` is null when it isn't, while pausing is switched off, and before 0054.
 */
export type CommunePlan = {
  hostName: string; youAreHost: boolean; plan: PlanId | null; status: PlanStatus; endsOn: string | null;
  covered: boolean; paused: Paused | null; people: number; peopleUsed: number | null; peopleLimit: number | null;
  /** The landlord who pays for it instead of the host (0057), and the day that ends once they have said so. */
  paidBy: { name: string; endsOn: string | null } | null;
};

const STATUSES: PlanStatus[] = ["none", "trial", "active", "ending", "billing_issue", "lapsed"];
const asStatus = (v: unknown): PlanStatus => (STATUSES.includes(v as PlanStatus) ? (v as PlanStatus) : "none");
const asPaused = (v: unknown): Paused | null => (v === "not_started" || v === "ended" || v === "over" || v === "sponsor" ? v : null);
const asDay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export function parseHostRecord(raw: unknown): HostRecord {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { plan: isPlanId(v.plan) ? v.plan : null, status: asStatus(v.status), endsOn: asDay(v.endsAt), trialUsed: v.trialUsed === true };
}

export function parseCommunePlan(raw: unknown): CommunePlan {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const payer = (v.paidBy && typeof v.paidBy === "object" ? v.paidBy : {}) as Record<string, unknown>;
  return {
    hostName: typeof v.hostName === "string" && v.hostName.trim() ? v.hostName : "The host",
    youAreHost: v.youAreHost === true, plan: isPlanId(v.plan) ? v.plan : null, status: asStatus(v.status), endsOn: asDay(v.endsAt),
    covered: v.covered === true, paused: asPaused(v.paused), people: typeof v.people === "number" ? v.people : 0,
    peopleUsed: typeof v.peopleUsed === "number" ? v.peopleUsed : null,
    peopleLimit: typeof v.peopleLimit === "number" ? v.peopleLimit : null,
    paidBy: typeof payer.name === "string" && payer.name ? { name: payer.name, endsOn: asDay(payer.endsOn) } : null,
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
