import { dateFromIso, daysBetween, money } from "./format";
import { CERTIFICATE_NAMES, onDay, slot } from "./homes";
import type { CertificateKind, LogEntry, OperatorAccount, OperatorBilling, OperatorHome, OperatorWork, StaffRole } from "./operators";
import type { Tone } from "./derive";

/*
 * What the landlord's screens work out from the account: no React here, so it
 * is tested on its own (tests/operators.test.ts). The web account's rules
 * (apps/web/src/operators/logic.ts), word for word, so both say the same.
 * Days are YYYY-MM-DD and "today" is the database's, the United Kingdom's.
 */

/** The day in the United Kingdom that a moment falls on. */
export function dayOf(moment: string): string {
  const [day, month, year] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(moment)).split("/");
  return `${year}-${month}-${day}`;
}
/** "today", "yesterday" or "5 Oct". */
export function agoWords(moment: string, today: string): string {
  const days = daysBetween(today, dayOf(moment));
  return days === 0 ? "today" : days === -1 ? "yesterday" : onDay(dayOf(moment), today);
}
/** The last day of the month a day is in, when paying stops. */
export function monthEnd(day: string): string {
  const last = new Date(dateFromIso(day).getFullYear(), Number(day.slice(5, 7)), 0, 12);
  return `${day.slice(0, 8)}${last.getDate()}`;
}

export const count = (number: number, word = "home") => `${number} ${word}${number === 1 ? "" : "s"}`;
export const said = (home: OperatorHome) => home.state === "on" || home.state === "ending" || home.state === "moving";
export type Group = "on" | "sent" | "new";
export const groupOf = (home: OperatorHome): Group => said(home) ? "on" : home.state === "invited" ? "sent" : "new";
export const inGroup = (homes: OperatorHome[], group: Group) => homes.filter((home) => groupOf(home) === group).length;
export const buildings = (homes: OperatorHome[]) => [...new Set(homes.map((home) => home.building))];

/** What each role can change. An owner can change everything. */
export type Area = "homes" | "repairs" | "visits" | "notices" | "certificates" | "packs" | "billing" | "team";
const AREAS: Record<Exclude<StaffRole, "owner">, Area[]> = {
  billing: ["billing"], homes: ["homes", "notices", "packs", "visits", "certificates"], repairs: ["repairs", "visits", "certificates"],
};
export const can = (role: StaffRole, area: Area) => role === "owner" || AREAS[role].includes(area);

/** How far along something is, drawn by State: settled is green and has no dot. */
export type Tag = [Tone | "settled", string];

export function homeTag(home: OperatorHome, today: string): Tag {
  switch (home.state) {
    case "on": return ["settled", "Said yes"];
    case "ending": return ["plain", `Ends ${onDay(home.endsOn!, today)}`];
    case "moving": return home.nextSaidYes ? ["settled", `New residents ${onDay(home.movingOn!, today)}`] : ["attention", `Changing over ${onDay(home.movingOn!, today)}`];
    case "invited": {
      const left = home.invite ? Math.max(0, daysBetween(today, dayOf(home.invite.expiresAt))) : 0;
      return ["attention", left === 0 ? "Invited, ends today" : left === 1 ? "Invited, ends tomorrow" : `Invited, ${left} days left`];
    }
    case "back": return ["plain", "Not accepted"];
    default: return ["plain", "Not invited"];
  }
}

