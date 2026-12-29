import { count, percent } from "./format";
import type { Habit, LocalArea, Overview, Watch, WatchWeek } from "./types";

// What is changing before anybody notices. Every signal compares the last
// complete week with what is normal for that one thing, its own previous eight
// weeks, so a big town and a small one are held to their own standard. Counts
// only: nothing here can know a person, an amount or a title.

export type Signal = {
  id: string; tone: "good" | "look" | "bad"; title: string; why: string;
  /** What it was worked out from, oldest first. */
  line?: number[];
  /** Where to look next. */
  open?: { page: "map" | "trends" | "local" | "systems" | "landlords"; place?: string };
  /** Bigger comes first. */
  weight: number;
};

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** How far the last value is from its own eight before it, in the steps a count that size normally moves by. */
export function unusual(values: number[]): { now: number; normal: number; steps: number } {
  const now = values[values.length - 1] ?? 0, normal = median(values.slice(-9, -1));
  return { now, normal, steps: (now - normal) / Math.sqrt(Math.max(normal, 1)) };
}

/** A share that moved: a step people take, against the eight weeks before. Small weeks say nothing. */
function step(weeks: WatchWeek[], top: keyof WatchWeek, under: keyof WatchWeek) {
  const share = weeks.map((week) => ({ n: Number(week[under]), part: Number(week[under]) ? Number(week[top]) / Number(week[under]) : 0 }));
  const last = share[share.length - 1], normal = median(share.slice(-9, -1).filter((week) => week.n >= 10).map((week) => week.part));
  if (!last || last.n < 20 || !normal) return null;
  const spread = Math.sqrt(normal * (1 - normal) / last.n) || 1;
  return { now: last.part, normal, steps: (last.part - normal) / spread, line: share.map((week) => week.part) };
}



const HABITS: Record<Habit, [did: string, short: string]> = {
  people: ["have three people in by the end of week one", "Three people in a week"], bill: ["add a bill within three days", "A bill in three days"],
  chore: ["set up a chore in week one", "A chore in week one"], note: ["write a note in week one", "A note in week one"], repeat: ["add a repeating bill in week one", "A repeating bill in week one"],
};
export const habitName = (habit: Habit) => HABITS[habit][1];

/** Weeks whose communes have all had `days` to do something, so a new week isn't mistaken for a drop. */
export const settledWeeks = (weeks: WatchWeek[], today: string, days: number) =>
  weeks.filter((week) => Date.parse(today) - Date.parse(week.start) >= (7 + days) * 86_400_000);

/** Enough people near each other for a plan to fill. A starting guess until Local has run somewhere. */
export const LOCAL_READY = 25;

