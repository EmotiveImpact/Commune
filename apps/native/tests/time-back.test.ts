// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hoursOf, inWorkingTime, shortTime, timeBack } from "../src/lib/timeBack";

describe("time back", () => {
  it("adds up a four-person house with the usual bills and two rotas", () => {
    const t = timeBack({ bills: ["Rent", "Energy", "Internet", "Council tax"], chores: 2, people: 4 });
    // 46 bills a year: 4 min each to split, 3 others x 1.5 min to check, 3 x 0.41 x 2 x 3 min asking again.
    expect(t.split).toBe(184);
    expect(t.check).toBe(207);
    expect(t.ask).toBe(339);
    expect(t.chores).toBe(208);
    expect(t.total).toBe(938);
    expect(hoursOf(t.total)).toBe(16);
  });
  it("grows with each person and each bill", () => {
    const two = timeBack({ bills: ["Rent"], chores: 0, people: 2 }).total;
    const six = timeBack({ bills: ["Rent"], chores: 0, people: 6 }).total;
    const weekly = timeBack({ bills: ["Food shop"], chores: 0, people: 2 }).total;
    expect(six).toBeGreaterThan(two);
    expect(weekly).toBeGreaterThan(two);
  });
  it("has nothing to give back when nothing is shared or nobody else is there", () => {
    expect(timeBack({ bills: [], chores: 0, people: 4 }).total).toBe(0);
    expect(timeBack({ bills: ["Rent"], chores: 0, people: 1 }).ask).toBe(0);
    expect(hoursOf(0)).toBe(0);
    expect(hoursOf(20)).toBe(1);
  });
  it("says it in plain time", () => {
    expect(shortTime(45)).toBe("45 min");
    expect(shortTime(120)).toBe("2 h");
    expect(shortTime(339)).toBe("5 h 39 min");
    expect(inWorkingTime(5)).toBeNull();
    expect(inWorkingTime(8)).toBe("About a working day");
    expect(inWorkingTime(16)).toBe("About two working days");
    expect(inWorkingTime(39)).toBe("About a working week");
    expect(inWorkingTime(44)).toBe("About a working week");
    expect(inWorkingTime(58)).toBe("About one and a half working weeks");
    expect(inWorkingTime(78)).toBe("About two working weeks");
  });
});
