// @vitest-environment node
import { expect, it } from "vitest";
import { changePlan, grow, proposals, usage, type Plan, type Pool } from "../src/proposals/pooled";
import { collectiveAllowed, inventory, permits, provision, transition, type Actor, type Grant } from "../../../apps/local-api/src/proposals/operator";

const members = (n: number) => Array.from({ length: n }, (_, i) => "member-" + i);
function account(plan: Plan, ...sizes: number[]): Pool {
  return { plan, revision: 1, groups: sizes.map((n, i) => ({ id: String(i), activeMemberIds: members(n) })) };
}
const join = { kind: "activate", groupId: "0", memberId: "new", expectedRevision: 1 } as const;

it.each([
  ["standard", 499, 1, 8], ["pro", 999, 3, 30], ["collective", 2999, 5, 100],
] as const)("uses monthly pence and two independent caps for %s", (plan, price, groups, places) => {
  expect(proposals[plan]).toMatchObject({ monthlyPence: price, groups, places });
  const last = grow(account(plan, places - 1), join);
  expect(last.ok && usage(last.next).places).toBe(places);
  expect(grow(account(plan, places), join)).toEqual({ ok: false, reason: "places" });
  expect(grow(account(plan, ...Array(groups).fill(1)), { ...join, kind: "create", groupId: "other" }))
    .toEqual({ ok: false, reason: "groups" });
});

it("counts the creating admin once per group and ignores unsent, pending or expired invitations", () => {
  const snapshot = { ...account("pro"), pending: ["a"], expired: ["b"], inactive: ["c"] };
  expect(usage(snapshot).places).toBe(0);
  const result = grow(snapshot, { ...join, kind: "create" });
  expect(result.ok && usage(result.next).places).toBe(1);
  expect(usage(account("pro", 20, 7, 3))).toEqual({ groups: 3, places: 30, overLimit: false });
  expect(usage({ ...account("pro"), groups: [{ id: "A", activeMemberIds: ["host", "host"] }] }).places).toBe(1);
  expect(grow(account("pro", 30), { ...join, memberId: "member-0" })).toMatchObject({ ok: true, changed: false });
  expect(grow(account("pro", 30), { ...join, groupId: "1", kind: "create" })).toEqual({ ok: false, reason: "places" });
});

it("rejects an outdated revision and rechecks capacity on retry across groups", () => {
  const pool = account("pro", 19, 10);
  const first = grow(pool, join);
  if (!first.ok) throw Error();
  const other = { ...join, memberId: "second", groupId: "1" };
  expect(grow(first.next, other)).toEqual({ ok: false, reason: "stale" });
  expect(grow(first.next, { ...other, expectedRevision: 2 })).toEqual({ ok: false, reason: "places" });
  expect(usage(pool).places).toBe(29);
});

it("preserves existing allocations on downgrade and refuses growth until resolved", () => {
  const pool = account("collective", 20, 20, 20, 20, 20);
  const down = changePlan(pool, "pro");
  expect(down.overLimit).toBe(true);
  expect(down.next.groups).toBe(pool.groups);
  expect(grow(down.next, { ...join, expectedRevision: 2 })).toEqual({ ok: false, reason: "over-limit" });
  expect(changePlan(down.next, "collective").overLimit).toBe(false);
  expect(() => usage({ ...pool, plan: "unknown" as Plan })).toThrow();
  expect(() => usage({ ...pool, groups: [pool.groups[0], pool.groups[0]] })).toThrow();
});

const office = { kind: "operator", staffId: "operator-a", organisation: "sponsor-a", active: true } as const;
const rival = { ...office, organisation: "sponsor-b" };
const lead: Actor = { kind: "resident", id: "first" };
const next: Actor = { kind: "resident", id: "second" };
const pending = provision(office, "P-HOME1", [])!;
const invited = transition(pending, office, { type: "invite", to: lead.id }, 1, 0)!;
const active = transition(invited, lead, { type: "accept" }, 2, 100)!;

