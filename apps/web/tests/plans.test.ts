// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PLAN_PRICES } from "../../reminder-worker/src/planNotices";
import { PLAN_LIST, parseCommunePlan, parseHostRecord, pausedNotice, peopleLine, planCard, trialDayOf, webPurchaseUrl } from "../src/data/plans";

const host = (over: Record<string, unknown> = {}) => parseHostRecord({ plan: null, status: "none", endsAt: null, store: null, trialUsed: false, ...over });
const today = "2026-12-22";

describe("web plans", () => {
  it("offers the free week to a new host", () => {
    const card = planCard(host(), null, today);
    expect(card).toMatchObject({ canBuy: true, freeWeek: true, title: "One week free" });
  });

  it("offers no second free week", () => {
    expect(planCard(host({ trialUsed: true }), null, today)).toMatchObject({ canBuy: true, freeWeek: false });
    expect(planCard(host({ status: "lapsed", plan: "pro" }), null, today)).toMatchObject({ canBuy: true, freeWeek: false, title: "Plan ended" });
  });

  it("counts the days of the free week", () => {
    expect(trialDayOf("2026-12-29", today)).toBe(1);
    expect(trialDayOf("2026-12-23", today)).toBe(7);
    const card = planCard(host({ plan: "pro", status: "trial", endsAt: "2026-12-25T10:00:00Z", store: "APP_STORE" }), null, today);
    expect(card.title).toBe("Pro · day 5 of 7");
    expect(card.note).toContain("the App Store");
    expect(card.canBuy).toBe(false);
  });

  it("shows a member whose host pays", () => {
    const commune = parseCommunePlan({ hostName: "Maya", youAreHost: false, plan: "pro", status: "active", covered: true, people: 4, peopleUsed: null, peopleLimit: 30 });
    expect(planCard(host(), commune, today)).toMatchObject({ title: "Maya's Pro plan", canBuy: false });
    const ended = parseCommunePlan({ hostName: "Maya", youAreHost: false, plan: "pro", status: "lapsed", covered: false });
    expect(planCard(host(), ended, today).title).toBe("Maya's plan has ended");
  });

  it("holds one total of people for each plan", () => {
    expect(PLAN_LIST.map((p) => [p.id, p.communes, p.people])).toEqual([["standard", 1, 8], ["pro", 3, 30], ["collective", 5, 100]]);
  });

  it("charges what the email before the free week ends says", () => {
    expect(Object.entries(PLAN_PRICES).map(([id, [name, gbp]]) => [id, name, gbp])).toEqual(PLAN_LIST.map((p) => [p.id, p.name, p.gbp]));
  });

  it("shows how full the plan is to its host alone", () => {
    const raw = { hostName: "Maya", youAreHost: true, plan: "pro", status: "active", covered: true, people: 4, peopleUsed: 11, peopleLimit: 30 };
    expect(peopleLine(parseCommunePlan(raw), 4)).toBe("11 of 30 people");
    expect(peopleLine(parseCommunePlan({ ...raw, youAreHost: false, peopleUsed: null }), 4)).toBe("4 members");
    // A database without the shared total yet, an uncovered commune, and none open.
    expect(peopleLine(parseCommunePlan({ ...raw, peopleUsed: undefined, peopleLimit: 15 }), 4)).toBe("4 members");
    expect(peopleLine(parseCommunePlan({ ...raw, covered: false }), 1)).toBe("1 member");
    expect(peopleLine(null, 2)).toBe("2 members");
  });

  it("says why a commune is paused, and who can start it again", () => {
    const plan = (over: Record<string, unknown>) => parseCommunePlan({ hostName: "Maya", youAreHost: true, plan: "pro", status: "lapsed", covered: false, ...over });
    expect(pausedNotice(null)).toBeNull();
    // Switched off, a database before 0054, and a word this build doesn't know.
    for (const paused of [null, undefined, "later"]) expect(pausedNotice(plan({ paused }))).toBeNull();
    expect(pausedNotice(plan({ paused: "not_started" }))?.title).toBe("Pick a plan to get started");
    expect(pausedNotice(plan({ paused: "ended" }))?.title).toBe("Your plan has ended");
    expect(pausedNotice(plan({ paused: "over" }))?.line).toContain("covers 3 communes");
    expect(pausedNotice(plan({ paused: "over", plan: "standard" }))?.line).toContain("covers 1 commune,");
    expect(pausedNotice(plan({ paused: "ended", youAreHost: false }))?.line).toContain("Maya can start it again");
    expect(pausedNotice(plan({ paused: "not_started", youAreHost: false }))?.line).toContain("Maya needs to pick a plan");
  });

  it("asks nobody for a plan while a landlord pays, or while their payment is late", () => {
    const paid = parseCommunePlan({ hostName: "Maya", youAreHost: true, covered: true, people: 3, paidBy: { name: "Maple Housing", endsOn: "2027-01-31" } });
    expect(planCard(host({ status: "lapsed", plan: "pro" }), paid, today)).toMatchObject({ kicker: "Covered", title: "Maple Housing pays", canBuy: false });
    expect(planCard(host(), paid, today).lede).toContain("until 31 Jan");
    expect(pausedNotice(paid)).toBeNull();
    expect(pausedNotice({ ...paid, paused: "sponsor" })?.line).toContain("as soon as Maple Housing pays");
  });

  it("builds RevenueCat's payment link only from a pay.rev.cat link", () => {
    const links = { withFreeWeek: "https://pay.rev.cat/abc123", returning: "https://pay.rev.cat/def456/" };
    expect(webPurchaseUrl(links, "user/1", "a@b.co", "pro", true))
      .toBe("https://pay.rev.cat/abc123/user%2F1?package_id=%24rc_custom_pro_monthly&email=a%40b.co");
    expect(webPurchaseUrl(links, "u1", null, "standard", false)).toBe("https://pay.rev.cat/def456/u1?package_id=%24rc_custom_standard_monthly");
    expect(webPurchaseUrl({ withFreeWeek: "https://evil.example/abc" }, "u1", null, "pro", true)).toBeNull();
    // A host who used the free week never gets the free-week link.
    expect(webPurchaseUrl({ withFreeWeek: "https://pay.rev.cat/abc123" }, "u1", null, "pro", false)).toBeNull();
    expect(webPurchaseUrl({}, "u1", null, "pro", true)).toBeNull();
  });
});
