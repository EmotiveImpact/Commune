// EmotiveImpact/enough @ d588bca0de0d38ca2eb386e08b7063999d6d834e, mobile/src/lib/match.ts (MIT, see LICENSE).
// The Enough. matching rules, ported from the clickable prototype (index.html).
// Pure functions only: no React, no storage, no clock. Pass `nowMs` in.
// Neighbours are matched to provider places with capacitated bipartite
// matching (augmenting paths), first-saved first.

export const YOU = 'you';

export type Window = { id: string; label?: string; startsAt: string; endsAt: string };
export type Slot = { id: string; offerId: string; windowId: string; capacity: number };
export type Pledge = {
  participantId: string;
  name?: string;
  sample?: boolean;
  maxPriceMinor: number;
  windowIds: string[];
  firstSavedAt: string;
  updatedAt: string;
  status: 'active' | 'withdrawn';
};
export type Reservation = {
  id: string;
  participantId: string;
  offerId: string;
  offerVersion: number;
  slotId: string;
  status: 'active' | 'released';
};
export type Offer = {
  id: string;
  version: number;
  priceMinor: number;
  currency: 'GBP';
  minParticipants: number;
  closesAt: string;
  status: 'open' | 'closed';
};
export type Proposal = {
  slug: string;
  title: string;
  kind: 'appointment' | 'group';
  area: string;
  item: string;
  unitLabel: string;
  providerName: string;
  providerNoun: string;
  where: string;
  groupNoun: string;
  personNoun: string;
};
export type Agg = {
  proposal: Proposal;
  windows: Window[];
  offer: Offer | null;
  slots: Slot[];
  pledges: Pledge[];
  reservations: Reservation[];
};
export type Terms = { maxPriceMinor: number; windowIds: string[] };
export type Lifecycle = 'NO_OFFER' | 'CLOSED' | 'OPEN';

export type Match = {
  lifecycle: Lifecycle;
  interested: number;
  matched: number;
  confirmed: number;
  minimum: number;
  ready: boolean;
  alloc: Map<string, string>;
  pinned: Set<string>;
  slots: Slot[];
  held: Record<string, string[]>;
  room: Record<string, number>;
  offer: Offer | null;
};

export type Reason =
  | { code: 'NO_OFFER' }
  | { code: 'OFFER_CLOSED'; confirmed: boolean }
  | { code: 'CONFIRMED'; slotId: string }
  | { code: 'PRICE_TOO_HIGH'; need: number; max: number }
  | { code: 'TIME_NOT_OFFERED' }
  | { code: 'COMPATIBLE_SLOT_FULL'; windowIds: string[] }
  | { code: 'READY'; slotId: string }
  | { code: 'NEEDS_MORE_MATCHES'; slotId: string; short: number };

const startOf = (agg: Agg): Record<string, number> => {
  const st: Record<string, number> = {};
  agg.windows.forEach((w) => (st[w.id] = Date.parse(w.startsAt)));
  return st;
};