it("scopes inventory and billing to the operator and projects no resident records", () => {
  expect(permits(office, active.sponsor, "billing")).toBe(true);
  expect(permits(rival, active.sponsor, "billing")).toBe(false);
  expect(permits({ ...office, active: false }, active.sponsor, "inventory")).toBe(false);
  expect(provision(rival, "12 Example Road", [])).toBeNull();
  expect(provision(office, "P-HOME1", [active.sponsor])).toBeNull();
  expect(provision(lead, "P-HOME2", [])).toBeNull();
  const extra = { ...active.sponsor, balances: [123], privateNotes: ["private"], home: active.home };
  expect(inventory(office, [extra, { ...extra, organisation: "sponsor-b" }])).toEqual({
    properties: [{ propertyRef: "P-HOME1", status: "active" }], sponsored: 1,
  });
  expect(JSON.stringify(inventory(office, [invited.sponsor]))).not.toContain(lead.id);
  expect(inventory(lead, [active.sponsor]).properties).toEqual([]);
});

it.each(["balances", "expenses", "tasks", "messages", "notes", "memberNames", "residentRecords",
  "interactions", "export", "report", "nominate", "impersonate", "unknown"])("never gives a payer %s", operation => {
  expect(permits(office, active.sponsor, operation)).toBe(false);
});

it("requires the named resident to accept and refuses replay, self-designation, expiry and revocation", () => {
  expect(invited.home).toBeUndefined();
  expect(transition(pending, office, { type: "invite", to: office.staffId }, 1, 0)).toBeNull();
  expect(transition(invited, office, { type: "accept" }, 2, 0)).toBeNull();
  expect(transition(invited, next, { type: "accept" }, 2, 0)).toBeNull();
  expect(transition(invited, lead, { type: "accept" }, 2, 7 * 86400000)).toBeNull();
  expect(transition(active, lead, { type: "accept" }, 2, 101)).toBeNull();
  const revoked = transition(invited, office, { type: "cancelInvite" }, 2, 10)!;
  expect(transition(revoked, lead, { type: "accept" }, 3, 12)).toBeNull();
  expect(transition(invited, lead, { type: "decline" }, 2, 0)?.sponsor.status).toBe("provisioned");
  expect(active.home).toEqual({ leader: lead.id, active: [lead.id] });
});

it("retains the household after sponsorship ends and requires two resident actions to hand over", () => {
  const shared = { ...active, home: { ...active.home!, active: [lead.id, next.id] } };
  expect(transition(shared, office, { type: "nominate", to: next.id }, 3, 200)).toBeNull();
  expect(transition(shared, rival, { type: "end" }, 3, 200)).toBeNull();
  expect(transition(shared, office, { type: "end" }, 3, 200)?.home).toBe(shared.home);
  const portable = transition(shared, lead, { type: "detach" }, 3, 200)!;
  expect(inventory(office, [portable.sponsor]).sponsored).toBe(0);
  const offered = transition(portable, lead, { type: "nominate", to: next.id }, 4, 201)!;
  expect(offered.home?.leader).toBe(lead.id);
  expect(transition(offered, lead, { type: "acceptHandover" }, 5, 202)).toBeNull();
  const revoked = transition(offered, lead, { type: "cancelHandover" }, 5, 202)!;
  expect(transition(revoked, next, { type: "acceptHandover" }, 6, 203)).toBeNull();
  const accepted = transition(offered, next, { type: "acceptHandover" }, 5, 202)!;
  expect(accepted.home).toEqual({ leader: next.id, active: shared.home.active });
  expect(transition(accepted, lead, { type: "nominate", to: lead.id }, 6, 203)).toBeNull();
});

it("checks every selected Collective group, permission and current membership independently", () => {
  const a: Grant = { group: "A", plan: "collective", optedIn: true, user: lead.id, active: true, role: "admin",
    grants: ["overview", "template", "export", "report", "delegate"] };
  const b = { ...a, group: "B", role: "member" } as const;
  for (const tool of a.grants) {
    expect(collectiveAllowed(lead, [a], ["A"], tool)).toBe(true);
    expect(collectiveAllowed(office, [a], ["A"], tool)).toBe(false);
    expect(collectiveAllowed(lead, [a], ["A", "B"], tool)).toBe(false);
    expect(collectiveAllowed(lead, [a, b], ["A", "B"], tool)).toBe(tool !== "delegate");
  }
  for (const change of [{ optedIn: false }, { active: false }, { user: "other" }, { plan: "pro" }, { grants: [] }])
    expect(collectiveAllowed(lead, [a, { ...b, ...change }], ["A", "B"], "export")).toBe(false);
  expect(collectiveAllowed(lead, [a], [], "report")).toBe(false);
  expect(collectiveAllowed(lead, [a], ["A"], "members")).toBe(false);
});
