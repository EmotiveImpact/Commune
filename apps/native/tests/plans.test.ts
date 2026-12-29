// @vitest-environment node
import { describe, expect, it } from "vitest";
import { covers, fits, offeringFor, parseCommunePlan, parseHostRecord, pausedNotice, planFromEntitlements, planSummary, trialDayOf, dayMonth } from "../src/lib/plans";

const ent = (identifier: string, over: Record<string, unknown> = {}) => ({
  identifier, isActive: true, willRenew: true, periodType: "NORMAL", expirationDate: "2027-01-21T10:00:00Z", store: "APP_STORE", billingIssueDetectedAt: null, ...over,
});

describe("plan state from the store", () => {
  it("has no plan before anything is bought", () => {
    expect(planFromEntitlements({})).toMatchObject({ status: "none", plan: null });
  });
  it("reads the free week", () => {
    const s = planFromEntitlements({ standard: ent("standard", { periodType: "TRIAL", expirationDate: "2026-12-28T16:00:00Z" }) });
    expect(s).toEqual({ status: "trial", plan: "standard", endsOn: "2026-12-28", inTrial: true, store: "app_store" });
    expect(trialDayOf(s, "2026-12-21")).toBe(1);
    expect(trialDayOf(s, "2026-12-27")).toBe(7);
    expect(trialDayOf(s, "2026-12-29")).toBeNull();
  });
  it("picks the best active plan", () => {
    const s = planFromEntitlements({ standard: ent("standard"), pro: ent("pro"), collective: ent("collective", { isActive: false }) });
    expect(s.plan).toBe("pro");
    expect(s.status).toBe("active");
  });
  it("tells ending, payment trouble and ended apart", () => {
    expect(planFromEntitlements({ pro: ent("pro", { willRenew: false }) }).status).toBe("ending");
    expect(planFromEntitlements({ pro: ent("pro", { billingIssueDetectedAt: "2026-12-20T00:00:00Z" }) }).status).toBe("billing_issue");
    const lapsed = planFromEntitlements({ pro: ent("pro", { isActive: false, expirationDate: "2026-11-01T00:00:00Z" }) });
    expect(lapsed).toMatchObject({ status: "lapsed", plan: "pro", endsOn: "2026-11-01" });
    expect(covers(lapsed)).toBe(false);
  });
  it("ignores other apps' entitlements", () => {
    expect(planFromEntitlements({ premium: ent("premium") }).status).toBe("none");
  });
  it("says it in a few words", () => {
    expect(planSummary(planFromEntitlements({ pro: ent("pro") }), dayMonth)).toBe("Pro · renews 21 January");
    expect(planSummary(planFromEntitlements({}), dayMonth)).toBe("No plan yet");
  });
});

describe("one free week per host", () => {
  it("shows the plans without a week once it is used, when the store has them", () => {
    expect(offeringFor(false, ["default", "returning"])).toBe("default");
    expect(offeringFor(true, ["default", "returning"])).toBe("returning");
    expect(offeringFor(true, ["default"])).toBe("default");
    expect(offeringFor(false, [])).toBeNull();
  });
  it("reads Commune's own records", () => {
    expect(parseHostRecord({ plan: "pro", status: "trial", endsAt: "2026-12-28T16:00:00+00:00", trialUsed: true }))
      .toEqual({ plan: "pro", status: "trial", endsOn: "2026-12-28", trialUsed: true });
    expect(parseHostRecord(null)).toEqual({ plan: null, status: "none", endsOn: null, trialUsed: false });
    expect(parseCommunePlan({ hostName: "Maya", youAreHost: false, plan: "standard", status: "active", covered: true, people: 4, peopleLimit: 8 }))
      .toMatchObject({ hostName: "Maya", covered: true, people: 4, peopleUsed: null, peopleLimit: 8 });
    expect(parseCommunePlan({ hostName: "Maya", youAreHost: true, plan: "pro", status: "active", covered: true, people: 4, peopleUsed: 11, peopleLimit: 30 }))
      .toMatchObject({ people: 4, peopleUsed: 11, peopleLimit: 30 });
  });
  it("says why a commune is paused, and who can start it again", () => {
    const plan = (over: Record<string, unknown>) => parseCommunePlan({ hostName: "Maya", youAreHost: true, plan: "standard", status: "lapsed", covered: false, ...over });
    for (const paused of [null, undefined, "later"]) expect(pausedNotice(plan({ paused }))).toBeNull();
    expect(pausedNotice(plan({ paused: "not_started" }))?.title).toBe("Pick a plan to get started");
    expect(pausedNotice(plan({ paused: "ended" }))?.title).toBe("Your plan has ended");
    expect(pausedNotice(plan({ paused: "over" }))?.line).toContain("covers 1 commune,");
    expect(pausedNotice(plan({ paused: "ended", youAreHost: false }))?.line).toContain("Maya can start it again");
  });
  it("knows what each plan holds", () => {
    expect(fits("standard", { communes: 1, people: 8 })).toBe(true);
    expect(fits("standard", { people: 9 })).toBe(false);
    expect(fits("pro", { communes: 3, people: 30 })).toBe(true);
    expect(fits("pro", { communes: 3, people: 31 })).toBe(false);
    expect(fits("collective", { communes: 5, people: 100 })).toBe(true);
    expect(fits("collective", { communes: 6 })).toBe(false);
    expect(fits(null, { people: 1 })).toBe(false);
  });
});