export function match(agg: Agg, nowMs: number): Match {
  const o = agg.offer;
  const st = startOf(agg);
  const minimum = o ? o.minParticipants : 0;
  const pledges = agg.pledges.filter((p) => p.status === 'active');
  const lifecycle: Lifecycle = !o
    ? 'NO_OFFER'
    : o.status !== 'open' || nowMs >= Date.parse(o.closesAt)
      ? 'CLOSED'
      : 'OPEN';
  const slots = (o ? agg.slots.filter((s) => s.offerId === o.id) : [])
    .slice()
    .sort((a, b) => st[a.windowId] - st[b.windowId] || a.id.localeCompare(b.id));
  const reservations = agg.reservations.filter(
    (r) => r.status === 'active' && !!o && r.offerId === o.id && r.offerVersion === o.version,
  );
  const room: Record<string, number> = {};
  slots.forEach((s) => (room[s.id] = s.capacity));
  const alloc = new Map<string, string>();
  const pinned = new Set<string>();
  reservations.forEach((r) => {
    pinned.add(r.participantId);
    alloc.set(r.participantId, r.slotId);
    room[r.slotId] = (room[r.slotId] || 0) - 1;
  });
  const queue = pledges
    .filter((p) => !pinned.has(p.participantId))
    .sort(
      (a, b) =>
        Date.parse(a.firstSavedAt) - Date.parse(b.firstSavedAt) ||
        a.participantId.localeCompare(b.participantId),
    );
  const edges = new Map<string, Slot[]>();
  queue.forEach((p) =>
    edges.set(
      p.participantId,
      o && p.maxPriceMinor >= o.priceMinor
        ? slots.filter((s) => p.windowIds.includes(s.windowId) && room[s.id] > 0)
        : [],
    ),
  );
  const held: Record<string, string[]> = {};
  slots.forEach((s) => (held[s.id] = []));

  const augment = (pid: string, seen: Set<string>): boolean => {
    for (const s of edges.get(pid) ?? []) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      if (held[s.id].length < room[s.id]) {
        held[s.id].push(pid);
        alloc.set(pid, s.id);
        return true;
      }
      for (let i = 0; i < held[s.id].length; i++) {
        const q = held[s.id][i];
        if (augment(q, seen)) {
          held[s.id][i] = pid;
          alloc.set(pid, s.id);
          return true;
        }
      }
    }
    return false;
  };
  if (lifecycle === 'OPEN') queue.forEach((p) => augment(p.participantId, new Set()));

  const matched = lifecycle === 'OPEN' ? alloc.size : pinned.size;
  return {
    lifecycle,
    interested: pledges.length,
    matched,
    confirmed: pinned.size,
    minimum,
    ready: lifecycle === 'OPEN' && matched >= minimum,
    alloc,
    pinned,
    slots,
    held,
    room,
    offer: o,
  };
}

export function reasonFor(m: Match, p: Pledge): Reason {
  if (m.lifecycle === 'NO_OFFER' || !m.offer) return { code: 'NO_OFFER' };
  if (m.lifecycle === 'CLOSED') return { code: 'OFFER_CLOSED', confirmed: m.pinned.has(p.participantId) };
  if (m.pinned.has(p.participantId)) return { code: 'CONFIRMED', slotId: m.alloc.get(p.participantId) ?? '' };
  if (p.maxPriceMinor < m.offer.priceMinor)
    return { code: 'PRICE_TOO_HIGH', need: m.offer.priceMinor, max: p.maxPriceMinor };
  const offered = new Set(m.slots.map((s) => s.windowId));
  if (!p.windowIds.some((w) => offered.has(w))) return { code: 'TIME_NOT_OFFERED' };
  const slotId = m.alloc.get(p.participantId);
  if (!slotId) return { code: 'COMPATIBLE_SLOT_FULL', windowIds: p.windowIds.filter((w) => offered.has(w)) };
  if (m.ready) return { code: 'READY', slotId };
  return { code: 'NEEDS_MORE_MATCHES', slotId, short: m.minimum - m.matched };
}

export const myPledge = (a: Agg): Pledge | undefined =>
  a.pledges.find((p) => p.participantId === YOU && p.status === 'active');

export const myReservation = (a: Agg): Reservation | undefined =>
  a.reservations.find(
    (r) =>
      r.participantId === YOU &&
      r.status === 'active' &&
      !!a.offer &&
      r.offerId === a.offer.id &&
      r.offerVersion === a.offer.version,
  );

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

/** What would happen if you saved these terms. Does not change `agg`. */
export function previewTerms(agg: Agg, terms: Terms, nowMs: number) {
  const a = clone(agg);
  let p = myPledge(a);
  if (p) {
    p.maxPriceMinor = terms.maxPriceMinor;
    p.windowIds = terms.windowIds.slice();
  } else {
    a.pledges = a.pledges.filter((x) => x.participantId !== YOU);
    p = {
      participantId: YOU,
      maxPriceMinor: terms.maxPriceMinor,
      windowIds: terms.windowIds.slice(),
      firstSavedAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      status: 'active',
    };
    a.pledges.push(p);
  }
  const projected = match(a, nowMs);
  return { projected, reason: reasonFor(projected, p), slotId: projected.alloc.get(YOU) ?? null };
}

