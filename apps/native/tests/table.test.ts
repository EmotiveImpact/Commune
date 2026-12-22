// @vitest-environment node
import { describe, expect, it } from "vitest";
import { appIds, appLink, changesFor, claimsFor, claimsFrom, liveUrl, tableBody, tableWords, type TableState } from "../src/lib/table";

const items = {
  lines: [
    { name: "Fish and chips", minor: 1550, group: 0, unit: 0, units: 2 },
    { name: "Fish and chips", minor: 1550, group: 0, unit: 1, units: 2 },
    { name: "Burger", minor: 1400, group: 1, unit: 0, units: 1 },
  ],
  extras: [{ kind: "service" as const, name: "Service", minor: 563 }],
};

function state(change: Partial<TableState> = {}): TableState {
  return {
    title: "The Crown", day: "2026-12-20", currency: "GBP", host: "Edem", hostId: "m:h",
    payWith: null, pay: {}, lines: items.lines, extras: items.extras, totalMinor: 5063, extrasBy: "what-they-had",
    claims: {}, people: [
      { id: "m:h", name: "Edem", member: true, paid: false },
      { id: "g:k", name: "Kofi", member: false, paid: false },
      { id: "m:m", name: "Mei", member: true, paid: false },
      { id: "g:k2", name: "Kofi", member: false, paid: false },
      { id: "g:t", name: "Theo", member: false, paid: false, added: true },
    ],
    lineShares: [], parts: {}, untaken: 3, offByMinor: 0, ready: false, closed: false,
    members: { "m:h": "user-edem", "m:m": "user-mei" },
    ...change,
  };
}

describe("the table, from the app", () => {
  it("sends a first name and a link to pay, never bank details", () => {
    const body = tableBody({
      title: "  The Crown ", day: "2026-12-20", currency: "GBP", hostName: "Edem Smith", hostId: "user-edem",
      payLinks: [
        { provider: "bank", handle: null, accountName: "E Smith", sortCode: "12-34-56", accountNumber: "12345678", preferred: true },
        { provider: "paypal", handle: "edemsmith", accountName: null, sortCode: null, accountNumber: null },
      ],
      items, totalMinor: 5063, extrasBy: "equally",
    });
    expect(body).toMatchObject({ title: "The Crown", host: { name: "Edem", member: "user-edem" }, pay: { provider: "paypal", handle: "edemsmith" }, extrasBy: "equally" });
    expect(JSON.stringify(body)).not.toMatch(/12345678|12-34-56/);
    expect(tableBody({ title: "", day: "2026-12-20", currency: "GBP", hostName: "Edem", hostId: "u", payLinks: null, items, totalMinor: 1, extrasBy: "equally" }).pay).toBeNull();
  });

  it("knows housemates by their Commune id, people put there from this phone by theirs, and everyone else by name", () => {
    expect(appIds(state(), { "g:t": "user-theo" })).toEqual({
      "m:h": "user-edem", "m:m": "user-mei", "g:t": "user-theo",
      "g:k": "guest:Kofi", "g:k2": "guest:Kofi 2",
    });
  });

  it("turns ticks into claims and back", () => {
    const at = state({ claims: { 0: ["g:k"], 2: ["m:h", "m:m", "g:nobody"] } });
    const ids = appIds(at, {});
    const claims = claimsFrom(at, ids);
    expect(claims).toEqual({ 0: ["guest:Kofi"], 2: ["user-edem", "user-mei"] });
    expect(claimsFor(claims, ids)).toEqual({ 0: ["g:k"], 2: ["m:h", "m:m"] });
  });

  it("sends only the lines that changed, and says who the table doesn't know yet", () => {
    const ids = appIds(state(), {});
    const before = { 0: ["guest:Kofi"], 2: ["user-edem"] };
    const after = { 0: ["guest:Kofi"], 1: ["user-mei", "user-jean"], 2: [] };
    expect(changesFor(before, after, 3, ids)).toEqual({
      sets: [{ line: 1, who: ["m:m"] }, { line: 2, who: [] }],
      missing: ["user-jean"],
    });
  });

  it("says how far the table has got", () => {
    expect(tableWords(state({ people: [state().people[0]] }))).toEqual({ joined: "Nobody has joined yet", togo: "3 items to go" });
    expect(tableWords(state({ people: state().people.slice(0, 3), untaken: 1 }))).toEqual({ joined: "Kofi and Mei have joined", togo: "1 item to go" });
    expect(tableWords(state({ untaken: 0 })).joined).toBe("Kofi, Mei and Kofi have joined");
    expect(tableWords(state({ untaken: 0, people: [...state().people, { id: "g:a", name: "Ama", member: false, paid: false }] })).joined).toBe("4 people have joined");
    expect(tableWords(state({ untaken: 0 })).togo).toBe("Everything’s picked");
    expect(tableWords(state({ untaken: 0, offByMinor: 5 })).togo).toBe("The items don’t add up to the total yet");
  });

  it("opens the same table in the app and live", () => {
    expect(appLink("abc")).toBe("commune://table/abc");
    expect(liveUrl("https://commune-table.example.workers.dev", "abc")).toBe("wss://commune-table.example.workers.dev/t/abc/live");
    expect(liveUrl("http://127.0.0.1:8787", "abc")).toBe("ws://127.0.0.1:8787/t/abc/live");
  });
});
