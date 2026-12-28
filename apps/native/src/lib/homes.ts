import { ApiError, type Call } from "./apiError";
import type { Tone } from "./derive";
import { addDays, daysBetween, longDate, shortDate } from "./format";

/*
 * What passes between the people in a commune and the landlord or letting
 * agent who pays for it (migrations 0057 and 0058): the invitation, repairs,
 * visits, notices, certificates, the home pack, and whose names they see.
 * Only a commune with a landlord has any of it. The shapes are the web app's
 * (apps/web/src/live/operators.ts); the same database functions answer both.
 */

export type HomeInvite = { id: string; operator: string; reference: string; building: string; startsOn: string | null; expiresAt: string };
export type MyHome = {
  operator: string; reference: string; building: string; since: string; endsOn: string | null;
  /** An admin of the commune, who can end it. */
  canChange: boolean;
  /** Members who don't live there, so the landlord isn't given their names. */
  elsewhere: string[];
};
export type HomeRepair = {
  id: string; title: string; detail: string; urgent: boolean; fileId: string | null; sentAt: string; sentBy: string;
  status: "new" | "booked" | "fixed"; bookedOn: string | null; bookedFrom: number | null; reply: string | null; fixedOn: string | null; version: number;
};
export type HomeVisit = {
  id: string; why: string; on: string; from: number; status: "asked" | "yes" | "other"; otherOn: string | null; otherFrom: number | null; version: number;
};
export type HomeNotice = { id: string; title: string; body: string; sentAt: string };
export type HomeCertificate = { kind: "gas" | "electrics"; checkedOn: string; dueOn: string; fileId: string };
export type PackSection = { title: string; body: string };
export type MyHomeWork = {
  today: string; repairs: HomeRepair[]; visits: HomeVisit[]; notices: HomeNotice[]; certificates: HomeCertificate[]; pack: PackSection[] | null;
};

export type HomeAnswer = {
  inviteId: string; accept: boolean;
  /** The commune it is for, or null to start one called `name`. */
  communeId: string | null; name: string | null;
  elsewhere: string[]; requestId: string;
};
export type RepairReport = { title: string; detail: string; urgent: boolean; fileId: string | null; requestId: string };

export interface Homes {
  invites(): Promise<HomeInvite[]>;
  answer(input: HomeAnswer): Promise<{ communeId?: string }>;
  home(communeId: string): Promise<MyHome | null>;
  work(communeId: string): Promise<MyHomeWork | null>;
  setLivesHere(communeId: string, userId: string, livesHere: boolean): Promise<void>;
  /** An admin ends it: the landlord stops paying and sees nothing more. */
  leave(communeId: string): Promise<void>;
  report(communeId: string, input: RepairReport): Promise<void>;
  changeRepair(repair: HomeRepair, action: "withdraw" | "still_broken"): Promise<void>;
  /** No time is a yes to theirs; a time suggests another. */
  answerVisit(visit: HomeVisit, other: { on: string; from: number } | null): Promise<void>;
  /** The landlord of the commune an invitation or join code leads to, so anyone joining knows who will see their name. */
  landlordOf(token: string): Promise<string | null>;
  /** Sends a repair's photo, a JPEG in base64, and returns its id. */
  keepPhoto(base64: string): Promise<string>;
  /** A photo or certificate, as a data: address that says what kind of file it is. */
  file(id: string): Promise<string>;
}

/** The most a photo or file may weigh (0058). */
export const MAX_FILE = 8 * 1024 * 1024;

/** Every one of them as a named database function, sent through `call`. */
export function homesThrough(call: Call): Homes {
  const run = async <T>(name: string, args: Record<string, unknown> = {}) =>
    (await call<{ value: T }>(`/operators/call/${name}`, { method: "POST", body: JSON.stringify(args) })).value;
  return {
    async invites() { return (await run<{ homes: HomeInvite[] }>("my_home_invites")).homes; },
    answer: (input) => run("answer_home_invite", {
      p_invite_id: input.inviteId, p_accept: input.accept, p_commune_id: input.communeId, p_name: input.name, p_elsewhere: input.elsewhere, p_request_id: input.requestId,
    }),
    home: (communeId) => run("my_home", { p_commune_id: communeId }),
    work: (communeId) => run("my_home_work", { p_commune_id: communeId }),
    async setLivesHere(communeId, userId, livesHere) { await run("set_lives_here", { p_commune_id: communeId, p_user_id: userId, p_lives_here: livesHere }); },
    async leave(communeId) { await run("leave_landlord", { p_commune_id: communeId }); },
    async report(communeId, input) {
      await run("send_home_repair", { p_commune_id: communeId, p_title: input.title, p_detail: input.detail, p_urgent: input.urgent, p_file_id: input.fileId, p_request_id: input.requestId });
    },
    async changeRepair(repair, action) { await run("change_home_repair", { p_repair_id: repair.id, p_action: action, p_expected_version: repair.version }); },
    async answerVisit(visit, other) {
      await run("answer_home_visit", { p_visit_id: visit.id, p_on: other?.on ?? null, p_from: other?.from ?? null, p_expected_version: visit.version });
    },
    landlordOf: (token) => run("landlord_of_link", { p_token: token }),
    async keepPhoto(base64) {
      const bytes = Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
      if (bytes.length > MAX_FILE) throw new ApiError("That photo is over 8 MB. Choose a smaller one.", 400);
      const id = await run<string>("new_home_file", { p_kind: "repair", p_content_type: "image/jpeg", p_size_bytes: bytes.length });
      await call(`/files/${id}`, { method: "PUT", body: bytes, headers: { "Content-Type": "image/jpeg" } });
      return id;
    },
    async file(id) { return dataAddress(await call<Blob>(`/files/${id}`)); },
  };
}

