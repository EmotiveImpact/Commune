import type { Call } from "./apiError";
import { dataAddress, keepFile, type KeptFile } from "./homeFiles";
import type { HomeCertificate, HomeInvite, HomeNotice, HomeRepair, HomeVisit, PackSection } from "./homes";

/*
 * The landlord's side: landlords and letting agents (operators, in the code)
 * and the homes they pay for. The same database functions as the web account
 * (migrations 0057 to 0059), and the same shapes as its
 * apps/web/src/live/operators.ts. What a landlord can learn about a home is
 * exactly what is typed here.
 */

export type OperatorKind = "agent" | "landlord" | "company";
export type StaffRole = "owner" | "billing" | "homes" | "repairs";
export type CertificateKind = HomeCertificate["kind"];

export type OperatorHome = {
  id: string;
  reference: string;
  building: string;
  /** "back" is a no or an invitation that ran out: which one is never said. */
  state: "on" | "ending" | "moving" | "invited" | "back" | "new";
  since: string | null;
  endsOn: string | null;
  movingOn: string | null;
  invite: { email: string | null; expiresAt: string } | null;
  /** The people moving in have said yes. */
  nextSaidYes: boolean;
  /** Who lives there. Null until a home has said yes, and for the billing role. */
  people: string[] | null;
};
export type LogEntry = { at: string; kind: string; home: string | null; detail: string | null; by: string | null; new: boolean };
export type OperatorAccount = {
  today: string;
  operator: { id: string; name: string; kind: OperatorKind; status: "checking" | "approved" | "refused" | "closed"; note: string | null };
  me: { id: string; name: string; role: StaffRole };
  team: { id: string; name: string; role: StaffRole }[];
  teamInvites: { id: string; email: string; role: StaffRole }[];
  homes: OperatorHome[];
  log: LogEntry[];
};

/** A home's repair as its landlord sees it: which home, never who sent it. */
export type OperatorRepair = Omit<HomeRepair, "sentBy" | "passedTo"> & { homeId: string; job: PassedOn | null };
/** A repair passed on to somebody outside Commune, and the part of the link that opens it for them (0061). */
export type PassedOn = { id: string; to: string; note: string | null; token: string; endsOn: string };
export type OperatorVisit = HomeVisit & { homeId: string };
export type OperatorWork = {
  repairs: OperatorRepair[];
  visits: OperatorVisit[];
  notices: (HomeNotice & { building: string | null; homes: number })[];
  certificates: (HomeCertificate & { homeId: string })[];
  packs: Record<string, { sections: PackSection[]; version: number }>;
};

/** What a landlord pays (0059). `next` is null until a price is set. */
export type OperatorBilling = {
  next: { on: string; homes: number; totalMinor: number; lines: { homes: number; eachMinor: number }[] } | null;
  /** The first bills have been made, rather than only announced. */
  started: boolean;
  card: { brand: string; last4: string } | null;
  /** Set while something hasn't been paid. Every home works until that day. */
  failed: { until: string; paused: boolean; owedMinor: number } | null;
  bills: { id: string; month: string; homes: number; totalMinor: number; state: "paid" | "failed" | "taking"; url: string | null }[];
};

export type TeamInvite = { id: string; operator: string; role: StaffRole; expiresAt: string };
/** Everything about landlords that may be waiting for a person: homes and teams they are invited to, and whether they are a landlord themselves. */
export type MyInvites = { homes: HomeInvite[]; teams: TeamInvite[]; operator: boolean };

export interface Operators {
  account(): Promise<OperatorAccount | null>;
  /** Everything but money. The billing role has none of it. */
  work(): Promise<OperatorWork>;
  /** For the owner and the billing role. */
  billing(): Promise<OperatorBilling | null>;
  /** One command, by the name of the database's own function. */
  run<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T>;
  /** "card" answers with the page where a card is typed; "pay" tries what is owed again. */
  pressBilling(action: "card" | "pay"): Promise<{ url?: string; paid?: boolean }>;
  /** Stores a certificate, or something to be checked by, and returns its id. */
  keepFile(kind: "certificate" | "document", file: KeptFile): Promise<string>;
  file(id: string): Promise<string>;
}

export function operatorsThrough(call: Call): Operators {
  const run = async <T>(name: string, args: Record<string, unknown> = {}) =>
    (await call<{ value: T }>(`/operators/call/${name}`, { method: "POST", body: JSON.stringify(args) })).value;
  return {
    account: () => run("operator_account"),
    work: () => run("operator_work"),
    billing: () => run("operator_billing"),
    run,
    pressBilling: (action) => call("/operators/billing", { method: "POST", body: JSON.stringify({ action }) }),
    keepFile: (kind, file) => keepFile(call, kind, file),
    async file(id) { return dataAddress(await call<Blob>(`/files/${id}`)); },
  };
}
