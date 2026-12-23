// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({ default: {} }));
import { SAMPLE_WORLD, TIED_STORES, settleWorld, someoneElse, worldOf } from "../src/lib/thisPhone";
import { readPrefs } from "../src/lib/prefsStore";

function phone(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return {
    kept,
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => { kept.set(key, value); },
    multiRemove: async (keys: readonly string[]) => { for (const key of keys) kept.delete(key); },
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

  it("knows a second person on the same phone", () => {
    expect(someoneElse(null, "a")).toBe(false);
    expect(someoneElse("a", "a")).toBe(false);
    expect(someoneElse("a", "b")).toBe(true);
  });
});
