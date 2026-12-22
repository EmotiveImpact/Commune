// @vitest-environment node
import { describe, expect, it } from "vitest";
import { billsToAdd, choresToStart, picked, SHARES, startChores, startingPicks } from "../src/opening/shares";
import { demoBackend } from "../src/lib/demo";
import { readOpening } from "../src/opening/store";

describe("what you pick while setting up", () => {
  it("asks each kind about its own things", () => {
    for (const kind of Object.keys(SHARES) as Array<keyof typeof SHARES>) {
      const start = startingPicks(kind);
      expect(start.money).toHaveLength(SHARES[kind].money.length);
      expect(picked(SHARES[kind].money, start.money).length).toBeGreaterThan(0);
    }
    const trip = SHARES["A trip"].money.map(([name]) => name);
    expect(trip).not.toContain("Council tax");
    expect(trip).toContain("Place to stay");
  });
  it("makes the picked chores weekly, open to anyone, from next week", async () => {
    expect(choresToStart(["Bins"], "2026-12-22")).toEqual([{ title: "Put the bins out", date: "2026-12-29", assigneeId: null, rotationIds: null, repeat: "weekly", notes: null }]);
    const demo = demoBackend(() => "2026-12-22");
    demo.startFresh?.("Sam");
    await demo.signIn("", "");
    const id = await demo.createCommune({ name: "14 Park Street", kind: "household", currency: "GBP" });
    await startChores(demo, id, ["Bins", "Cleaning"], "2026-12-22");
    const [commune] = await demo.communes();
    expect((await demo.snapshot(commune)).operations?.map((item) => item.title)).toEqual(["Put the bins out", "Do the cleaning"]);
  });
  it("lists a picked bill until one of that name is in", () => {
    expect(billsToAdd(["Rent", "Energy"], [{ title: " rent " }])).toEqual(["Energy"]);
    expect(billsToAdd([], [])).toEqual([]);
  });
  it("keeps the picked bills on the phone, and reads what older versions saved", () => {
    expect(readOpening(JSON.stringify({ done: true, bills: ["Rent", 4] })).bills).toEqual(["Rent"]);
    expect(readOpening(JSON.stringify({ done: true })).bills).toEqual([]);
  });
});
