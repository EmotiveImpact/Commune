// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addDays, can, comingUp, dayOf, daysFrom, dueTag, homeLine, homeTag, logLine, longDay, needs, nextReference, readHomes, repairTag, slot } from "../src/operators/logic";
import type { OperatorAccount, OperatorHome, OperatorWork } from "../src/live/operators";

const today = "2026-12-28";
const home = (over: Partial<OperatorHome> = {}): OperatorHome => ({
  id: "a", reference: "P-1201", building: "North block", state: "on", since: today, endsOn: null, movingOn: null, invite: null, nextSaidYes: false, people: ["Priya"], ...over,
});
const account = (homes: OperatorHome[], role: OperatorAccount["me"]["role"] = "owner"): OperatorAccount => ({
  today, operator: { id: "o", name: "Maple", kind: "agent", status: "approved", note: null }, me: { id: "m", name: "Anna", role }, team: [], teamInvites: [], homes, log: [],
});
const repair = (over = {}): OperatorWork["repairs"][number] => ({
  id: "r", homeId: "a", title: "Boiler", detail: "", urgent: false, fileId: null, sentAt: "2026-12-28T09:00:00Z", status: "new", bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 1, ...over,
});
const work = (over: Partial<OperatorWork> = {}): OperatorWork => ({ repairs: [], visits: [], notices: [], certificates: [], packs: {}, ...over });

describe("days", () => {
  it("are counted and written the same whatever the device's time zone", () => {
    expect(daysFrom(today, "2027-01-04")).toBe(7);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(longDay("2027-01-05")).toBe("Tuesday 5 January");
    // Half past midnight in London in summer is still the evening before in UTC.
    expect(dayOf("2026-07-01T23:30:00Z")).toBe("2026-07-02");
    expect([slot(8), slot(10), slot(11), slot(18)]).toEqual(["8am to 10am", "10am to 12pm", "11am to 1pm", "6pm to 8pm"]);
  });
});

describe("states", () => {
  it("never say whether an invitation was turned down or ran out", () => {
    expect(homeTag(home({ state: "back" }), today)[1]).toBe("Not accepted");
    expect(logLine({ at: today, kind: "home_no", home: "P-1201", detail: null, by: null, new: true })).toBe("P-1201’s invitation wasn’t accepted");
  });
  it("are red only when something is late", () => {
    expect(dueTag("2026-12-23", today)).toEqual(["re", "5 days late"]);
    expect(dueTag(today, today)).toEqual(["am", "Runs out today"]);
    expect(dueTag("2027-02-26", today)[0]).toBe("am");
    expect(dueTag("2027-02-27", today)[0]).toBe("ok");
    expect(repairTag(repair({ urgent: true }), today)).toEqual(["am", "Can’t wait"]);
    expect(repairTag(repair({ status: "booked", bookedOn: "2026-12-27", bookedFrom: 9 }), today)).toEqual(["re", "1 day late"]);
  });
  it("show the people who live there, or say that nobody is marked", () => {
    expect(homeLine(home({ people: ["Priya", "Tom"] }), work(), today)).toBe("2 people live here");
    expect(homeLine(home({ people: [] }), work(), today)).toBe("Nobody marked as living here");
    expect(homeLine(home({ people: null }), null, today)).toBe("Run by its residents");
    expect(homeLine(home(), work({ repairs: [repair(), repair({ id: "s", status: "fixed" })] }), today)).toBe("1 repair open");
  });
});

describe("what needs someone", () => {
  const busy = work({
    repairs: [repair(), repair({ id: "u", title: "No heating", urgent: true })],
    certificates: [{ homeId: "a", kind: "gas", checkedOn: "2025-12-23", dueOn: "2026-12-23", fileId: "f" }, { homeId: "a", kind: "electrics", checkedOn: "2022-02-01", dueOn: "2027-02-01", fileId: "g" }],
    visits: [{ homeId: "a", id: "v", why: "Gas", on: "2027-01-02", from: 9, status: "other", otherOn: "2027-01-04", otherFrom: 13, version: 2 }],
  });
  it("starts with what can’t wait", () => {
    expect(needs(account([home()]), busy).map((need) => need.key)).toEqual(["repair-u", "repair-r", "certificate-a-gas", "visit-v"]);
  });
  it("leaves out what the role can’t act on", () => {
    expect(needs(account([home()], "homes"), busy).map((need) => need.key)).toEqual(["certificate-a-gas", "visit-v"]);
    expect(needs(account([home()], "billing"), null)).toEqual([]);
    expect([can("repairs", "homes"), can("homes", "billing"), can("billing", "team"), can("owner", "team")]).toEqual([false, false, false, true]);
  });
  it("asks for new residents nobody has invited", () => {
    const moving = home({ state: "moving", movingOn: "2027-01-10" });
    expect(needs(account([moving]), work())[0]).toMatchObject({ title: "New residents on 10 Jan 2027", button: "Invite" });
    expect(needs(account([{ ...moving, nextSaidYes: true }]), work())).toEqual([]);
    expect(comingUp(account([moving]), work())).toMatchObject([{ on: "2027-01-10", title: "New residents" }]);
  });
});

describe("homes from a list", () => {
  it("reads lines from a spreadsheet and says what is wrong with the others", () => {
    const { ready, problems } = readHomes("\uFEFFReference,Building,Email\r\nP-1301,\"West block\", a@b.co\nP-1302\n\n14 Mill Lane, Leeds\nSE1 2AB\np-1201,North\nP-1303,West,nope\nP-1301,West", [home()]);
    expect(ready).toEqual([{ reference: "P-1301", building: "West block", email: "a@b.co" }, { reference: "P-1302", building: "Other homes", email: "" }]);
    expect(problems.map((item) => [item.line, item.why.split(",")[0]])).toEqual([
      [5, "looks like an address"], [6, "looks like an address"], [7, "is already here"], [8, "has an email that doesn’t look right"], [9, "is already here"],
    ]);
  });
  it("stops at 200 and numbers new homes after the highest", () => {
    const { ready, problems } = readHomes(Array.from({ length: 201 }, (_, index) => `H${index}`).join("\n"), []);
    expect([ready.length, problems.length]).toEqual([200, 1]);
    expect(nextReference([home(), home({ reference: "Flat 9" })])).toBe(1202);
    expect(nextReference([])).toBe(1001);
  });
});