export function dueTag(dueOn: string, today: string): Tag {
  const left = daysBetween(today, dueOn);
  if (left < 0) return ["late", `${count(-left, "day")} late`];
  return left <= 60 ? ["attention", left === 0 ? "Runs out today" : `Runs out ${onDay(dueOn, today)}`] : ["settled", `Until ${onDay(dueOn, today)}`];
}
export function repairTag(repair: OperatorWork["repairs"][number], today: string): Tag {
  if (repair.status === "fixed") return ["settled", "Fixed"];
  if (repair.status === "new") return ["attention", repair.urgent ? "Can’t wait" : "New"];
  const left = daysBetween(today, repair.bookedOn!);
  return left < 0 ? ["late", `${count(-left, "day")} late`] : ["plain", `Booked ${onDay(repair.bookedOn!, today)}`];
}
export function visitTag(visit: OperatorWork["visits"][number], today: string): Tag {
  return visit.status === "yes" ? ["settled", "They said yes"] : visit.status === "asked" ? ["plain", "Waiting for an answer"] : ["attention", `They suggest ${onDay(visit.otherOn!, today)}`];
}

/** What a button opens. */
export type Open =
  | { window: "repair" | "visit"; id: string }
  | { window: "invite" | "certificate"; id: string; kind?: CertificateKind };
export type Need = { key: string; title: string; detail: string; tone: Tone; button: string; open: Open };

/** What is waiting for this person, most pressing first. */
export function needs({ today, me, homes }: OperatorAccount, work: OperatorWork | null): Need[] {
  const named = new Map(homes.map((home) => [home.id, home.reference]));
  const list: Need[] = [];
  if (work && can(me.role, "repairs")) {
    const add = (repair: OperatorWork["repairs"][number], detail: string, tone: Tone, button: string) =>
      list.push({ key: `repair-${repair.id}`, title: repair.title, detail: `${named.get(repair.homeId)}, ${detail}`, tone, button, open: { window: "repair", id: repair.id } });
    for (const repair of work.repairs) if (repair.status === "new" && repair.urgent) add(repair, "can’t wait", "plain", "Reply");
    for (const repair of work.repairs) if (repair.status === "new" && !repair.urgent) add(repair, "new repair", "plain", "Reply");
    for (const repair of work.repairs) if (repair.status === "booked" && daysBetween(today, repair.bookedOn!) < 0) add(repair, repairTag(repair, today)[1], "late", "Update");
  }
  if (work && can(me.role, "certificates")) for (const item of work.certificates) {
    const left = daysBetween(today, item.dueOn);
    if (left <= 14) list.push({ key: `certificate-${item.homeId}-${item.kind}`, title: `${CERTIFICATE_NAMES[item.kind]} check`,
      detail: `${named.get(item.homeId)}, ${lower(dueTag(item.dueOn, today)[1])}`, tone: left < 0 ? "late" : "plain", button: "Sort it", open: { window: "certificate", id: item.homeId, kind: item.kind } });
  }
  if (work && can(me.role, "visits")) for (const visit of work.visits) if (visit.status === "other") {
    list.push({ key: `visit-${visit.id}`, title: "Another time for the visit?", detail: `${named.get(visit.homeId)} suggests ${onDay(visit.otherOn!, today)}, ${slot(visit.otherFrom!)}`,
      tone: "plain", button: "Answer", open: { window: "visit", id: visit.id } });
  }
  if (can(me.role, "homes")) for (const home of homes) {
    if (home.state === "moving" && !home.nextSaidYes && !home.invite) {
      list.push({ key: `moving-${home.id}`, title: `New residents on ${onDay(home.movingOn!, today)}`, detail: `${home.reference}, nobody invited yet`, tone: "plain", button: "Invite", open: { window: "invite", id: home.id } });
    } else if (home.state === "invited" && home.invite && daysBetween(today, dayOf(home.invite.expiresAt)) <= 1) {
      list.push({ key: `invite-${home.id}`, title: "No answer yet", detail: `${home.reference}, ${lower(homeTag(home, today)[1]).replace("invited, ", "invitation ")}`, tone: "plain", button: "Send again", open: { window: "invite", id: home.id } });
    }
  }
  return list;
}
export const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