export function validTerms(agg: Agg, t: Terms): string | null {
  const ids = new Set(agg.windows.map((w) => w.id));
  if (!t.windowIds.length || !t.windowIds.every((w) => ids.has(w))) return 'Pick at least one time.';
  if (!Number.isInteger(t.maxPriceMinor) || t.maxPriceMinor < 0) return 'Enter a budget of £0 or more.';
  return null;
}

/** Save (or replace) your terms. Returns a new aggregate. */
export function saveTerms(agg: Agg, terms: Terms, nowMs: number): Agg {
  const a = clone(agg);
  const iso = new Date(nowMs).toISOString();
  const p = myPledge(a);
  if (p) {
    p.maxPriceMinor = terms.maxPriceMinor;
    p.windowIds = terms.windowIds.slice();
    p.updatedAt = iso;
  } else {
    a.pledges = a.pledges.filter((x) => x.participantId !== YOU);
    a.pledges.push({ participantId: YOU, ...terms, windowIds: terms.windowIds.slice(), firstSavedAt: iso, updatedAt: iso, status: 'active' });
  }
  return a;
}

export function withdrawTerms(agg: Agg, nowMs: number): Agg {
  const a = clone(agg);
  const p = myPledge(a);
  if (p) {
    p.status = 'withdrawn';
    p.updatedAt = new Date(nowMs).toISOString();
  }
  return a;
}

/** Reserve your matched place. Returns null when you have no place to confirm. */
export function confirmPlace(agg: Agg, nowMs: number): Agg | null {
  const m = match(agg, nowMs);
  const slotId = m.alloc.get(YOU);
  if (!m.ready || !slotId || !agg.offer || myReservation(agg)) return null;
  const a = clone(agg);
  a.reservations.push({
    id: `r-${nowMs}`,
    participantId: YOU,
    offerId: agg.offer.id,
    offerVersion: agg.offer.version,
    slotId,
    status: 'active',
  });
  return a;
}

// ---------------------------------------------------------------------------
// Open plans: one model for every kind of plan (docs/system.md).
//
// A plan is a sentence built from the same parts: what (free text), who's
// needed (slot groups), how many (min and max per group), terms (time, price,
// distance), a deadline and what's given (an exchange per slot group).
//
//   join: many of the same. One slot group ("People") with a min and a max.
//   crew: different jobs. One slot group per job, each with its own need.
//
// The first word only picks the shape: I want -> join, I need -> crew,
// I've got -> an offer (join shape, max = how many you can take).
// Join plans that have a provider offer keep the seating matcher above;
// `fromAgg` shows them through this same model.

export type Mode = 'join' | 'crew';
export type Verb = 'want' | 'need' | 'got';
/** An optional kind for a slot group. It picks an icon and helps matching. The label is free text. */
export type Role = 'Joiner' | 'Holder' | 'Mover' | 'Maker' | 'Connector' | 'Backer' | 'Helper';
export const CREW_ROLES: Role[] = ['Holder', 'Mover', 'Maker', 'Connector', 'Backer'];

/** The forward path every plan walks once it fills. */
export type Stage = 'open' | 'happening' | 'confirmed' | 'handover' | 'done';
export const STAGES: Stage[] = ['open', 'happening', 'confirmed', 'handover', 'done'];
/** Where a plan can stop instead. */
export type End = 'failed' | 'cancelled';
/** What a screen shows. `filling` = someone is in, under the minimum. `short` = the deadline passed under the minimum and the starter can still go anyway. */
export type Life = 'open' | 'filling' | 'happening' | 'confirmed' | 'handover' | 'done' | 'short' | 'failed' | 'cancelled';

