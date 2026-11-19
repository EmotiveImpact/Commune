// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hubFromSnapshot, type Commune, type Snapshot } from "../src/live/model";
import type { OperationItem } from "../src/data/operations";

// Profile's "At a glance" row reads two counts from each commune's summary, as the phone app counts them.
describe("Profile at a glance", () => {
  const commune: Commune = { id: "house-1", name: "14 Park Street", kind: "household", currency: "GBP", role: "admin", address: "" };
  const viewer = { id: "me", name: "Maya Chen", email: "maya@example.com", emailVerified: true };
  const share = (id: string, userId: string) => ({ id, userId, amountMinor: 1000, settledMinor: userId === "me" ? 1000 : 0 });
  const expense = (id: string, paidByUserId: string, createdAt: string, voidedAt: string | null = null) => ({
    id, title: id, amountMinor: 2000, paidByUserId, dueOn: null, createdAt, voidedAt, shares: [share(`${id}-a`, "me"), share(`${id}-b`, "sam")],
  });
  const task = (id: string, assigneeId: string | null, status: "open" | "done", kind: "task" | "event" = "task") => ({
    id, kind, category: "chore", title: id, date: "2026-11-25", allDay: true, assigneeId, status, repeat: "none", version: 1,
  }) as unknown as OperationItem;
  const snapshot: Snapshot = {
    commune,
    members: [{ userId: "me", name: "Maya Chen", role: "admin" }, { userId: "sam", name: "Sam Okafor", role: "member" }],
    expenses: [
      expense("this-month-mine", "me", "2026-11-03T09:00:00Z"),
      expense("this-month-mine-too", "me", "2026-11-18T09:00:00Z"),
      expense("last-month-mine", "me", "2026-10-30T09:00:00Z"),
      expense("this-month-sams", "sam", "2026-11-04T09:00:00Z"),
      expense("this-month-voided", "me", "2026-11-05T09:00:00Z", "2026-11-06T09:00:00Z"),
    ],
    operations: [task("bins", "me", "open"), task("stairs", "me", "open"), task("done-already", "me", "done"), task("sams", "sam", "open"), task("nobody", null, "open"), task("party", "me", "open", "event")],
    funds: [], notifications: [], reminderTargets: [],
  };

  it("counts the bills you paid that were added this month, leaving out voided ones and other months", () => {
    expect(hubFromSnapshot(snapshot, viewer, undefined, "2026-11-19").glance?.billsAdded).toBe(2);
    expect(hubFromSnapshot(snapshot, viewer, undefined, "2026-10-31").glance?.billsAdded).toBe(1);
  });

  it("counts every open chore that is on you, whatever its date", () => {
    expect(hubFromSnapshot(snapshot, viewer, undefined, "2026-11-19").glance?.choresOnYou).toBe(2);
  });
});
