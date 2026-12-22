// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { FEATURES, noticeOn, screenOn } from "../src/features";
import { needsYou, type Commune, type Snapshot } from "../src/live/model";

// Funds and Templates are switched off in the app for now (Edem, 21 Dec 2026).
// Every other test runs with them on (tests/setup.ts); these run with them off.
const home: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const snapshot = (): Snapshot => ({
  commune: home, members: [{ userId: "me", name: "Maya Chen", role: "admin", active: true }],
  expenses: [], notes: [], operations: [], notifications: [], reminderTargets: [], recurringBills: [], splitTemplates: [],
  activityEvents: [], announcements: [], sentReminders: [],
  funds: [{ id: "boiler", name: "Boiler", targetMinor: 50000, createdBy: "me", archivedAt: null, commitments: [
    { id: "pledge-1", userId: "me", amountMinor: 10000, contributedMinor: 0, dueOn: "2026-10-05", cancelledAt: null, contributions: [] },
  ] }],
} as unknown as Snapshot);

describe("Funds and Templates switched off", () => {
  afterEach(() => { FEATURES.funds = true; FEATURES.templates = true; });

  it("leaves their screens out", () => {
    FEATURES.funds = false; FEATURES.templates = false;
    expect(screenOn("funds")).toBe(false);
    expect(screenOn("templates")).toBe(false);
    expect(screenOn("recurring")).toBe(true);
  });

  it("asks nobody to pay into a fund", () => {
    expect(needsYou(snapshot(), "me", "2026-10-09").actions.map((item) => item.kind)).toEqual(["pledge"]);
    FEATURES.funds = false;
    expect(needsYou(snapshot(), "me", "2026-10-09").actions).toEqual([]);
  });

  it("hides notices about pledges and keeps the rest", () => {
    FEATURES.funds = false;
    expect(["chase", "pledge-changed", "pledge-cancelled"].map(noticeOn)).toEqual([false, false, false]);
    expect(["nudge", "expense-voided"].map(noticeOn)).toEqual([true, true]);
  });
});
