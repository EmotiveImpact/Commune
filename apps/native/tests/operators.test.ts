// @vitest-environment node
import { describe, expect, it } from "vitest";
import { routedBackend, type Call } from "../src/lib/backend";
import { demoBackend } from "../src/lib/demo";
import { can, comingUp, dayOf, dueTag, homeLine, homeTag, logLine, monthEnd, needs, nextReference, owed, readHomes, repairTag } from "../src/lib/operatorLogic";
import type { OperatorAccount, OperatorBilling, OperatorHome, OperatorWork } from "../src/lib/operators";

const today = "2026-12-28";
const home = (over: Partial<OperatorHome> = {}): OperatorHome => ({
  id: "a", reference: "P-1201", building: "North block", state: "on", since: today, endsOn: null, movingOn: null, invite: null, nextSaidYes: false, people: ["Priya"], ...over,
});
const account = (homes: OperatorHome[], role: OperatorAccount["me"]["role"] = "owner"): OperatorAccount => ({
  today, operator: { id: "o", name: "Maple", kind: "agent", status: "approved", note: null }, me: { id: "m", name: "Anna", role }, team: [], teamInvites: [], homes, log: [],
});
const repair = (over = {}): OperatorWork["repairs"][number] => ({
  id: "r", homeId: "a", title: "Boiler", detail: "", urgent: false, fileId: null, sentAt: "2026-12-28T09:00:00Z", status: "new", bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 1, job: null, ...over,
});
const work = (over: Partial<OperatorWork> = {}): OperatorWork => ({ repairs: [], visits: [], notices: [], certificates: [], packs: {}, ...over });

describe("days", () => {
  it("are the United Kingdom’s, whatever the phone’s time zone", () => {
    // Half past midnight in London in summer is still the evening before in UTC.
    expect(dayOf("2026-07-01T23:30:00Z")).toBe("2026-07-02");
    expect([monthEnd("2026-12-28"), monthEnd("2028-02-01"), monthEnd("2027-04-30")]).toEqual(["2026-12-31", "2028-02-29", "2027-04-30"]);
  });
});

describe("states", () => {
  it("never say whether an invitation was turned down or ran out", () => {
    expect(homeTag(home({ state: "back" }), today)[1]).toBe("Not accepted");
    expect(logLine({ at: today, kind: "home_no", home: "P-1201", detail: null, by: null, new: true })).toBe("P-1201’s invitation wasn’t accepted");
  });
  it("are red only when something is late", () => {
    expect(dueTag("2026-12-23", today)).toEqual(["late", "5 days late"]);
    expect(dueTag(today, today)).toEqual(["attention", "Runs out today"]);
    expect(dueTag("2027-02-26", today)[0]).toBe("attention");
    expect(dueTag("2027-02-27", today)[0]).toBe("settled");
    expect(repairTag(repair({ urgent: true }), today)).toEqual(["attention", "Can’t wait"]);
    expect(repairTag(repair({ status: "booked", bookedOn: "2026-12-27", bookedFrom: 9 }), today)).toEqual(["late", "1 day late"]);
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

describe("money that is owed", () => {
  const billing = (over: Partial<OperatorBilling> = {}): OperatorBilling => ({ next: null, started: true, card: { brand: "Visa", last4: "4242" }, failed: { until: "2027-01-10", paused: false, owedMinor: 2495 }, bills: [], ...over });
  it("says how much, from which card, and until when the homes work", () => {
    expect(owed(billing(), today)).toEqual({ title: "Payment didn’t go through", detail: "£24.95 from Visa ending 4242", button: "Pay £24.95", until: "Every home keeps working until 10 Jan 2027" });
    expect(owed(billing({ card: null, failed: { until: "2027-01-10", paused: true, owedMinor: 499 } }), today)).toMatchObject({ button: "Add a card", until: "Your homes are paused until it’s paid" });
    expect(owed(billing({ failed: null }), today)).toBeNull();
  });
});

describe("the landlord’s account, as commands", () => {
  const ways = { code: true, password: true, apple: false, google: false, number: false, whatsapp: false };
  it("asks for each by its function’s name, and for payment at its own address", async () => {
    const asked: Array<[string, unknown]> = [];
    const { operators } = routedBackend((async (path: string, init: RequestInit = {}) => {
      asked.push([`${init.method ?? "GET"} ${path}`, typeof init.body === "string" ? JSON.parse(init.body) : init.body]);
      return path === "/operators/billing" ? { url: "https://pay.example" } : { value: "f1" };
    }) as Call, ways);
    await operators.account();
    await operators.run("change_operator_home", { p_home_id: "a", p_action: "stop" });
    expect(await operators.pressBilling("card")).toEqual({ url: "https://pay.example" });
    expect(await operators.keepFile("certificate", { base64: btoa("%PDF"), type: "application/pdf" })).toBe("f1");
    expect(asked.slice(0, 4)).toEqual([
      ["POST /operators/call/operator_account", {}],
      ["POST /operators/call/change_operator_home", { p_home_id: "a", p_action: "stop" }],
      ["POST /operators/billing", { action: "card" }],
      ["POST /operators/call/new_home_file", { p_kind: "certificate", p_content_type: "application/pdf", p_size_bytes: 4 }],
    ]);
    expect(asked[4][0]).toBe("PUT /files/f1");
  });
});

describe("the sample landlord", () => {
  it("is only there in a build made to show one", async () => {
    expect(await demoBackend(() => today, false, false).operators.account()).toBeNull();
    const { operators, homes } = demoBackend(() => today, false, true);
    expect((await operators.account())?.operator.name).toBe("Maple Housing");
    expect((await homes.invites()).operator).toBe(true);
  });
  it("answers a repair, and won’t answer an old copy of it", async () => {
    const { operators } = demoBackend(() => today, false, true);
    const first = needs((await operators.account())!, await operators.work())[0];
    expect(first).toMatchObject({ title: "Kitchen tap leaking", button: "Reply" });
    const answer = { p_repair_id: "or-1", p_expected_version: 1, p_fixed: false, p_on: "2026-12-30", p_from: 9, p_message: null };
    await operators.run("answer_home_repair", answer);
    expect((await operators.work()).repairs.find((item) => item.id === "or-1")).toMatchObject({ status: "booked", bookedOn: "2026-12-30" });
    await expect(operators.run("answer_home_repair", answer)).rejects.toThrow("This changed while you were looking at it");
  });
  it("passes a repair on with a link, and ends it", async () => {
    const { operators } = demoBackend(() => today, false, true);
    const job = async () => (await operators.work()).repairs.find((item) => item.id === "or-1")!.job;
    await operators.run("pass_home_repair", { p_repair_id: "or-1", p_to: "Dave’s Plumbing", p_note: null, p_request_id: "x" });
    expect(await job()).toMatchObject({ to: "Dave’s Plumbing" });
    const [entry] = (await operators.account())!.log;
    expect(logLine(entry)).toContain("passed on Flat 2’s repair to Dave’s Plumbing: Kitchen tap leaking");
    await operators.run("end_repair_job", { p_job_id: (await job())!.id });
    expect(await job()).toBeNull();
  });
});