export type Coming = { key: string; on: string; title: string; detail: string };
/** The next few days that something is agreed for. */
export function comingUp({ today, homes }: OperatorAccount, work: OperatorWork | null, billing: OperatorBilling | null = null): Coming[] {
  const named = new Map(homes.map((home) => [home.id, home.reference]));
  return [
    ...(work?.visits ?? []).filter((visit) => visit.status === "yes").map((visit) => ({ key: visit.id, on: visit.on, title: visit.why, detail: `${named.get(visit.homeId)}, ${slot(visit.from)}` })),
    ...(work?.repairs ?? []).filter((repair) => repair.status === "booked" && repair.bookedOn! >= today).map((repair) => ({ key: repair.id, on: repair.bookedOn!, title: repair.title, detail: `${named.get(repair.homeId)}, ${slot(repair.bookedFrom!)}` })),
    ...homes.filter((home) => home.state === "moving").map((home) => ({ key: home.id, on: home.movingOn!, title: "New residents", detail: home.reference })),
    ...(billing?.next?.homes ? [{ key: "bill", on: billing.next.on, title: "Next bill", detail: money(billing.next.totalMinor, "GBP") }] : []),
  ].sort((a, b) => a.on.localeCompare(b.on)).slice(0, 5);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "January 2027", for the month a bill is for. */
export const monthOf = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
/** What to do about money that is owed, and by when. */
export function owed(billing: OperatorBilling | null, today: string): { title: string; detail: string; button: string; until: string } | null {
  if (!billing?.failed) return null;
  const { card, failed: { owedMinor, paused, until } } = billing;
  const amount = money(owedMinor, "GBP");
  return {
    title: card ? "Payment didn’t go through" : "Add a card to pay", detail: card ? `${amount} from ${card.brand} ending ${card.last4}` : `${amount} is due`, button: card ? `Pay ${amount}` : "Add a card",
    until: paused ? "Your homes are paused until it’s paid" : `Every home keeps working until ${onDay(until, today)}`,
  };
}

/** The one line under a home that has said yes. */
export function homeLine(home: OperatorHome, work: OperatorWork | null, today: string): string {
  const open = work?.repairs.filter((repair) => repair.homeId === home.id && repair.status !== "fixed").length ?? 0;
  if (open) return `${count(open, "repair")} open`;
  const due = work?.certificates.find((item) => item.homeId === home.id && daysBetween(today, item.dueOn) <= 60);
  if (due) return `${CERTIFICATE_NAMES[due.kind]} ${lower(dueTag(due.dueOn, today)[1])}`;
  const visit = work?.visits.find((item) => item.homeId === home.id);
  if (visit) return `Visit ${onDay(visit.on, today)}`;
  if (!home.people) return "Run by its residents";
  return home.people.length ? `${count(home.people.length, "person").replace("persons", "people")} ${home.people.length === 1 ? "lives" : "live"} here` : "Nobody marked as living here";
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const POSTCODE = /\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/i;
const STREET = /\d+\s*[a-z]?\s+\S+.*\b(road|street|lane|avenue|close|drive|way|rd|st|ave)\b/i;

export type ListedHome = { reference: string; building: string; email: string };
/** Reads homes from pasted lines or a spreadsheet saved as .csv: reference, building, email. */
export function readHomes(text: string, already: OperatorHome[]): { ready: ListedHome[]; problems: { line: number; reference: string; why: string }[] } {
  const seen = new Set(already.map((home) => home.reference.toLowerCase()));
  const ready: ListedHome[] = [];
  const problems: { line: number; reference: string; why: string }[] = [];
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const [reference = "", building = "", email = ""] = line.split(/[,;\t]/).map((part) => part.trim().replace(/^"|"$/g, "").replace(/\s+/g, " ").trim());
    if (index === 0 && /^(ref|home|property)/i.test(reference) && !/\d/.test(reference)) return;
    const why = !reference ? "has no reference"
      : POSTCODE.test(reference) || STREET.test(reference) ? "looks like an address, so use a reference"
        : reference.length > 24 ? "is too long, so use up to 24 characters"
          : building.length > 30 ? "has a building name over 30 characters"
            : seen.has(reference.toLowerCase()) ? "is already here"
              : email && !EMAIL.test(email) ? "has an email that doesn’t look right"
                : ready.length >= 200 ? "is over the 200 you can add at once" : null;
    if (why) {
      problems.push({ line: index + 1, reference, why });
      return;
    }
    seen.add(reference.toLowerCase());
    ready.push({ reference, building: building || "Other homes", email });
  });
  return { ready, problems };
}

