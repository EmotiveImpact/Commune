import { ApiError, post } from "./api";
import { currentViewer } from "./session";

// Operators (landlords and letting agents) and the homes they pay for: what
// the database's own functions return and take (migrations 0057 and 0058).
// What an operator can learn about a home is exactly what is typed here.

export type OperatorKind = "agent" | "landlord" | "company";
export type StaffRole = "owner" | "billing" | "homes" | "repairs";
export type CertificateKind = "gas" | "electrics";
export type PackSection = { title: string; body: string };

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

export type Repair = {
  id: string; title: string; detail: string; urgent: boolean; fileId: string | null; sentAt: string;
  status: "new" | "booked" | "fixed"; bookedOn: string | null; bookedFrom: number | null; reply: string | null; fixedOn: string | null; version: number;
};
export type Visit = {
  id: string; why: string; on: string; from: number; status: "asked" | "yes" | "other"; otherOn: string | null; otherFrom: number | null; version: number;
};
export type Certificate = { kind: CertificateKind; checkedOn: string; dueOn: string; fileId: string };
export type Notice = { id: string; title: string; body: string; sentAt: string };
/** A repair passed on to somebody outside Commune, and the part of the link that opens it for them. */
export type PassedOn = { id: string; to: string; note: string | null; token: string; endsOn: string };
export type OperatorWork = {
  repairs: (Repair & { homeId: string; job: PassedOn | null })[];
  visits: (Visit & { homeId: string })[];
  notices: (Notice & { building: string | null; homes: number })[];
  certificates: (Certificate & { homeId: string })[];
  packs: Record<string, { sections: PackSection[]; version: number }>;
};

/** A resident's side: who pays, and what has passed between them. */
export type MyHome = {
  operator: string; kind: OperatorKind; reference: string; building: string; since: string; endsOn: string | null; canChange: boolean;
  /** Members who don't live there, so the operator isn't given their names. */
  elsewhere: string[];
};
export type MyHomeWork = {
  today: string; repairs: (Repair & { sentBy: string; passedTo: string | null })[]; visits: Visit[]; notices: Notice[]; certificates: Certificate[]; pack: PackSection[] | null;
};
export type HomeInvite = { id: string; operator: string; kind: OperatorKind; reference: string; building: string; startsOn: string | null; expiresAt: string };
export type MyInvites = {
  homes: HomeInvite[];
  teams: { id: string; operator: string; role: StaffRole; expiresAt: string }[];
  operator: boolean;
  approver: boolean;
};
export type OperatorCheck = {
  id: string; name: string; kind: OperatorKind; status: OperatorAccount["operator"]["status"]; version: number;
  companyNumber: string | null; redressScheme: "tpo" | "prs" | null; redressNumber: string | null; documentId: string | null;
  person: string | null; email: string | null; sentAt: string; decidedAt: string | null; note: string | null; homes: number; homesOn: number;
};

/** What an operator pays (0059). `next` is null until a price is set. */
export type OperatorBilling = {
  next: { on: string; homes: number; totalMinor: number; lines: { homes: number; eachMinor: number }[] } | null;
  /** The first bills have been made, rather than only announced. */
  started: boolean;
  card: { brand: string; last4: string } | null;
  /** Set while something hasn't been paid. Every home works until that day. */
  failed: { until: string; paused: boolean; owedMinor: number } | null;
  bills: { id: string; month: string; homes: number; totalMinor: number; state: "paid" | "failed" | "taking"; url: string | null }[];
};

// Commands that queue an email or a phone alert, sent as soon as the command is saved.
const EMAILS = new Set(["start_operator", "decide_operator", "invite_operator_staff", "add_operator_homes", "invite_to_homes", "move_operator_home", "send_home_repair", "ask_home_visit",
  "answer_home_repair", "change_home_visit", "answer_home_visit", "send_home_notice"]);

export async function callOperator<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.PROD) {
    const { callOperatorFunction, sendOperatorEmails } = await import("./neon");
    const value = await callOperatorFunction(name, args);
    if (EMAILS.has(name)) void sendOperatorEmails().catch(() => console.warn("Operator email dispatch request failed"));
    return value as T;
  }
  return (await post<{ value: T }>(`/operators/call/${name}`, args)).value;
}

