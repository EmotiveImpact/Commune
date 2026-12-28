// Review model only. Not exported by the production core barrel.
// Monthly UK proposals in pence. Never pass these to a payment provider.
export const proposals = {
  standard:   { name: "Standard",   monthlyPence: 499,  groups: 1, places: 8 },
  pro:        { name: "Pro",        monthlyPence: 999,  groups: 3, places: 30 },
  collective: { name: "Collective", monthlyPence: 2999, groups: 5, places: 100 },
} as const;

export type Plan = keyof typeof proposals;
export type Pool = {
  plan: Plan;
  revision: number;
  // Server snapshot for ONE consumer subscription. Do not include invitations,
  // unrelated groups the host joined, sponsored homes or closed allocations.
  groups: readonly { id: string; activeMemberIds: readonly string[] }[];
};

export function usage(pool: Pool) {
  const limit = Object.hasOwn(proposals, pool.plan) ? proposals[pool.plan] : null;
  if (!limit || !Number.isSafeInteger(pool.revision) || pool.revision < 0) throw Error("Invalid pool");
  const ids = new Set<string>();
  let places = 0;
  for (const group of pool.groups) {
    if (!group.id || ids.has(group.id) || group.activeMemberIds.some(id => !id)) throw Error("Invalid group");
    ids.add(group.id);
    places += new Set(group.activeMemberIds).size;
  }
  const groups = ids.size;
  return { groups, places, overLimit: groups > limit.groups || places > limit.places };
}

type Growth = {
  // A successful new group includes its first active admin in the same write.
  kind: "create" | "activate";
  groupId: string;
  memberId: string;
  expectedRevision: number;
};
type Result = { ok: true; next: Pool; changed: boolean }
  | { ok: false; reason: "stale" | "invalid" | "groups" | "places" | "over-limit" };

// Capacity decision only, AFTER authentication, invite and group authorization.
// Compare-and-swap next.revision in the transaction that writes the membership.
// An idempotent request replay is looked up before this decision.
export function grow(pool: Pool, action: Growth): Result {
  if (action.expectedRevision !== pool.revision) return { ok: false, reason: "stale" };
  if (!action.memberId || !action.groupId || !["create", "activate"].includes(action.kind))
    return { ok: false, reason: "invalid" };
  const used = usage(pool);
  const target = pool.groups.find(g => g.id === action.groupId);
  if ((action.kind === "create") === Boolean(target)) return { ok: false, reason: "invalid" };
  if (target?.activeMemberIds.includes(action.memberId)) return { ok: true, next: pool, changed: false };
  if (used.overLimit) return { ok: false, reason: "over-limit" };
  const limits = proposals[pool.plan];
  if (!target && used.groups >= limits.groups) return { ok: false, reason: "groups" };
  if (used.places >= limits.places) return { ok: false, reason: "places" };
  const groups = target
    ? pool.groups.map(g => g === target ? { ...g, activeMemberIds: [...g.activeMemberIds, action.memberId] } : g)
    : [...pool.groups, { id: action.groupId, activeMemberIds: [action.memberId] }];
  return { ok: true, next: { ...pool, revision: pool.revision + 1, groups }, changed: true };
}

// Compute the impact without mutating membership, access or historical data.
export function changePlan(pool: Pool, plan: Plan) {
  const next = { ...pool, plan, revision: pool.revision + 1 };
  return { next, ...usage(next) };
}