/**
 * What moves, per slot group.
 * pay_in: each person pays (`amountMinor`). `upto` means it is a top price, not a charge.
 * pay_out: the starter pays each person. split: `totalMinor` shared by everyone in.
 * swap: goods or help both ways. free: nothing moves. mix: money or a swap.
 * shortcut: no credits type, because credits are off (rules.ts); add it when they go on.
 */
export type Exchange = {
  type: 'pay_in' | 'pay_out' | 'split' | 'swap' | 'free' | 'mix';
  amountMinor: number;
  upto?: boolean;
  totalMinor?: number;
  swapText?: string;
};

/** Per-plan rules. The defaults come from src/lib/rules.ts. */
export type PlanRules = {
  /** Under the minimum at the deadline: the starter may go anyway. Else it fails and nobody pays. */
  goAnyway: boolean;
  /** Hours the starter has to go anyway before it fails. */
  goAnywayHours: number;
  /** 0 = off. Taken from the hold if someone confirms and does not come. */
  noShowFeeMinor: number;
  /** Weekly plans pay per session. */
  perSession: boolean;
};
const DEFAULT_RULES: PlanRules = { goAnyway: true, goAnywayHours: 24, noShowFeeMinor: 0, perSession: true };

export type Span = { from: string; to: string };
/** Old single price for the whole plan. Kept for plans without an exchange per slot. */
export type Pay = { priceMinor: number; swap: boolean };
export type PlanSlot = {
  id: string;
  role: Role;
  /** Free text: "People", "Someone with a ladder". Falls back to the role. */
  label?: string;
  /** The minimum: the plan needs this many. */
  need: number;
  /** No room after this. Defaults to `need`. */
  max?: number;
  /** false: the plan can go ahead without it. */
  required?: boolean;
  exchange?: Exchange;
  filledBy: string[];
  waitlist?: string[];
};
export type PlanEvent = { at: string; kind: string; by?: string; to?: Stage | End };
export type Plan = {
  id: string;
  mode: Mode;
  verb?: Verb;
  title: string;
  /** Free text, as the starter typed it. */
  what?: string;
  ownerId: string;
  starter?: 'person' | 'business';
  area: string;
  place?: string;
  online?: boolean;
  /** Miles from you. Used by the distance term. */
  milesAway?: number;
  gate?: 'anyone' | 'id' | 'invite';
  span: Span;
  weekly?: boolean;
  pay: Pay;
  deadline: string;
  slots: PlanSlot[];
  stage: Stage | End;
  rules?: PlanRules;
  extended?: number;
  events?: PlanEvent[];
};

/**
 * Someone's terms for taking a slot.
 * `priceMinor` is the most they would pay (pay_in, split) or the least they would take (pay_out).
 * `swap`: they would take a swap instead of money. `miles`: how far they will go.
 */
export type Ask = { personId: string; role: Role; span: Span; priceMinor: number; swap: boolean; miles?: number; idChecked?: boolean };

export type PlanReason =
  | { code: 'CLOSED' }
  | { code: 'ROLE_NOT_IN_PLAN' }
  | { code: 'ROLE_FULL' }
  | { code: 'ALREADY_IN'; role: Role }
  | { code: 'TIME_DOES_NOT_FIT' }
  | { code: 'PRICE_TOO_HIGH'; need: number; max: number }
  | { code: 'ASK_TOO_HIGH'; offer: number; ask: number }
  | { code: 'TOO_FAR'; away: number; max: number }
  | { code: 'NEEDS_ID' }
  | { code: 'OK' };

export type PlanStatus = {
  mode: Mode;
  life: Life;
  /** People in (join) or jobs filled (crew). */
  filled: number;
  total: number;
  /** Required groups still under their minimum. */
  missing: { role: Role; label: string; short: number }[];
  /** How many more people it needs to happen. Optional jobs do not count. */
  left: number;
  happening: boolean;
  /** Nobody new can take a slot: failed, cancelled, short, or the deadline passed. */
  closed: boolean;
  /** When `short`: the time the plan fails unless the starter goes anyway. */
  failsAt?: string;
};

