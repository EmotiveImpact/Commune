// What the admin's database functions return (infra/neon/migrations/0062_admin.sql).

export type Role = "owner" | "support" | "checks" | "money" | "viewer";
export type Me = { id: string; name: string; role: Role | null; invitedAs: Role | null };

export type Town = { town: string; country: string; communes: number; people: number; homes: number; before: number; weeks: number[] };
export type District = { district: string; town: string; communes: number; people: number };
export type Overview = {
  today: string; communes: number; people: number; kinds: Partial<Record<"household" | "workspace" | "trip", number>>;
  /** Communes with no address, and communes in towns too small to name. */
  noPlace: number; smallPlaces: number; landlords: number; homes: number; before: number;
  /** A year and this week, oldest first. The last one is still going. */
  weeks: { start: string; communes: number; people: number; left: number }[];
  towns: Town[]; districts: District[];
  trips: { to: string; country: string; communes: number }[];
  routes: { from: string; to: string; communes: number }[];
};

export type WatchWeek = {
  start: string; started: number; billed: number; used: number; invited: number; accepted: number; settleDays: number | null;
  chased: number; bounced: number; errors: number;
};
export type Habit = "people" | "bill" | "chore" | "note" | "repeat";
export type Watch = {
  /** The last 26 complete weeks, oldest first. */
  weeks: WatchWeek[];
  habits: { habit: Habit; with: number; withStayed: number; without: number; withoutStayed: number }[];
  kept: { month: string; started: number; after: (number | null)[] }[];
  quiet: { communes: number; paying: number; towns: { town: string; communes: number }[] };
  carry: { communes: number; oneCarries: number };
  /** Day (1 is Monday), hour, how much happened. */
  hours: [number, number, number][];
};

export type PlanName = "standard" | "pro" | "collective";
export type Money = {
  plans: { plan: PlanName; status: "trial" | "active" | "ending" | "billing_issue" | "lapsed"; hosts: number }[];
  landlordMonths: { month: string; homes: number; totalMinor: number; paidMinor: number }[];
  hostsFailed: number;
  /** Null for a role that sees no names. */
  landlords: { id: string; name: string; failedAt: string | null; lastMinor: number | null; owesMinor: number }[] | null;
};

export type Found = { id: string; name: string; email: string; plan: PlanName | null; status: string | null; blocked: boolean };
export type Person = {
  id: string; name: string; email: string; confirmed: boolean; phone: boolean;
  plan: { plan: PlanName; status: string; store: string; endsAt: string | null } | null;
  refusedMail: { reason: "bounce" | "complaint"; at: string } | null;
  communes: { name: string; kind: string; host: boolean; since: string; people: number }[];
  mail: { kind: "reminder" | "invitation"; state: string; at: string }[];
};

export type Stage = "new" | "doing" | "waiting" | "done";
export type WorkKind = "landlord" | "payment" | "person" | "other";
export type Work = {
  id: string; kind: WorkKind; subject: string | null; title: string; detail: string; town: string | null; state: Stage; holder: string | null;
  dueAt: string | null; createdAt: string; doneAt: string | null; version: number; notes: { by: string; body: string; at: string }[];
};
export type Colleague = { id: string; name: string; role: Role; here: boolean | null };
export type Board = { work: Work[]; people: Colleague[] };

export type Health = {
  errors: { message: string | null; route: string | null; people: number; times: number; browsers: number; release: string | null; last: string }[];
  days: { day: string; errors: number; openMs: number | null }[];
  mail: { waiting: number; oldest: string | null; sentWeek: number; failedWeek: number; refused: { company: string; addresses: number }[] };
  databaseBytes: number;
};

export type SwitchName = "remind" | "limits" | "pause";
export type Switches = { remind: boolean; limits: boolean; pauseFrom: string | null; hosts: number };

export type AreaState = "watching" | "next" | "paused";
export type LocalArea = { district: string; town: string; communes: number; people: number; active: number; state: AreaState | null; note: string | null };

export type Team = {
  team: { id: string; name: string; email: string; role: Role; addedAt: string; seenAt: string | null; holds: number }[];
  invites: { id: string; email: string; role: Role; expiresAt: string }[];
  log: { at: string; by: string; action: string; subject: string | null; detail: string | null }[];
};

/** A landlord as the landlord functions give one to an approver (0057). */
export type Check = {
  id: string; name: string; kind: "agent" | "landlord" | "company"; status: "checking" | "approved" | "refused" | "closed"; version: number;
  companyNumber: string | null; redressScheme: "tpo" | "prs" | null; redressNumber: string | null; documentId: string | null;
  person: string | null; email: string | null; sentAt: string; decidedAt: string | null; note: string | null; homes: number; homesOn: number;
};
