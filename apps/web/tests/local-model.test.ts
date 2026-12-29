// @vitest-environment node
import { expect, it } from "vitest";
import { match, myReservation } from "../../../packages/core/src/local/match";
import { barber, decide, initialIdea, nearby, providerScenario, propose, reviewOf, suggestions } from "../src/local/model";
import { PATH_SCREEN } from "../src/data/household";

const now = Date.parse("2030-09-08T01:00:00Z");
it("excludes the preview from unflagged direct navigation", () => {
  expect(PATH_SCREEN["/local"]).toBeUndefined();
});
it("returns areas only, with no address lookup or precise location", () => {
  expect(suggestions("se2")).toEqual(["Herne Hill"]);
  expect(suggestions("10 Sample Street")).toEqual([]);
  expect(nearby({ area: "Brixton", radius: 0.5 }, "Herne Hill")).toBe(false);
  expect(nearby({ area: "Brixton", radius: 1 }, "Herne Hill")).toBe(true);
});
it("checks price and capacity, invalidates a stale review, locks a confirmed reservation", () => {
  const agg = barber(now);
  const save = (maxPriceMinor: number, time: number) =>
    decide(agg, { type: "save", terms: { maxPriceMinor, windowIds: ["time-" + time] } }, now);
  expect(reviewOf(save(1799, 7), now)).toBeNull();
  expect(reviewOf(save(1800, 2), now)).toBeNull();
  const saved = save(1800, 7);
  expect(match(agg, now).matched).toBe(7);
  expect(match(saved, now).matched).toBe(8);
  const confirm = { type: "confirm", review: reviewOf(saved, now)! } as const;
  const changed = { ...saved, offer: { ...saved.offer!, version: 2 } };
  expect(decide(changed, confirm, now)).toBe(changed);
  expect(decide(saved, confirm, Date.parse(saved.offer!.closesAt) + 1)).toBe(saved);
  const withdrawn = decide(saved, { type: "withdraw" }, now);
  expect(decide(withdrawn, confirm, now)).toBe(withdrawn);
  const confirmed = decide(saved, confirm, now);
  expect(myReservation(confirmed)).toBeTruthy();
  expect(decide(confirmed, confirm, now)).toBe(confirmed);
  expect(decide(confirmed, { type: "withdraw" }, now)).toBe(confirmed);
});
it("rejects a past deadline and impossible capacity before creating a plan", () => {
  const idea = { ...initialIdea("want", "Stockwell", now), what: "a picnic" };
  expect(typeof propose({ ...idea, date: "2021-10-10" }, now)).toBe("string");
  expect(typeof propose({ ...idea, max: 2 }, now)).toBe("string");
  expect(propose({ ...idea, exchange: "split", amount: "5" }, now)).toMatchObject({ pay: { priceMinor: 125 } });
});

it("recalculates capacity and price before someone saves, then freezes the provider terms", () => {
  const opening = barber(now);
  const expanded = providerScenario(opening, 1800, 2, now);
  const saved = decide(expanded, { type: "save", terms: { windowIds: ["time-2"], maxPriceMinor: 1800 } }, now);
  expect(match(saved, now).matched).toBe(8);
  expect(providerScenario(saved, 1500, 1, now)).toBe(saved);
  expect(match(providerScenario(opening, 2000, 1, now), now).matched).toBe(0);
});