const isEnd = (s: Plan['stage']): s is End => s === 'failed' || s === 'cancelled';
const cap = (s: PlanSlot) => Math.max(s.max ?? s.need, s.need);
const isMet = (s: PlanSlot) => s.filledBy.length >= s.need;
const hasRoom = (s: PlanSlot) => s.filledBy.length < cap(s);
const required = (s: PlanSlot) => s.required !== false;
export const labelOf = (s: PlanSlot) => s.label ?? s.role;
export const rulesOf = (p: Plan): PlanRules => ({ ...DEFAULT_RULES, ...p.rules });
const log = (p: Plan, nowMs: number, kind: string, by?: string, to?: Stage | End) => {
  p.events = [...(p.events ?? []), { at: new Date(nowMs).toISOString(), kind, by, ...(to ? { to } : {}) }];
};

/** What a slot group gives. Plans made before exchanges read their old single price. */
export function exchangeOf(plan: Plan, slot: PlanSlot): Exchange {
  if (slot.exchange) return slot.exchange;
  if (plan.mode === 'join') return { type: 'pay_in', amountMinor: plan.pay.priceMinor };
  return { type: plan.pay.swap ? 'mix' : 'pay_out', amountMinor: plan.pay.priceMinor };
}

/** What one person pays in a split, once `count` people are in. */
export const shareAt = (totalMinor: number, count: number) => Math.ceil(totalMinor / Math.max(1, count));

export function planStatus(plan: Plan, nowMs: number): PlanStatus {
  const req = plan.slots.filter(required);
  const missing = req.filter((s) => !isMet(s)).map((s) => ({ role: s.role, label: labelOf(s), short: s.need - s.filledBy.length }));
  const allIn = missing.length === 0 && req.length > 0;
  const filled =
    plan.mode === 'join'
      ? plan.slots.reduce((n, s) => n + Math.min(s.filledBy.length, s.need), 0)
      : plan.slots.filter(isMet).length;
  const total = plan.mode === 'join' ? plan.slots.reduce((n, s) => n + s.need, 0) : plan.slots.length;
  const anyone = plan.slots.some((s) => s.filledBy.some((p) => p !== plan.ownerId));
  const late = nowMs >= Date.parse(plan.deadline);
  const r = rulesOf(plan);
  const failsAt = new Date(Date.parse(plan.deadline) + r.goAnywayHours * 3600e3).toISOString();

  let life: Life;
  if (isEnd(plan.stage)) life = plan.stage;
  else if (plan.stage !== 'open') life = plan.stage;
  else if (allIn) life = 'happening';
  else if (!late) life = anyone ? 'filling' : 'open';
  else if (r.goAnyway && anyone && nowMs < Date.parse(failsAt)) life = 'short';
  else life = 'failed';

  const happening = life === 'happening' || life === 'confirmed' || life === 'handover' || life === 'done';
  const closed = life === 'failed' || life === 'cancelled' || life === 'short';
  const left = missing.reduce((n, m) => n + m.short, 0);
  return { mode: plan.mode, life, filled, total, missing, left, happening, closed, ...(life === 'short' ? { failsAt } : {}) };
}

/** Where a person sits in a plan, if anywhere. */
export const slotOf = (plan: Plan, personId: string) => plan.slots.find((s) => s.filledBy.includes(personId));
export const waitingIn = (plan: Plan, personId: string) => plan.slots.find((s) => s.waitlist?.includes(personId));

