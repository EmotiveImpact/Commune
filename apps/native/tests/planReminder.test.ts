import { describe, expect, it } from "vitest";
import { planReminder } from "../src/lib/planReminder";
import { NO_PLAN, type PlanState } from "../src/lib/plans";

const week: PlanState = { status: "trial", plan: "standard", endsOn: "2027-02-08", inTrial: true, store: "app_store" };
const start = new Date(2027, 1, 1, 15, 30);

describe("the notification before the free week ends", () => {
  it("comes at ten in the morning two days before, with the store's price and Apple's day of notice", () => {
    expect(planReminder(week, "£4.99", start)).toEqual({
      at: new Date(2027, 1, 6, 10, 0),
      title: "Your free week ends on Monday 8 February",
      body: "Unless you’ve cancelled, Standard carries on at £4.99 a month. To pay nothing, cancel before Sunday 7 February.",
    });
  });
  it("gives Google Play and the web until the day itself, in the buyer's own currency", () => {
    expect(planReminder({ ...week, plan: "pro", store: "play_store" }, "€11.99", start)?.body)
      .toBe("Unless you’ve cancelled, Pro carries on at €11.99 a month. To pay nothing, cancel before Monday 8 February.");
  });
  it("says nothing once cancelled, paying, over, or with no plan", () => {
    for (const status of ["ending", "active", "billing_issue", "lapsed"] as const) expect(planReminder({ ...week, status }, "£4.99", start)).toBeNull();
    expect(planReminder(NO_PLAN, "£4.99", start)).toBeNull();
  });
  it("says nothing late, or for a test purchase that lasts minutes", () => {
    expect(planReminder(week, "£4.99", new Date(2027, 1, 6, 10, 0))).toBeNull();
    expect(planReminder({ ...week, endsOn: "2027-02-01" }, "£4.99", start)).toBeNull();
  });
});