export function findSignals(overview: Overview, watch: Watch, local: LocalArea[] = []): Signal[] {
  const found: Signal[] = [];
  const add = (signal: Signal) => found.push(signal);

  for (const town of overview.towns) {
    const line = town.weeks.slice(0, -1), { now, normal, steps } = unusual(line);
    const open = { page: "map" as const, place: town.town };
    if (now >= 5 && steps >= 3) add({ id: `up-${town.town}`, tone: "good", title: `${town.town} is taking off`, why: `${count(now, "commune")} started there last week. A normal week is ${Math.round(normal)}.`, line: line.slice(-13), open, weight: 40 + steps });
    else if (normal >= 6 && steps <= -2.2) add({ id: `down-${town.town}`, tone: "look", title: `${town.town} has cooled`, why: `${count(now, "commune")} started there last week. A normal week is ${Math.round(normal)}.`, line: line.slice(-13), open, weight: 45 - steps });
  }

  const billed = step(settledWeeks(watch.weeks, overview.today, 3), "billed", "started");
  if (billed && billed.steps <= -2.2) add({ id: "first-bill", tone: "bad", title: "Fewer new communes are adding a first bill", why: `${percent(billed.now)} did within three days. It is normally ${percent(billed.normal)}. Something on that screen may have changed.`, line: billed.line.slice(-13), open: { page: "trends" }, weight: 80 - billed.steps });
  if (billed && billed.steps >= 2.6) add({ id: "first-bill", tone: "good", title: "More new communes are adding a first bill", why: `${percent(billed.now)} did within three days, up from ${percent(billed.normal)}.`, line: billed.line.slice(-13), open: { page: "trends" }, weight: 35 });
  const accepted = step(settledWeeks(watch.weeks, overview.today, 7), "accepted", "invited");
  if (accepted && accepted.steps <= -2.2) add({ id: "invites", tone: "bad", title: "Fewer invitations are being accepted", why: `${percent(accepted.now)} were. It is normally ${percent(accepted.normal)}. Check the invitation email is arriving.`, line: accepted.line.slice(-13), open: { page: "systems" }, weight: 78 - accepted.steps });

  const days = watch.weeks.map((week) => week.settleDays).filter((value): value is number => value !== null);
  if (days.length >= 9) {
    const now = days[days.length - 1], normal = median(days.slice(-9, -1));
    if (now >= normal * 1.25 && now - normal >= 0.7) add({ id: "settling", tone: "look", title: "People are taking longer to settle up", why: `Half of debts now take ${now} days or more. It was ${normal.toFixed(1)}. Slow settling usually comes before a commune goes quiet.`, line: days.slice(-13), open: { page: "trends" }, weight: 62 });
    if (now <= normal * 0.8 && normal - now >= 0.7) add({ id: "settling", tone: "good", title: "People are settling up faster", why: `Half of debts are paid within ${now} days, down from ${normal.toFixed(1)}.`, line: days.slice(-13), open: { page: "trends" }, weight: 30 });
  }
  for (const [key, title, open] of [["errors", "The app is failing more than usual", "systems"], ["bounced", "More email addresses are turning Commune away", "systems"]] as const) {
    const line = watch.weeks.map((week) => week[key]), { now, normal, steps } = unusual(line);
    if (now >= 10 && steps >= 4) add({ id: key, tone: "bad", title, why: `${count(now, key === "errors" ? "failure" : "address", key === "errors" ? "failures" : "addresses")} last week. A normal week is ${Math.round(normal)}.`, line: line.slice(-13), open: { page: open }, weight: 85 });
  }

  if (watch.quiet.communes >= 5) add({ id: "quiet", tone: "look", title: `${count(watch.quiet.communes, "commune")} went quiet`, why: `They were used often until two weeks ago and not since.${watch.quiet.paying ? ` ${watch.quiet.paying} ${watch.quiet.paying === 1 ? "is" : "are"} paying, so that money is at risk.` : ""}${watch.quiet.towns.length ? ` Most are in ${watch.quiet.towns.slice(0, 2).map((town) => town.town).join(" and ")}.` : ""}`, open: { page: "trends" }, weight: 60 + Math.min(12, watch.quiet.paying / 4) });
  if (watch.carry.communes >= 20 && watch.carry.oneCarries / watch.carry.communes >= 0.2) add({ id: "carry", tone: "look", title: `One person does the work in ${percent(watch.carry.oneCarries / watch.carry.communes)} of communes`, why: `In ${count(watch.carry.oneCarries, "commune")} of three people or more, somebody adds at least eight in ten of the bills. If they stop, the commune stops.`, open: { page: "trends" }, weight: 48 });

  const best = watch.habits.filter((habit) => habit.with >= 20 && habit.without >= 20)
    .map((habit) => ({ ...habit, did: habit.withStayed / habit.with, not: habit.withoutStayed / habit.without })).sort((a, b) => (b.did - b.not) - (a.did - a.not))[0];
  if (best && best.did - best.not >= 0.1) add({ id: "habit", tone: "good", title: `Communes that ${HABITS[best.habit][0]} stay`, why: `${percent(best.did)} are still going a month later, against ${percent(best.not)} of the rest. It goes with staying; it may not be the reason.`, open: { page: "trends" }, weight: 50 });

  // The biggest towns nobody lets homes in.
  const unlet = overview.towns.filter((town) => town.country === "United Kingdom" && town.communes >= 60 && !town.homes).sort((a, b) => b.communes - a.communes)[0];
  if (unlet && overview.homes) add({ id: "landlords", tone: "good", title: `No landlord in ${unlet.town} yet`, why: `${count(unlet.communes, "commune")} live there, more than anywhere else without one. It is the best place to find the next.`, open: { page: "map", place: unlet.town }, weight: 34 });
  const trip = overview.routes[0];
  if (trip && trip.communes >= 8) add({ id: "trips", tone: "good", title: `${trip.from} is going to ${trip.to}`, why: `${count(trip.communes, "commune")} from ${trip.from} are planning the same trip, the most of any two places.`, open: { page: "map", place: trip.to }, weight: 28 });
  const ready = local.filter((area) => area.active >= LOCAL_READY && area.state === null);
  if (ready.length) add({ id: "local", tone: "good", title: `${count(ready.length, "area")} ${ready.length === 1 ? "is" : "are"} ready for Local`, why: `${ready.slice(0, 3).map((area) => `${area.district} (${area.town})`).join(", ")}${ready.length > 3 ? " and more" : ""} each have at least ${LOCAL_READY} communes in use, close enough for plans to fill.`, open: { page: "local" }, weight: 38 });

  return found.sort((a, b) => b.weight - a.weight);
}

/** Where communes will be in `weeks` weeks if they keep starting as in the last eight, and its slow and fast ends. */
export function ahead(overview: Overview, weeks: number): { low: number; likely: number; high: number } | null {
  const line = overview.weeks.slice(-9, -1).map((week) => week.communes);
  if (line.length < 8 || median(line) < 1) return null;
  const sorted = [...line].sort((a, b) => a - b);
  return { low: overview.communes + sorted[1] * weeks, likely: Math.round(overview.communes + median(line) * weeks), high: overview.communes + sorted[6] * weeks };
}