/** Would these terms get the slot? Does not change the plan. */
export function checkTake(plan: Plan, ask: Ask, nowMs: number): PlanReason {
  const mine = slotOf(plan, ask.personId);
  if (mine) return { code: 'ALREADY_IN', role: mine.role };
  const st = planStatus(plan, nowMs);
  // late joiners can still come in while it is happening, up to the max
  if (st.closed || !(st.life === 'open' || st.life === 'filling' || st.life === 'happening')) return { code: 'CLOSED' };
  const slots = plan.slots.filter((s) => s.role === ask.role);
  if (!slots.length) return { code: 'ROLE_NOT_IN_PLAN' };
  const slot = slots.find(hasRoom);
  if (!slot) return { code: 'ROLE_FULL' };
  if (plan.gate === 'id' && !ask.idChecked) return { code: 'NEEDS_ID' };
  const covers = Date.parse(ask.span.from) <= Date.parse(plan.span.from) && Date.parse(ask.span.to) >= Date.parse(plan.span.to);
  if (!covers) return { code: 'TIME_DOES_NOT_FIT' };
  if (ask.miles != null && plan.milesAway != null && plan.milesAway > ask.miles) return { code: 'TOO_FAR', away: plan.milesAway, max: ask.miles };
  const ex = exchangeOf(plan, slot);
  switch (ex.type) {
    case 'pay_in':
      if (ask.priceMinor < ex.amountMinor) return { code: 'PRICE_TOO_HIGH', need: ex.amountMinor, max: ask.priceMinor };
      break;
    case 'split': {
      // the price at the count it would reach with you in
      const share = shareAt(ex.totalMinor ?? 0, slot.filledBy.length + 1);
      if (ask.priceMinor < share) return { code: 'PRICE_TOO_HIGH', need: share, max: ask.priceMinor };
      break;
    }
    case 'pay_out':
    case 'mix':
      if (ask.priceMinor > ex.amountMinor && !(ask.swap && ex.type === 'mix')) return { code: 'ASK_TOO_HIGH', offer: ex.amountMinor, ask: ask.priceMinor };
      break;
    case 'swap':
    case 'free':
      break;
  }
  return { code: 'OK' };
}

/** Take a slot. When the last required group meets its minimum, the plan is happening. */
export function takeSlot(plan: Plan, ask: Ask, nowMs: number): { plan: Plan; reason: PlanReason } {
  const reason = checkTake(plan, ask, nowMs);
  if (reason.code !== 'OK') return { plan, reason };
  const next = clone(plan);
  next.slots.find((s) => s.role === ask.role && hasRoom(s))!.filledBy.push(ask.personId);
  log(next, nowMs, 'join', ask.personId);
  if (next.stage === 'open' && planStatus(next, nowMs).life === 'happening') {
    next.stage = 'happening';
    log(next, nowMs, 'threshold met', undefined, 'happening');
  }
  return { plan: next, reason };
}

/** No room left: wait in line. You get the next place that opens, first come first served. */
export function joinWaitlist(plan: Plan, personId: string, role: Role, nowMs: number): Plan | null {
  if (slotOf(plan, personId) || waitingIn(plan, personId) || planStatus(plan, nowMs).closed) return null;
  const slot = plan.slots.find((s) => s.role === role && !hasRoom(s));
  if (!slot) return null;
  const next = clone(plan);
  const s = next.slots.find((x) => x.id === slot.id)!;
  s.waitlist = [...(s.waitlist ?? []), personId];
  log(next, nowMs, 'waitlist', personId);
  return next;
}

/**
 * Leave, or drop out. Free while filling. After it is happening, the first
 * person on the waitlist takes the place. If that leaves it under the
 * minimum, it goes back to filling until the deadline.
 * shortcut: the waitlisted person moves in at once; the 2-hour "say yes" window needs a server clock.
 */
export function leaveSlot(plan: Plan, personId: string, nowMs = 0): Plan {
  const next = clone(plan);
  const waiting = next.slots.find((s) => s.waitlist?.includes(personId));
  if (waiting) {
    waiting.waitlist = waiting.waitlist!.filter((p) => p !== personId);
    return next;
  }
  if (!(plan.stage === 'open' || plan.stage === 'happening' || plan.stage === 'confirmed')) return plan;
  const slot = next.slots.find((s) => s.filledBy.includes(personId));
  if (!slot) return plan;
  slot.filledBy = slot.filledBy.filter((p) => p !== personId);
  log(next, nowMs, plan.stage === 'open' ? 'leave' : 'drop out', personId);
  const first = slot.waitlist?.[0];
  if (first) {
    slot.waitlist = slot.waitlist!.slice(1);
    slot.filledBy.push(first);
    log(next, nowMs, 'from waitlist', first);
  }
  if (next.stage !== 'open' && next.slots.some((s) => required(s) && !isMet(s))) {
    next.stage = 'open';
    log(next, nowMs, 'under the minimum', undefined, 'open');
  }
  return next;
}

