import { describe, expect, it } from "vitest";
import { alertTarget, wantedAlerts } from "../src/lib/phoneAlerts";
import { readPrefs } from "../src/lib/prefsStore";

describe("alerts on a phone", () => {
  it("registers a phone only for what can reach its owner", () => {
    expect(wantedAlerts({ home: true, landlord: true }, { home: false, landlord: false })).toEqual([]);
    expect(wantedAlerts({ home: true, landlord: true }, { home: true, landlord: false })).toEqual(["home"]);
    expect(wantedAlerts({ home: false, landlord: true }, { home: true, landlord: true })).toEqual(["landlord"]);
  });

  it("opens only the pages alerts are about", () => {
    expect(alertTarget({ open: "/your-home", communeId: "c1" })).toEqual({ page: "/your-home", communeId: "c1" });
    expect(alertTarget({ open: "/landlord/repairs" })).toEqual({ page: "/landlord/repairs", communeId: null });
    for (const data of [null, undefined, {}, { open: "/plan" }, { open: "https://elsewhere.test" }, { open: 3 }]) expect(alertTarget(data)).toBeNull();
  });

  it("keeps what was chosen, and starts with both wanted and nothing offered", () => {
    expect(readPrefs(null)).toMatchObject({ alerts: { home: true, landlord: true }, alertsOffered: false });
    expect(readPrefs(JSON.stringify({ alerts: { home: false, landlord: "yes" }, alertsOffered: true }))).toMatchObject({ alerts: { home: false, landlord: true }, alertsOffered: true });
  });
});