export const loadOperatorAccount = () => callOperator<OperatorAccount | null>("operator_account");
export const loadOperatorBilling = () => callOperator<OperatorBilling | null>("operator_billing");
export const loadOperatorWork = () => callOperator<OperatorWork>("operator_work");
export const loadMyInvites = () => callOperator<MyInvites>("my_home_invites");
export const loadMyHome = (communeId: string) => callOperator<MyHome | null>("my_home", { p_commune_id: communeId });
export const loadMyHomeWork = (communeId: string) => callOperator<MyHomeWork | null>("my_home_work", { p_commune_id: communeId });
export const loadOperatorChecks = () => callOperator<OperatorCheck[]>("operator_checks");

/** "card" answers with the page of the payment service where the card is typed; "pay" tries what is owed again. */
export async function pressBilling(action: "card" | "pay"): Promise<{ url?: string; paid?: boolean }> {
  if (!import.meta.env.PROD) return post("/operators/billing", { action });
  const { operatorBillingRequest } = await import("./neon");
  const response = await operatorBillingRequest(action);
  const answer = await response.json().catch(() => null) as { url?: string; paid?: boolean; error?: string } | null;
  if (!response.ok || !answer) throw new ApiError(answer?.error ?? "That didn’t work. Try again.", response.status);
  return answer;
}

// Files ----------------------------------------------------------------------------------

const MAX_FILE = 8 * 1024 * 1024;

async function fileRequest(id: string, bytes?: Blob): Promise<Response> {
  let response: Response;
  if (import.meta.env.PROD) {
    const { homeFileRequest } = await import("./neon");
    response = await homeFileRequest(id, bytes);
  } else {
    const viewer = currentViewer();
    response = await fetch(`/api/files/${id}`, { method: bytes ? "PUT" : "GET", body: bytes, credentials: "same-origin", headers: viewer ? { "X-Commune-Viewer": viewer } : {} });
  }
  if (!response.ok) {
    const answer = await response.json().catch(() => null) as { error?: string } | null;
    throw new ApiError(answer?.error ?? "That file couldn’t be opened. Try again.", response.status);
  }
  return response;
}

/** One repair, as whoever it was passed to sees it. Once it is fixed there is no more of it than that. */
export type Job = { operator: string; to: string; title: string; version: number; today: string } & (
  | { status: "new" | "booked"; reference: string; building: string; detail: string; urgent: boolean; note: string | null; sentAt: string; bookedOn: string | null; bookedFrom: number | null; photo: boolean }
  | { status: "fixed"; fixedOn: string });
/** Asks for a job, its photo, or answers it. The link is the only key: nobody is signed in. */
export async function jobRequest(token: string, answer?: { version: number; fixed: true } | { version: number; on: string; from: number }): Promise<Job> {
  return (await askJob(token, answer && { method: "POST", body: JSON.stringify(answer) })).json() as Promise<Job>;
}
export const jobPhoto = async (token: string) => (await askJob(`${token}/photo`)).blob();
async function askJob(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = import.meta.env.PROD ? await (await import("./neon")).jobFetch(path, init)
      : await fetch(`/api/jobs/${path}`, { ...init, credentials: "same-origin", headers: init.body ? { "Content-Type": "application/json" } : {} });
  } catch (error) { throw error instanceof ApiError ? error : new ApiError("Commune couldn’t be reached. Check your connection and try again.", 0); }
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: string } | null;
    throw new ApiError(problem?.error ?? "That didn’t work. Try again.", response.status);
  }
  return response;
}

/** Sends one file and returns its id, to go with a repair, a certificate or a sign-up. */
export async function storeHomeFile(kind: "repair" | "certificate" | "document", file: Blob): Promise<string> {
  if (file.size > MAX_FILE) throw new Error("That file is over 8 MB. Choose a smaller one.");
  const id = await callOperator<string>("new_home_file", { p_kind: kind, p_content_type: file.type, p_size_bytes: file.size });
  await fileRequest(id, file);
  return id;
}

export async function openHomeFile(id: string): Promise<Blob> {
  return (await fileRequest(id)).blob();
}