/** The starter goes ahead with fewer people. Only while `short`. */
export function goAnyway(plan: Plan, personId: string, nowMs: number): Plan | null {
  if (personId !== plan.ownerId || planStatus(plan, nowMs).life !== 'short') return null;
  const next = clone(plan);
  next.stage = 'happening';
  log(next, nowMs, 'go anyway', personId, 'happening');
  return next;
}

/** The starter lets it fail: nobody pays. Holds are dropped. */
export function letFail(plan: Plan, personId: string, nowMs: number): Plan | null {
  const life = planStatus(plan, nowMs).life;
  if (personId !== plan.ownerId || !(life === 'short' || life === 'failed')) return null;
  const next = clone(plan);
  next.stage = 'failed';
  log(next, nowMs, 'failed', personId, 'failed');
  return next;
}

/** The starter calls it off before the handover. Everyone is told; holds are released. */
export function cancelPlan(plan: Plan, personId: string, nowMs: number): Plan | null {
  if (personId !== plan.ownerId || isEnd(plan.stage) || plan.stage === 'handover' || plan.stage === 'done') return null;
  const next = clone(plan);
  next.stage = 'cancelled';
  log(next, nowMs, 'cancelled', personId, 'cancelled');
  return next;
}

export const MAX_EXTENDS = 2;
export const MAX_EXTEND_DAYS = 7;

/** Move the deadline later: at most twice, up to 7 days each. Works while filling or short. */
export function extendDeadline(plan: Plan, personId: string, days: number, nowMs: number): Plan | null {
  const life = planStatus(plan, nowMs).life;
  if (personId !== plan.ownerId || !(life === 'open' || life === 'filling' || life === 'short')) return null;
  if ((plan.extended ?? 0) >= MAX_EXTENDS || days < 1 || days > MAX_EXTEND_DAYS) return null;
  const next = clone(plan);
  next.deadline = new Date(Math.max(Date.parse(plan.deadline), nowMs) + days * 864e5).toISOString();
  next.extended = (plan.extended ?? 0) + 1;
  log(next, nowMs, `extended ${days} days`, personId);
  return next;
}

/** Move to the next shared step. Returns null if `to` is not the next one. */
export function advance(plan: Plan, to: Stage): Plan | null {
  if (isEnd(plan.stage)) return null;
  if (STAGES.indexOf(to) !== STAGES.indexOf(plan.stage) + 1) return null;
  if (plan.stage === 'open') return null; // only filling the slots makes a plan happen
  return { ...clone(plan), stage: to };
}

// ---------- the start anything builder ----------

/** Everything the builder asks. Every part is free; the verb only sets defaults. */
export type Draft = {
  verb: Verb;
  what: string;
  starter: 'person' | 'business';
  /** want / got: how many people (got: how many you can take). need with no jobs: how many helpers. */
  min: number;
  max: number;
  /** need: different jobs, free text. Empty = everyone does the same thing. */
  jobs: string[];
  span: Span;
  weekly: boolean;
  place: string;
  online: boolean;
  exchange: Exchange;
  deadline: string;
  gate: 'anyone' | 'id' | 'invite';
  rules: PlanRules;
  /** want: you count as the first one in. */
  youIn: boolean;
};

/** A guess at a kind from free text, for the icon. Blank is fine: it falls back to Helper. */
export function kindFor(label: string): Role {
  const t = label.toLowerCase();
  if (/space|garage|shed|store|storage|room|keep/.test(t)) return 'Holder';
  if (/van|car|drive|driver|lift|move|carry|deliver/.test(t)) return 'Mover';
  if (/fix|make|cook|paint|build|sew|repair|bake/.test(t)) return 'Maker';
  if (/money|cash|fund|back/.test(t)) return 'Backer';
  return 'Helper';
}

