// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEFAULT_NOTIFY, hourWords, notifySummary, readPrefs, shouldRelock } from "../src/lib/prefsStore";

describe("phone preferences", () => {
  it("keeps the old saved layout choice and fills in the rest", () => {
    const saved = readPrefs(JSON.stringify({ hubTabsAt: "bottom" }));
    expect(saved).toEqual({ hubTabsAt: "bottom", appearance: "match", faceId: false, lockAfter: 60, lockOffered: false, notify: DEFAULT_NOTIFY, alerts: { home: true, landlord: true }, alertsOffered: false, remindHour: 19, displayName: null, photoUri: null, covers: {} });
  });

  it("ignores values it does not understand", () => {
    const saved = readPrefs(JSON.stringify({ appearance: "sepia", faceId: "yes", notify: { due: false, junk: true } }));
    expect(saved.appearance).toBe("match");
    expect(saved.faceId).toBe(false);
    expect(saved.notify.due).toBe(false);
    expect(readPrefs("not json").hubTabsAt).toBe("top");
  });

  it("keeps a chosen reminder hour and name, and drops odd ones", () => {
    const saved = readPrefs(JSON.stringify({ remindHour: 20, displayName: "  Maya C  " }));
    expect(saved.remindHour).toBe(20);
    expect(saved.displayName).toBe("Maya C");
    expect(readPrefs(JSON.stringify({ remindHour: 3, displayName: "  " }))).toMatchObject({ remindHour: 19, displayName: null, photoUri: null, covers: {} });
    expect(hourWords(19)).toBe("7pm");
  });

  it("says how many notification kinds are on, as v7 did", () => {
    expect(notifySummary(DEFAULT_NOTIFY)).toBe("5 of 6 kinds on");
    expect(notifySummary({ ...DEFAULT_NOTIFY, expense: true })).toBe("All kinds on");
  });

  it("asks for Face ID again only after a minute away", () => {
    expect(shouldRelock(null, 1000)).toBe(false);
    expect(shouldRelock(0, 59_000)).toBe(false);
    expect(shouldRelock(0, 60_000)).toBe(true);
  });
  it("locks again after the time chosen in Settings", () => {
    expect(shouldRelock(5_000, 5_000, 0)).toBe(true);
    expect(shouldRelock(0, 299_000, 300)).toBe(false);
    expect(shouldRelock(0, 300_000, 300)).toBe(true);
    expect(shouldRelock(null, 900_000, 0)).toBe(false);
  });
  it("keeps the lock timing and whether Face ID was offered", () => {
    expect(readPrefs(null)).toMatchObject({ lockAfter: 60, lockOffered: false });
    expect(readPrefs(JSON.stringify({ lockAfter: 300, lockOffered: true }))).toMatchObject({ lockAfter: 300, lockOffered: true });
    expect(readPrefs(JSON.stringify({ lockAfter: 7, lockOffered: "yes" }))).toMatchObject({ lockAfter: 60, lockOffered: false });
  });
});
