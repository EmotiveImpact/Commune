// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { routedBackend, type Call } from "../src/lib/backend";
import { demoBackend } from "../src/lib/demo";
import { certificateState, inOrder, otherTimeProblem, paysLine, placeOf, repairState, sentWhen, slot, SLOTS, visitState, type HomeRepair, type HomeVisit } from "../src/lib/homes";
import { parseCommunePlan, pausedNotice } from "../src/lib/plans";

const today = "2026-12-28";
const repair = (over: Partial<HomeRepair> = {}): HomeRepair => ({
  id: "r1", title: "Tap drips", detail: "", urgent: false, fileId: null, sentAt: "2026-12-26T09:00:00Z", sentBy: "tom", status: "new", bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 3, passedTo: null, ...over,
});
const visit = (over: Partial<HomeVisit> = {}): HomeVisit => ({ id: "v1", why: "Gas check", on: "2026-12-30", from: 9, status: "asked", otherOn: null, otherFrom: null, version: 2, ...over });
const ways = { code: true, password: true, apple: false, google: false, number: false, whatsapp: false };

/** A server that keeps what it was asked, and answers each named function. */
function server(answers: Record<string, unknown> = {}) {
  const asked: Array<[string, unknown]> = [];
  const call = (async (path: string, init: RequestInit = {}) => {
    asked.push([`${init.method ?? "GET"} ${path}`, typeof init.body === "string" ? JSON.parse(init.body) : init.body]);
    if (path.startsWith("/files/")) return init.method === "PUT" ? undefined : new Blob(["%PDF"], { type: "application/pdf" });
    return { value: answers[path.split("/").pop()!] ?? null };
  }) as Call;
  return { homes: routedBackend(call, ways).homes, asked };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("what a landlord and a home share, as commands", () => {
  it("answers an invitation for a commune, a new one, or with a no", async () => {
    const { homes, asked } = server({ answer_home_invite: { communeId: "c1" } });
    expect(await homes.answer({ inviteId: "i1", accept: true, communeId: "c1", name: null, elsewhere: ["ama"], requestId: "q1" })).toEqual({ communeId: "c1" });
    expect(asked[0]).toEqual(["POST /operators/call/answer_home_invite", { p_invite_id: "i1", p_accept: true, p_commune_id: "c1", p_name: null, p_elsewhere: ["ama"], p_request_id: "q1" }]);
  });

  it("stores a photo before the repair that shows it", async () => {
    const { homes, asked } = server({ new_home_file: "f1" });
    const fileId = await homes.keepPhoto(btoa("picture"));
    await homes.report("c1", { title: "Tap drips", detail: "", urgent: true, fileId, requestId: "q1" });
    expect(asked[0]).toEqual(["POST /operators/call/new_home_file", { p_kind: "repair", p_content_type: "image/jpeg", p_size_bytes: 7 }]);
    expect(asked[1][0]).toBe("PUT /files/f1");
    expect(new TextDecoder().decode(asked[1][1] as Uint8Array)).toBe("picture");
    expect(asked[2]).toEqual(["POST /operators/call/send_home_repair", { p_commune_id: "c1", p_title: "Tap drips", p_detail: "", p_urgent: true, p_file_id: "f1", p_request_id: "q1" }]);
  });

  it("says which version a change was based on", async () => {
    const { homes, asked } = server();
    await homes.changeRepair(repair(), "still_broken");
    await homes.answerVisit(visit(), null);
    await homes.answerVisit(visit(), { on: "2027-01-02", from: 14 });
    expect(asked.map(([, body]) => body)).toEqual([
      { p_repair_id: "r1", p_action: "still_broken", p_expected_version: 3 },
      { p_visit_id: "v1", p_on: null, p_from: null, p_expected_version: 2 },
      { p_visit_id: "v1", p_on: "2027-01-02", p_from: 14, p_expected_version: 2 },
    ]);
  });

  it("opens a file as an address that says what it is", async () => {
    vi.stubGlobal("FileReader", class {
      result = ""; onload = () => undefined;
      readAsDataURL(blob: Blob) { void blob.text().then((text) => { this.result = `data:${blob.type};base64,${btoa(text)}`; this.onload(); }); }
    });
    expect(await server().homes.file("f1")).toBe(`data:application/pdf;base64,${btoa("%PDF")}`);
  });
});

describe("the words", () => {
  it("says where a repair has got to, red only when a booking has passed", () => {
    expect(repairState(repair(), today)).toEqual({ text: "Waiting for a reply", tone: "plain" });
    expect(repairState(repair({ urgent: true }), today).text).toBe("Sent as can’t wait");
    expect(repairState(repair({ status: "booked", bookedOn: "2026-12-30", bookedFrom: 10 }), today)).toEqual({ text: "Booked 30 Dec, 10am to 12pm", tone: "plain" });
    expect(repairState(repair({ status: "booked", bookedOn: "2026-12-20", bookedFrom: 10 }), today)).toEqual({ text: "Was booked for 20 Dec", tone: "late" });
    expect(repairState(repair({ status: "fixed", fixedOn: "2026-12-27" }), today).text).toBe("Fixed 27 Dec");
    expect(inOrder([repair({ id: "a", status: "fixed" }), repair({ id: "b" })]).map((item) => item.id)).toEqual(["b", "a"]);
  });
  it("gives a certificate's year when it isn't this one", () => {
    expect(certificateState({ kind: "electrics", checkedOn: "2026-01-04", dueOn: "2031-01-04", fileId: "f" }, today)).toEqual({ text: "Next check by 4 Jan 2031", tone: "plain" });
    expect(certificateState({ kind: "gas", checkedOn: "2025-12-04", dueOn: "2026-12-04", fileId: "f" }, today)).toEqual({ text: "Next check was due 4 Dec", tone: "late" });
  });
  it("offers two-hour visits from 8am to 8pm, within three months, at another time", () => {
    expect(slot(SLOTS[0])).toBe("8am to 10am");
    expect(slot(SLOTS[SLOTS.length - 1])).toBe("6pm to 8pm");
    expect(slot(11)).toBe("11am to 1pm");
    expect(visitState(visit(), today)).toBeNull();
    expect(visitState(visit({ status: "other", otherOn: "2026-12-31", otherFrom: 14 }), today)).toBe("You suggested 31 Dec, 2pm to 4pm");
    expect(otherTimeProblem(visit(), "2026-12-30", 9, today)).toContain("Choose another one");
    expect(otherTimeProblem(visit(), "2026-12-27", 9, today)).toContain("next three months");
    expect(otherTimeProblem(visit(), "2027-03-29", 9, today)).toContain("next three months");
    expect(otherTimeProblem(visit(), "2026-12-30", 10, today)).toBeNull();
  });
  it("says who pays, for where, and when something was sent", () => {
    const home = { operator: "Maple Housing", reference: "Flat 2", building: "Other homes", since: today, endsOn: null as string | null, canChange: true, elsewhere: [] };
    expect(paysLine(home)).toBe("Maple Housing pays for this commune.");
    expect(paysLine({ ...home, endsOn: "2027-01-17" })).toBe("Maple Housing pays until Sunday 17 January.");
    expect(placeOf(home)).toBe("Flat 2");
    expect(placeOf({ ...home, building: "Maple House" })).toBe("Flat 2, Maple House");
    expect([sentWhen("2026-12-28T08:00:00Z", today), sentWhen("2026-12-27T08:00:00Z", today), sentWhen("2026-12-02T08:00:00Z", today)]).toEqual(["today", "yesterday", "on 2 Dec"]);
  });
  it("asks nobody in the home for a plan when the landlord hasn't paid", () => {
    const plan = parseCommunePlan({ hostName: "Maya", youAreHost: true, covered: false, paused: "sponsor", paidBy: { name: "Maple Housing", endsOn: null } });
    expect(plan.paidBy).toEqual({ name: "Maple Housing", endsOn: null });
    expect(pausedNotice(plan)?.line).toMatch(/^It starts again as soon as Maple Housing pays/);
    expect(parseCommunePlan({ paidBy: null }).paidBy).toBeNull();
  });
});

describe("the sample build", () => {
  it("has no landlord anywhere unless it is made with one", async () => {
    const backend = demoBackend(() => today, false);
    expect((await backend.homes.invites()).homes).toEqual([]);
    expect((await backend.communes()).map((commune) => commune.landlord)).toEqual([null, null, null]);
    expect(await backend.homes.home("demo-park")).toBeNull();
  });
  it("adds one to the commune that says yes, and leaves the others and its bills alone", async () => {
    const backend = demoBackend(() => today, true);
    const [park] = await backend.communes();
    const before = await backend.snapshot(park);
    const { homes: [invite] } = await backend.homes.invites();
    await backend.homes.answer({ inviteId: invite.id, accept: true, communeId: park.id, name: null, elsewhere: ["demo-sam"], requestId: "q" });
    expect((await backend.communes()).map((commune) => commune.landlord)).toEqual([invite.operator, null, null]);
    expect((await backend.homes.invites()).homes).toEqual([]);
    expect((await backend.communePlan(park.id)).paidBy?.name).toBe(invite.operator);
    expect((await backend.snapshot(park)).expenses).toEqual(before.expenses);

    await backend.homes.setLivesHere(park.id, "demo-sam", true);
    await backend.homes.report(park.id, { title: "Tap drips", detail: "", urgent: false, fileId: await backend.homes.keepPhoto("cGlj"), requestId: "q2" });
    const work = (await backend.homes.work(park.id))!;
    expect(await backend.homes.file(work.repairs[0].fileId!)).toBe("data:image/jpeg;base64,cGlj");
    await backend.homes.changeRepair(work.repairs[0], "withdraw");
    await backend.homes.answerVisit(work.visits[0], null);
    const after = (await backend.homes.work(park.id))!;
    expect([after.repairs.length, after.visits[0].status, (await backend.homes.home(park.id))!.elsewhere]).toEqual([2, "yes", []]);

    await backend.homes.leave(park.id);
    expect((await backend.communes())[0].landlord).toBeNull();
  });
});
