import { formatMoney, readMoneyInput } from "@commune/core";
import {
  buildPlan, checkDraft, confirmPlace, match, myPledge, myReservation, planStatus,
  saveTerms, takeSlot, validTerms, withdrawTerms, YOU,
  type Agg, type Draft, type Plan, type Terms, type Verb,
} from "../../../../packages/core/src/local/match";

export const areas = ["Brixton", "Herne Hill", "Stockwell"] as const;
export type Area = typeof areas[number];
export const radii = [0.5, 1, 2] as const;
export type Region = { area: Area; radius: typeof radii[number] };
// Fictional area-to-area distances. No coordinates, user IDs or network geocoding.
const distances = [[0, 0.8, 0.9], [0.8, 0, 1.7], [0.9, 1.7, 0]];
export function nearby(region: Region, area: Area) {
  return distances[areas.indexOf(region.area)]?.[areas.indexOf(area)] <= region.radius;
}
export function suggestions(input: string) {
  const query = input.toLowerCase().replace(/\s/g, "");
  return areas.filter((area, i) => area.toLowerCase().replace(/\s/g, "").includes(query)
    || ["sw2", "se24", "sw9"][i].startsWith(query));
}
export const money = (amount: number) => formatMoney(amount, "GBP");
export const budget = (value: string) => /^0(?:\.0{1,2})?$/.test(value.trim()) ? 0 : readMoneyInput(value, "GBP").minor;
export const verbs = { want: "I want", need: "I need", got: "I’ve got" };
const iso = (ms: number) => new Date(ms).toISOString();
const hour = 3_600_000;
export function nextSunday(now: number) {
  const day = new Date(now);
  day.setUTCDate(day.getUTCDate() + 7 - day.getUTCDay());
  if (day.getTime() < now + 72 * hour) day.setUTCDate(day.getUTCDate() + 7);
  return iso(day.getTime()).slice(0, 10);
}

// Every participant here is a synthetic fixture. The eighth place is open.
export function barber(now: number): Agg {
  const day = nextSunday(now);
  const windows = Array.from({ length: 8 }, (_, i) => {
    const from = Date.parse(day + "T09:00:00Z") + i * hour / 2;
    const label = (9 + Math.floor(i / 2)) + (i % 2 ? ".30" : "") + (i < 6 ? " am" : " pm");
    return { id: "time-" + i, label, startsAt: iso(from), endsAt: iso(from + hour / 2) };
  });
  return {
    proposal: {
      slug: "sunday-trims", title: "Sunday trims in Brixton", kind: "appointment", area: "Brixton",
      item: "a trim", unitLabel: "trim", providerName: "Kemi’s Barbers", providerNoun: "Barber",
      where: "Brixton", groupNoun: "neighbours", personNoun: "neighbour",
    },
    windows, offer: { id: "trims", version: 1, status: "open", currency: "GBP", minParticipants: 8,
      priceMinor: 1800, closesAt: iso(Date.parse(windows[0].startsAt) - 36 * hour) },
    slots: windows.map(w => ({ id: w.id, windowId: w.id, offerId: "trims", capacity: 1 })),
    pledges: windows.slice(0, 7).map((w, i) => ({
      participantId: "fixture-" + i, sample: true, status: "active", windowIds: [w.id],
      firstSavedAt: iso(now - 1000 + i), updatedAt: iso(now - 1000 + i), maxPriceMinor: 1800,
    })),
    reservations: [],
  };
}

// Only before a personal pledge. Never reinterpret existing reservations.
export function providerScenario(agg: Agg, priceMinor: number, capacity: number, now: number): Agg {
  if (!agg.offer || myPledge(agg) || agg.reservations.length || match(agg, now).lifecycle !== "OPEN"
    || ![1500, 1800, 2000].includes(priceMinor) || ![1, 2].includes(capacity)) return agg;
  return { ...agg, offer: { ...agg.offer, priceMinor, version: agg.offer.version + 1 },
    slots: agg.slots.map(s => ({ ...s, capacity })) };
}

export type Review = { offerId: string; version: number; slot: string; price: number; startsAt: string };
export function reviewOf(agg: Agg, now: number): Review | null {
  const result = match(agg, now);
  const slot = result.slots.find(s => s.id === result.alloc.get(YOU));
  const window = agg.windows.find(w => w.id === slot?.windowId);
  if (!agg.offer || result.lifecycle !== "OPEN" || !result.ready || !slot || !window || myReservation(agg) || !myPledge(agg)) return null;
  return { offerId: agg.offer.id, version: agg.offer.version, slot: slot.id, price: agg.offer.priceMinor, startsAt: window.startsAt };
}
export type Decision =
  | { type: "save"; terms: Terms }
  | { type: "withdraw" }
  | { type: "confirm"; review: Review };
