/**
 * The sample build's plan, shared by the pretend store (src/billing.tsx) and
 * the sample data (demo.ts). Nothing here reaches a store or charges anyone.
 */
import { NO_PLAN, type PlanState } from "./plans";

let current: PlanState = NO_PLAN;
let weekUsed = false;

export const demoPlan = {
  get: () => current,
  set(next: PlanState) { current = next; if (next.inTrial || next.status !== "none") weekUsed = true; },
  weekUsed: () => weekUsed,
  restore(state: PlanState, used: boolean) { current = state; weekUsed = used; },
};
