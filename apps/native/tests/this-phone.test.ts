// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({ default: {} }));
import { SAMPLE_WORLD, TIED_STORES, changeHands, settleWorld, someoneElse, worldOf } from "../src/lib/thisPhone";
import { readPrefs } from "../src/lib/prefsStore";

function phone(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return {
    kept,
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => { kept.set(key, value); },
    removeItem: async (key: string) => { kept.delete(key); },
  };
}
const live = worldOf({ authUrl: "https://auth.example/neondb/auth/" });
const used = () => phone({
  ...Object.fromEntries(TIED_STORES.map((key) => [key, "something"])),
  "commune.prefs.v1": JSON.stringify({ appearance: "dark", faceId: true, displayName: "Maya", photoUri: "file:///me.jpg", covers: { "demo-park": "bench" } }),
});

describe("what a phone remembers", () => {
  it("names the data a build shows", () => {
    expect(worldOf({})).toBe(SAMPLE_WORLD);
    expect(worldOf({ authUrl: " " })).toBe(SAMPLE_WORLD);
    expect(live).toBe("https://auth.example/neondb/auth");
    expect(worldOf({ api: "same-origin" })).toBe("same-origin");
  });

  it("leaves the sample communes behind on the first build with real accounts, and keeps the phone's own choices", async () => {
    const store = used();
    expect(await settleWorld(live, store)).toBe(true);
    for (const key of TIED_STORES) expect(store.kept.has(key)).toBe(false);
    const prefs = readPrefs(store.kept.get("commune.prefs.v1") ?? null);
    expect(prefs).toMatchObject({ appearance: "dark", faceId: true, displayName: null, photoUri: null, covers: {} });
  });

  it("changes nothing the next time the same build opens", async () => {
    const store = used();
    store.kept.set("commune.world.v1", live);
    const before = new Map(store.kept);
    expect(await settleWorld(live, store)).toBe(false);
    expect(store.kept).toEqual(before);
  });

  it("does the same on the way back to the sample data, and leaves an updated sample build alone", async () => {
    const back = used();
    back.kept.set("commune.world.v1", live);
    expect(await settleWorld(SAMPLE_WORLD, back)).toBe(true);
    expect(back.kept.has("commune.opening.v1")).toBe(false);
    const same = used();
    expect(await settleWorld(SAMPLE_WORLD, same)).toBe(false);
    expect(same.kept.has("commune.opening.v1")).toBe(true);
  });

  it("keeps a bill waiting to send through a visit to the sample build", async () => {
    const store = phone({ "commune.world.v1": live, "commune.outbox.v1": "a £32 bill" });
    await settleWorld(SAMPLE_WORLD, store);
    expect(store.kept.has("commune.outbox.v1")).toBe(false);
    store.kept.set("commune.outbox.v1", "a sample bill");
    await settleWorld(live, store);
    expect(store.kept.get("commune.outbox.v1")).toBe("a £32 bill");
  });

  it("puts one person's receipts aside for the next, and brings them back", async () => {
    const store = phone({ receipts: "Host's" });
    await changeHands(["receipts"], "host", "mate", store);
    expect(store.kept.has("receipts")).toBe(false);
    store.kept.set("receipts", "Mate's");
    await changeHands(["receipts"], "mate", "host", store);
    expect(store.kept.get("receipts")).toBe("Host's");
    // The last account was deleted, so the phone belongs to nobody.
    store.kept.delete("receipts");
    await changeHands(["receipts"], null, "mate", store);
    expect(store.kept.get("receipts")).toBe("Mate's");
    // Kept before accounts were noted: the first to sign in takes them.
    const old = phone({ receipts: "Mine" });
    await changeHands(["receipts"], null, "host", old);
    expect(old.kept.get("receipts")).toBe("Mine");
  });

  it("knows a second person on the same phone", () => {
    expect(someoneElse(null, "a")).toBe(false);
    expect(someoneElse("a", "a")).toBe(false);
    expect(someoneElse("a", "b")).toBe(true);
  });
});