function dataAddress(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ApiError("That file couldn’t be opened. Try again.", 0));
    reader.readAsDataURL(blob);
  });
}

// Words ----------------------------------------------------------------------------------

/** "5 Oct", with the year when it isn't this one: a certificate can last five years. */
export const onDay = (day: string, today: string) => (day.slice(0, 4) === today.slice(0, 4) ? shortDate(day) : `${shortDate(day)} ${day.slice(0, 4)}`);
const hour = (value: number) => `${((value + 11) % 12) + 1}${value < 12 ? "am" : "pm"}`;
/** A visit is a two-hour window: "10am to 12pm". */
export const slot = (from: number) => `${hour(from)} to ${hour(from + 2)}`;
export const SLOTS = Array.from({ length: 11 }, (_, index) => index + 8);

export const CERTIFICATE_NAMES: Record<HomeCertificate["kind"], string> = { gas: "Gas safety", electrics: "Electrics" };

/** "Flat 2, Maple House". Homes with no building are kept under "Other homes", which means nothing to the people in them. */
export const placeOf = (home: { reference: string; building: string }) =>
  home.building && home.building !== "Other homes" ? `${home.reference}, ${home.building}` : home.reference;

export const paysLine = (home: MyHome) => (home.endsOn ? `${home.operator} pays until ${longDate(home.endsOn)}.` : `${home.operator} pays for this commune.`);

export function repairState(repair: HomeRepair, today: string): { text: string; tone: Tone } {
  if (repair.status === "fixed") return { text: `Fixed ${onDay(repair.fixedOn!, today)}`, tone: "plain" };
  if (repair.status === "new") return { text: repair.urgent ? "Sent as can’t wait" : "Waiting for a reply", tone: "plain" };
  return daysBetween(today, repair.bookedOn!) < 0
    ? { text: `Was booked for ${onDay(repair.bookedOn!, today)}`, tone: "late" }
    : { text: `Booked ${onDay(repair.bookedOn!, today)}, ${slot(repair.bookedFrom!)}`, tone: "plain" };
}
export function certificateState(item: HomeCertificate, today: string): { text: string; tone: Tone } {
  return item.dueOn < today ? { text: `Next check was due ${onDay(item.dueOn, today)}`, tone: "late" } : { text: `Next check by ${onDay(item.dueOn, today)}`, tone: "plain" };
}
export function visitState(visit: HomeVisit, today: string): string | null {
  if (visit.status === "yes") return "You said yes";
  return visit.status === "other" ? `You suggested ${onDay(visit.otherOn!, today)}, ${slot(visit.otherFrom!)}` : null;
}
/** Open repairs first, each group as the database gives it. */
export const inOrder = (repairs: HomeRepair[]) => [...repairs].sort((a, b) => Number(a.status === "fixed") - Number(b.status === "fixed"));

/** What is wrong with a time someone wants to suggest, or null when it can be sent. */
export function otherTimeProblem(visit: HomeVisit, on: string, from: number, today: string): string | null {
  if (!on || on < today || on > addDays(today, 90)) return "Choose a day in the next three months.";
  return on === visit.on && from === visit.from ? "That’s the time they asked for. Choose another one." : null;
}

/** "today", "yesterday" or "on 5 Oct", inside a sentence. */
export function sentWhen(moment: string, today: string): string {
  const ago = daysBetween(moment.slice(0, 10), today);
  return ago <= 0 ? "today" : ago === 1 ? "yesterday" : `on ${onDay(moment.slice(0, 10), today)}`;
}