export function decide(agg: Agg, command: Decision, now: number): Agg {
  if (myReservation(agg) || match(agg, now).lifecycle !== "OPEN") return agg;
  if (command.type === "withdraw") return myPledge(agg) ? withdrawTerms(agg, now) : agg;
  if (command.type === "save") return validTerms(agg, command.terms) ? agg : saveTerms(agg, command.terms, now);
  const current = reviewOf(agg, now);
  const seen = command.review;
  if (!current || seen.slot !== current.slot || seen.version !== current.version || seen.offerId !== current.offerId
    || seen.price !== current.price || seen.startsAt !== current.startsAt) return agg;
  return confirmPlace(agg, now) ?? agg;
}

export type Idea = {
  verb: Verb; what: string; area: Area; date: string; time: string; hoursBefore: number;
  min: number; max: number; jobs: string; exchange: "free" | "pay_out" | "split"; amount: string;
};
export function initialIdea(verb: Verb, area: Area, now: number): Idea {
  const min = verb === "want" ? 4 : 1;
  return { verb, area, what: "", date: nextSunday(now), time: "14:00", hoursBefore: 24,
    min, max: verb === "want" ? 8 : min, jobs: "", exchange: "free", amount: "" };
}
export function propose(input: Idea, now: number): Plan | string {
  const start = Date.parse(input.date + "T" + input.time + ":00Z");
  if (!Number.isFinite(start) || ![6, 24, 48].includes(input.hoursBefore)) return "Choose a time and deadline.";
  if (!areas.includes(input.area)) return "Choose a sample area.";
  if (!Object.hasOwn(verbs, input.verb) || !["free", "pay_out", "split"].includes(input.exchange)) return "Choose an exchange.";
  if ((input.exchange === "split" && input.verb !== "want") || (input.exchange === "pay_out" && input.verb !== "need")) return "Choose a suitable exchange.";
  // Fixture text never leaves this mounted preview. Do not provide an address field.
  const jobs = input.verb === "need" ? input.jobs.split("\n").map(j => j.trim()).filter(Boolean) : [];
  if (jobs.length > 8 || jobs.some(j => j.length > 48) || input.what.length > 100) return "Shorten the description or jobs.";
  if (!jobs.length && (![input.min, input.max].every(Number.isInteger) || input.max > 60)) return "Use whole numbers up to 60.";
  const amount = input.exchange === "free" ? 0 : readMoneyInput(input.amount, "GBP").minor;
  if (amount === null) return "Enter a positive amount in pounds.";
  const draft: Draft = {
    verb: input.verb, what: input.what, starter: "person", min: jobs.length || input.min, max: jobs.length || input.max,
    jobs, span: { from: iso(start), to: iso(start + hour) }, weekly: false, online: false, place: input.area,
    deadline: iso(start - input.hoursBefore * hour), gate: "anyone", youIn: input.verb === "want",
    exchange: input.exchange === "split" ? { type: "split", amountMinor: 0, totalMinor: amount } : { type: input.exchange, amountMinor: amount },
    rules: { goAnyway: false, goAnywayHours: 0, noShowFeeMinor: 0, perSession: true },
  };
  return checkDraft(draft, now) ?? buildPlan("fixture-" + now, draft, "starter", input.area, now);
}

// The role engine fills the first vacancy of the requested kind. Do not
// misassign a second free-text job of the same kind to the first vacancy.
export function fillJob(plan: Plan, slotId: string, now: number) {
  const slot = plan.slots.find(s => s.id === slotId);
  if (!slot || slot.id === "me" || planStatus(plan, now).closed || plan.stage === "confirmed") return plan;
  const ordered = { ...plan, slots: [slot, ...plan.slots.filter(s => s.id !== slotId)] };
  if (slot.filledBy.length >= (slot.max ?? slot.need)) return plan;
  const result = takeSlot(ordered, {
    personId: "fixture-" + slotId + "-" + slot.filledBy.length, role: slot.role, span: plan.span,
    priceMinor: slot.exchange?.totalMinor ?? slot.exchange?.amountMinor ?? 0, swap: false,
  }, now);
  if (result.reason.code !== "OK") return plan;
  return { ...result.plan, slots: plan.slots.map(s => result.plan.slots.find(updated => updated.id === s.id)!) };
}
