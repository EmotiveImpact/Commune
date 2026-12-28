import { addDays, longDate } from "./format";
import { planById, type PlanState } from "./plans";

/**
 * The notification two days before a free week becomes a paid month. The
 * phone keeps it and shows it itself, so it needs no server, and it comes
 * alongside the email (apps/reminder-worker/src/planNotices.ts) and the notice
 * under the bell (migration 0055).
 *
 * Null when there is nothing to say: no free week, one already cancelled, or
 * less than two days left. The store's sandbox weeks last minutes, so a
 * TestFlight purchase gets none.
 *
 * The phone can't know of a cancellation made in the store's own settings
 * until Commune is opened, so the words allow for one. Apple needs a day's
 * notice to cancel.
 */
export function planReminder(state: PlanState, price: string, now: Date): { at: Date; title: string; body: string } | null {
  if (state.status !== "trial" || !state.plan || !state.endsOn) return null;
  const [year, month, day] = addDays(state.endsOn, -2).split("-").map(Number);
  const at = new Date(year, month - 1, day, 10, 0, 0, 0);
  if (at <= now) return null;
  const cancelBy = state.store === "app_store" ? addDays(state.endsOn, -1) : state.endsOn;
  return {
    at,
    title: `Your free week ends on ${longDate(state.endsOn)}`,
    body: `Unless you’ve cancelled, ${planById(state.plan).name} carries on at ${price} a month. To pay nothing, cancel before ${longDate(cancelBy)}.`,
  };
}
