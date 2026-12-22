// @vitest-environment node
import { describe, expect, it } from "vitest";
import { doneFor, withWhom } from "../src/data/standing";
import type { Commune, Snapshot } from "../src/live/model";

// Profile says what you have done for your housemates, and who they are, as the phone app does.
describe("Profile's record", () => {
  const commune: Commune = { id: "house-1", name: "14 Park Street", kind: "household", currency: "GBP", role: "admin", address: "" };
  const expense = (id: string, paidByUserId: string, settledMinor: number, voidedAt: string | null = null) => ({
    id, title: id, amountMinor: 2000, paidByUserId, dueOn: null, createdAt: "2026-11-03T09:00:00Z", voidedAt,
    shares: [{ id: `${id}-a`, userId: "me", amountMinor: 1000, settledMinor }, { id: `${id}-b`, userId: "sam", amountMinor: 1000, settledMinor: 0 }],
  });
  const event = (id: string, actorId: string, description: string) => ({ id, kind: "operations", actorId, description, createdAt: "2026-11-03T09:00:00Z" }) as unknown as NonNullable<Snapshot["activityEvents"]>[number];
  const member = (userId: string, name: string, active = true) => ({ userId, name, role: "member" as const, active });
  const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
    commune, members: [member("me", "Maya Chen"), member("sam", "Sam Okafor")], expenses: [], operations: [], funds: [], notifications: [], reminderTargets: [], ...overrides,
  });

  it("counts bills you added, bills you paid back in full and chores you finished, never what you owe", () => {
    const record = doneFor([snapshot({
      expenses: [expense("mine", "me", 1000), expense("mine-voided", "me", 1000, "2026-11-06T09:00:00Z"), expense("paid-back", "sam", 1000), expense("part-paid", "sam", 400)],
      activityEvents: [event("1", "me", "Task completed"), event("2", "me", "Task completed"), event("3", "me", "Completion undone"), event("4", "sam", "Task completed")],
    })], "me");
    expect(record).toEqual({ billsAdded: 1, paidBack: 1, choresDone: 1 });
  });

  it("adds up every commune", () => {
    const one = snapshot({ expenses: [expense("mine", "me", 1000)] });
    expect(doneFor([one, one], "me").billsAdded).toBe(2);
  });

  it("names up to three housemates once each, then counts the rest", () => {
    expect(withWhom([snapshot({ members: [member("me", "Maya Chen")] })], "me")).toBe("Just you so far");
    expect(withWhom([snapshot(), snapshot()], "me")).toBe("With Sam");
    const many = ["Jean Phil", "Mei Lin", "Theo Park", "Ama Boateng"].map((name, index) => member(`m${index}`, name));
    expect(withWhom([snapshot({ members: many })], "me")).toMatch(/^With Jean.*, Mei and two others$/);
    // Someone who has left is not who you live with.
    expect(withWhom([snapshot({ members: [member("me", "Maya Chen"), member("sam", "Sam Okafor", false)] })], "me")).toBe("Just you so far");
  });
});
