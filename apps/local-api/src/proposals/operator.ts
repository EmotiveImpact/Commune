// Server-side reference policy only. No public route, database or billing calls.
// Inputs below are verified server records, NEVER request claims. No sponsor
// actor belongs in public.commune_members because of their sponsorship.
type Operator = { kind: "operator"; organisation: string; staffId: string; active: boolean };
type Resident = { kind: "resident"; id: string };
export type Actor = Operator | Resident;
export type Sponsorship = {
  organisation: string;
  propertyRef: string; // opaque operator inventory code, never an address
  version: number;
  status: "provisioned" | "invited" | "active" | "ended";
  // Private invitation metadata. Never serialize a Sponsorship to a client.
  invite?: { to: string; expires: number };
};
export type Home = {
  leader: string;
  active: readonly string[];
  successor?: { to: string; expires: number };
};
type State = { sponsor: Sponsorship; home?: Home };


export function permits(actor: Actor, s: Sponsorship, operation: string): boolean {
  if (actor.kind !== "operator" || actor.active !== true || !actor.staffId || !actor.organisation
    || actor.organisation !== s.organisation || !s.propertyRef) return false;
  switch (operation) {
    case "billing":
    case "inventory": return ["provisioned", "invited", "active", "ended"].includes(s.status);
    case "invite": return s.status === "provisioned";
    case "cancelInvite": return s.status === "invited";
    case "end": return ["provisioned", "invited", "active"].includes(s.status);
    default: return false;
  }
}

export function inventory(actor: Actor, rows: readonly Sponsorship[]) {
  const properties = rows.filter(s => permits(actor, s, "inventory"))
    .map(s => ({ propertyRef: s.propertyRef, status: s.status }));
  return { properties, sponsored: properties.filter(p => p.status === "active").length };
}

export function provision(actor: Actor, propertyRef: string, existing: readonly Sponsorship[]): State | null {
  if (actor.kind !== "operator" || !/^P-[A-Z0-9]{4,12}$/.test(propertyRef)) return null;
  const sponsor: Sponsorship = { organisation: actor.organisation, propertyRef, version: 1, status: "provisioned" };
  if (!permits(actor, sponsor, "invite") || existing.some(s => s.organisation === actor.organisation
    && s.propertyRef === propertyRef && s.status !== "ended")) return null;
  return { sponsor };
}

type Action = { type: "invite" | "nominate"; to: string }
  | { type: "accept" | "decline" | "cancelInvite" | "end" | "acceptHandover" | "cancelHandover" | "detach" };
const week = 7 * 86400000;

// Returns private next state to the transaction, not the API caller. The server
// binds each invite to a single verified recipient and current version.
// Acceptance is a separate, explicit command after seeing the named sponsor.
export function transition(state: State, actor: Actor, action: Action, version: number, now: number): State | null {
  const { sponsor: s, home } = state;
  if (!Number.isFinite(now) || !Number.isSafeInteger(version) || version !== s.version) return null;
  const next = { ...s, version: version + 1 };
  if (actor.kind === "operator") {
    if (!permits(actor, s, action.type)) return null;
    if (action.type === "invite" && !home && action.to && actor.staffId !== action.to)
      return { sponsor: { ...next, status: "invited", invite: { to: action.to, expires: now + week } } };
    if (action.type === "cancelInvite" && !home)
      return { sponsor: { ...next, status: "provisioned", invite: undefined } };
    if (action.type === "end") return { sponsor: { ...next, status: "ended", invite: undefined }, home };
    return null;
  }
  if (actor.kind !== "resident" || !actor.id) return null;
  if (s.status === "invited" && !home && s.invite?.to === actor.id && now < s.invite.expires) {
    if (action.type === "decline") return { sponsor: { ...next, status: "provisioned", invite: undefined } };
    if (action.type === "accept") return {
      sponsor: { ...next, status: "active", invite: undefined },
      home: { leader: actor.id, active: [actor.id] },
    };
  }
  if (!home || !home.active.includes(actor.id) || !["active", "ended"].includes(s.status)) return null;
  if (action.type === "acceptHandover" && home.successor?.to === actor.id && now < home.successor.expires)
    return { sponsor: next, home: { ...home, leader: actor.id, successor: undefined } };
  if (actor.id !== home.leader) return null;
  if (action.type === "nominate" && action.to !== actor.id && home.active.includes(action.to))
    return { sponsor: next, home: { ...home, successor: { to: action.to, expires: now + week } } };
  if (action.type === "cancelHandover" && home.successor)
    return { sponsor: next, home: { ...home, successor: undefined } };
  if (action.type === "detach" && s.status === "active")
    return { sponsor: { ...next, status: "ended" }, home };
  return null;
}

type Tool = "overview" | "delegate" | "template" | "report" | "export";
export type Grant = {
  group: string;
  plan: string;
  optedIn: boolean;
  user: string;
  active: boolean;
  role: "admin" | "member";
  grants: readonly Tool[];
};

// Require an explicit per-user grant on each selected group. An admin must
// opt in too. Delegates cannot create further grants. Recheck at download.
export function collectiveAllowed(actor: Actor, rows: readonly Grant[], groups: readonly string[], tool: string) {
  if (actor.kind !== "resident" || !actor.id || !groups.length
    || !["overview", "delegate", "template", "report", "export"].includes(tool)) return false;
  return groups.every(group => {
    const matches = rows.filter(r => r.group === group && r.user === actor.id);
    const row = matches[0];
    return !!group && matches.length === 1 && row.active === true && row.plan === "collective"
      && row.optedIn === true && (row.role === "admin" || (row.role === "member" && tool !== "delegate"))
      && row.grants.some(permission => permission === tool);
  });
}