/** The first free number after the highest P-number in use. */
export function nextReference(homes: OperatorHome[]): number {
  return homes.reduce((most, home) => Math.max(most, Number(/^P-(\d{1,9})$/i.exec(home.reference)?.[1] ?? 0)), 1000) + 1;
}

export const ROLE_NAMES: Record<StaffRole, string> = { owner: "Owner", billing: "Billing", homes: "Homes", repairs: "Repairs" };
export const ROLE_WORDS: Record<StaffRole, string> = {
  owner: "Everything, including the team", billing: "Payments and invoices", homes: "Homes, invitations, notices and home packs", repairs: "Repairs, visits and certificates",
};

/** One line under the bell. A home speaks as itself: nobody there is named. */
export function logLine({ kind, home, detail, by }: LogEntry): string {
  const person = by ?? "Commune";
  switch (kind) {
    case "home_yes": return `${home} said yes`;
    case "home_no": return `${home}’s invitation wasn’t accepted`;
    case "home_left": return `${home} chose to stop being paid for`;
    case "repair_new": return `${home} sent a repair: ${detail}`;
    case "repair_urgent": return `${home} sent an urgent repair: ${detail}`;
    case "repair_again": return `${home} says it’s still broken: ${detail}`;
    case "repair_withdrawn": return `${home} took back a repair: ${detail}`;
    case "visit_yes": return `${home} said yes to a visit: ${detail}`;
    case "visit_other": return `${home} suggested another time: ${detail}`;
    case "approved": return "You’re checked. You can invite your homes.";
    case "refused": return "We couldn’t check you yet";
    case "closed": return "This account was closed";
    case "sent_for_checking": return `${person} sent your details for checking`;
    case "homes_added": return `${person} added ${count(Number(detail))}`;
    case "home_invited": return `${person} invited ${home}`;
    case "home_removed": return `${person} removed ${home}`;
    case "home_move": return `${person} set up new residents for ${home}`;
    case "home_cancel_invite": return `${person} cancelled ${home}’s invitation`;
    case "home_stop": return `${person} stopped paying for ${home}`;
    case "home_keep": return `${person} kept paying for ${home}`;
    case "home_cancel_move": return `${person} cancelled the change at ${home}`;
    case "repair_fixed": return `${person} fixed ${detail} at ${home}`;
    case "repair_booked": return `${person} booked ${detail} at ${home}`;
    case "job_passed": return `${person} passed on ${home}’s repair to ${detail}`;
    case "job_booked": return `Booked at ${home} by ${detail}`;
    case "job_fixed": return `Fixed at ${home} by ${detail}`;
    case "job_ended": return `${person} ended the link for ${detail}`;
    case "visit_asked": return `${person} asked to visit ${home}`;
    case "notice_sent": return `${person} sent a notice: ${detail}`;
    case "certificate_added": return `${person} added a certificate for ${home}`;
    case "payment_card": return `${person} added a card: ${detail}`;
    case "payment_failed": return "A payment didn’t go through";
    case "payment_paid": return `${detail} is paid`;
    case "staff_invited": return `${person} invited ${detail} to the team`;
    case "staff_joined": return `${person} joined the team`;
    case "staff_changed": return `${person} changed what ${detail} can do`;
    case "staff_left": return `${detail} left the team`;
    case "staff_owner": return `${detail} is now an owner`;
    default: return home ? `${home} changed` : "Something changed";
  }
}