const cleanWhat = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
export const titleOf = (what: string) => {
  const t = cleanWhat(what);
  return t ? t[0].toUpperCase() + t.slice(1) : 'Something new';
};

/** Is the draft good enough to publish? Returns the first problem, in plain words. */
export function checkDraft(d: Draft, nowMs: number): string | null {
  if (!cleanWhat(d.what)) return 'Say what it is.';
  if (!Number.isInteger(d.min) || d.min < 1) return 'At least one person is needed.';
  if (d.max < d.min) return 'The most can’t be under the least.';
  if (Date.parse(d.span.to) < Date.parse(d.span.from)) return 'It ends before it starts.';
  if (Date.parse(d.deadline) <= nowMs) return 'The deadline has to be in the future.';
  if (d.exchange.amountMinor < 0 || (d.exchange.totalMinor ?? 0) < 0) return 'Money can’t be under £0.';
  if (d.verb === 'need' && d.jobs.some((j) => !cleanWhat(j))) return 'Give every job a name.';
  return null;
}

/** Turn builder answers into a plan. Pure: the caller picks the id and the clock. */
export function buildPlan(id: string, d: Draft, ownerId: string, area: string, nowMs: number): Plan {
  const what = cleanWhat(d.what);
  const ex = clone(d.exchange);
  const swap = ex.type === 'swap' || ex.type === 'mix';
  const jobs = d.jobs.map(cleanWhat).filter(Boolean);
  let mode: Mode = 'join';
  let slots: PlanSlot[];
  if (d.verb === 'need' && jobs.length) {
    mode = 'crew';
    slots = [
      ...jobs.map((label, i) => ({ id: `j${i}`, role: kindFor(label), label: titleOf(label), need: 1, exchange: ex, filledBy: [] as string[] })),
      { id: 'me', role: 'Connector' as Role, label: 'Organiser', need: 1, filledBy: [ownerId] },
    ];
  } else {
    const label = d.verb === 'got' ? 'People who need it' : d.verb === 'need' ? 'Helpers' : 'People';
    const role: Role = d.verb === 'need' ? 'Helper' : 'Joiner';
    slots = [{ id: 'join', role, label, need: d.min, max: Math.max(d.max, d.min), exchange: ex, filledBy: d.verb === 'want' && d.youIn ? [ownerId] : [] }];
  }
  const plan: Plan = {
    id, mode, verb: d.verb, title: titleOf(what), what, ownerId, starter: d.starter, area,
    place: d.online ? 'Online' : d.place.trim() || area, online: d.online, milesAway: 0, gate: d.gate,
    span: clone(d.span), weekly: d.weekly,
    pay: { priceMinor: ex.type === 'split' ? shareAt(ex.totalMinor ?? 0, Math.max(d.min, 1)) : ex.amountMinor, swap },
    deadline: d.deadline, slots, stage: 'open', rules: clone(d.rules), extended: 0, events: [],
  };
  log(plan, nowMs, 'published', ownerId, 'open');
  return plan;
}

/** A Join plan with a provider offer, seen through the shared plan model. */
export function fromAgg(agg: Agg, nowMs: number): Plan {
  const m = match(agg, nowMs);
  const starts = agg.windows.map((w) => Date.parse(w.startsAt));
  const ends = agg.windows.map((w) => Date.parse(w.endsAt));
  const iso = (n: number) => new Date(n).toISOString();
  return {
    id: agg.proposal.slug,
    mode: 'join',
    title: agg.proposal.title,
    ownerId: 'provider',
    area: agg.proposal.area,
    span: { from: iso(Math.min(...starts)), to: iso(Math.max(...ends)) },
    pay: { priceMinor: agg.offer?.priceMinor ?? 0, swap: false },
    deadline: agg.offer?.closesAt ?? iso(nowMs),
    slots: [{ id: 'join', role: 'Joiner', need: m.minimum, filledBy: [...m.alloc.keys()] }],
    stage: myReservation(agg) ? 'confirmed' : m.ready ? 'happening' : 'open',
  };
}
