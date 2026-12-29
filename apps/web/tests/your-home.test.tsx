import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeInvite, MyHome, MyHomeWork } from "../src/live/operators";

const held = vi.hoisted(() => ({
  app: {} as Record<string, unknown>, home: null as unknown, work: null as unknown, homes: [] as unknown[] | Error, answer: {} as unknown,
  made: [] as [string, Record<string, unknown>][], refuse: "", stored: 0, plan: null as unknown, asked: [] as string[],
}));
vi.mock("../src/state", () => ({ useApp: () => held.app }));
vi.mock("../src/live/operators", async (original) => ({
  ...await original<typeof import("../src/live/operators")>(),
  loadMyHome: async () => held.home, loadMyHomeWork: async () => held.work,
  loadMyInvites: async () => { if (held.homes instanceof Error) throw held.homes; return { homes: held.homes, teams: [], operator: false, approver: false }; },
  storeHomeFile: async () => `file-${++held.stored}`,
  callOperator: async (name: string, args: Record<string, unknown> = {}) => { held.made.push([name, args]); if (held.refuse) throw new Error(held.refuse); return held.answer; },
}));
vi.mock("../src/live/api", async (original) => ({
  ...await original<typeof import("../src/live/api")>(),
  api: async (path: string) => { held.asked.push(path); return path === "/plan" ? { plan: null } : held.plan; },
}));
vi.mock("../src/operators/files", () => ({ keptFile: async (file: Blob) => file }));
import { YourHomeScreen } from "../src/screens/YourHome";
import { forgetHomeInvites, HomeInviteNote } from "../src/ui/HomeInvite";
import { PausedCard } from "../src/ui/PausedCard";

const originals = [HTMLDialogElement.prototype.showModal, HTMLDialogElement.prototype.close] as const;
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
afterAll(() => { [HTMLDialogElement.prototype.showModal, HTMLDialogElement.prototype.close] = originals; });

const members = [{ userId: "priya", name: "Priya Nair", role: "admin", active: true }, { userId: "tom", name: "Tom Ellis", role: "member", active: true }];
const place = (id: string, name: string, over = {}) => ({ id, name, type: "Household", role: "admin", members: [], ...over });
const home = (over: Partial<MyHome> = {}): MyHome => ({
  operator: "Maple Housing", kind: "agent", reference: "P-1201", building: "North block", since: "2026-12-01", endsOn: null, canChange: true, elsewhere: [], ...over,
});
const work = (over: Partial<MyHomeWork> = {}): MyHomeWork => ({
  today: "2026-12-28", notices: [], certificates: [], pack: null, visits: [],
  repairs: [{ id: "r1", title: "Bathroom fan is noisy", detail: "", urgent: false, fileId: null, sentAt: "2026-12-26T09:00:00Z", sentBy: "tom", passedTo: null, status: "fixed", bookedOn: null, bookedFrom: null, reply: "All done.", fixedOn: "2026-12-27", version: 4 }], ...over,
});
const invite = (over: Partial<HomeInvite> = {}): HomeInvite => ({
  id: "i1", operator: "Maple Housing", kind: "agent", reference: "P-1201", building: "North block", startsOn: null, expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), ...over,
});
const go = vi.fn(), refresh = vi.fn(async () => {});
beforeEach(() => {
  go.mockClear(); refresh.mockClear();
  Object.assign(held, { home: home(), work: work(), homes: [], answer: {}, made: [], refuse: "", stored: 0, plan: null, asked: [] });
  const park = place("park", "The Kitchen Table");
  held.app = {
    hub: park, hubId: "park", places: [park, place("studio", "Studio")], landlords: { park: "Maple Housing" }, session: { userId: "priya" }, you: { id: "priya", initials: "PN" },
    snapshots: { park: { members }, studio: { members } }, refresh, go, personName: (id: string) => members.find((member) => member.userId === id)?.name ?? "",
  };
  forgetHomeInvites();
});
afterEach(cleanup);
const open = (what = <YourHomeScreen />) => act(async () => { render(what); });
const press = (name: string | RegExp, inside: HTMLElement = document.body) => act(async () => { fireEvent.click(within(inside).getByRole("button", { name })); });

describe("your home", () => {
  it("sends a repair, and says the landlord isn't told who sent it", async () => {
    await open();
    await press("Report a repair");
    const dialog = screen.getByRole("dialog", { name: "Report a repair" });
    expect(dialog.textContent).toContain("They aren’t told who sent it.");
    await press("Send it", dialog);
    expect(within(dialog).getByRole("alert").textContent).toBe("Say what’s wrong in a few words.");
    expect(held.made).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText("What’s wrong?"), { target: { value: " Tap drips " } });
    await press("Send it", dialog);
    expect(held.made).toEqual([["send_home_repair", expect.objectContaining({ p_commune_id: "park", p_title: "Tap drips", p_urgent: false, p_file_id: null })]]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("tries again with the same request and the photo it has already sent", async () => {
    held.refuse = "Commune can’t be reached";
    await open();
    await press("Report a repair");
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("What’s wrong?"), { target: { value: "Tap drips" } });
    fireEvent.change(within(dialog).getByLabelText("Photo of the repair"), { target: { files: [new File(["x"], "tap.jpg", { type: "image/jpeg" })] } });
    await press("Send it", dialog);
    expect(within(dialog).getByRole("alert").textContent).toBe("Commune can’t be reached");
    held.refuse = "";
    await press("Send it", dialog);
    expect(held.made).toHaveLength(2);
    expect(held.made[0]).toEqual(held.made[1]);
    expect(held.made[1][1].p_file_id).toBe("file-1");
    expect(held.stored).toBe(1);
  });

  it("says a fixed repair is still broken, from the version it was read at", async () => {
    await open();
    await press(/Bathroom fan is noisy/);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("All done.");
    expect(dialog.textContent).toContain("Sent by Tom Ellis");
    await press("It’s still broken", dialog);
    expect(held.made).toEqual([["change_home_repair", { p_repair_id: "r1", p_action: "still_broken", p_expected_version: 4 }]]);
  });

  it("answers a visit with a yes, or with another time", async () => {
    held.work = work({ visits: [{ id: "v1", why: "Yearly gas check", on: "2027-01-05", from: 10, status: "asked", otherOn: null, otherFrom: null, version: 1 }] });
    await open();
    expect(screen.getByText("Tuesday 5 January, 10am to 12pm")).toBeTruthy();
    await press("Say yes to Yearly gas check");
    await press("Suggest another time for Yearly gas check");
    const dialog = screen.getByRole("dialog");
    await press("Suggest it", dialog);
    expect(within(dialog).getByRole("alert").textContent).toContain("the time they asked for");
    fireEvent.change(within(dialog).getByLabelText("Day"), { target: { value: "2027-01-07" } });
    await press("Suggest it", dialog);
    expect(held.made).toEqual([
      ["answer_home_visit", { p_visit_id: "v1", p_on: null, p_from: null, p_expected_version: 1 }],
      ["answer_home_visit", { p_visit_id: "v1", p_on: "2027-01-07", p_from: 10, p_expected_version: 1 }],
    ]);
  });

  it("lets a member change only whether they live there themselves", async () => {
    (held.app as { session: { userId: string } }).session = { userId: "tom" };
    held.home = home({ canChange: false, elsewhere: ["priya"] });
    await open();
    expect((screen.getByRole("switch", { name: "Priya Nair lives here" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop Maple Housing paying" })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "You live here" })); });
    expect(held.made).toEqual([["set_lives_here", { p_commune_id: "park", p_user_id: "tom", p_lives_here: false }]]);
  });

  it("asks before an admin stops the landlord paying", async () => {
    await open();
    await press("Stop Maple Housing paying");
    expect(held.made).toEqual([]);
    await press("Stop it", screen.getByRole("dialog"));
    expect(held.made).toEqual([["leave_landlord", { p_commune_id: "park" }]]);
    expect(refresh).toHaveBeenCalled();
  });

  it("opens the commune that has a landlord when the link doesn't say which", async () => {
    held.app.hub = place("studio", "Studio");
    await open();
    expect(go).toHaveBeenCalledWith("your-home", { hub: "park" });
  });

  it("says so plainly when no commune has one", async () => {
    held.app.landlords = {};
    await open();
    expect(screen.getByRole("heading", { name: "No landlord pays for this commune." })).toBeTruthy();
  });
});

describe("a landlord's invitation", () => {
  beforeEach(() => { held.app.landlords = {}; held.homes = [invite()]; held.answer = { communeId: "park" }; });

  it("says what they see and never see before the yes, and names only who lives there", async () => {
    await open();
    const card = screen.getByRole("region", { name: "Maple Housing would like to pay for your commune" });
    expect(card.textContent).toContain("The names of the people who live there");
    expect(card.textContent).toContain("Your bills, balances or payments");
    await act(async () => { fireEvent.click(within(card).getByRole("switch", { name: "Tom Ellis lives there" })); });
    await press("Yes, let them pay", card);
    expect(held.made).toEqual([["answer_home_invite", expect.objectContaining({ p_invite_id: "i1", p_accept: true, p_commune_id: "park", p_name: null, p_elsewhere: ["tom"] })]]);
    expect(go).toHaveBeenCalledWith("your-home", { hub: "park" });
  });

  it("offers someone moving in a new commune, not their old one", async () => {
    held.homes = [invite({ startsOn: "2027-01-05" })];
    await open();
    await press("Yes, let them pay");
    expect(screen.getByRole("alert").textContent).toBe("Give your commune a name.");
    fireEvent.change(screen.getByLabelText("Name your commune"), { target: { value: "Upstairs" } });
    await press("Yes, let them pay");
    expect(held.made[0][1]).toMatchObject({ p_commune_id: null, p_name: "Upstairs", p_elsewhere: [] });
  });

  it("asks once before a no", async () => {
    await open();
    await press("No thanks");
    expect(held.made).toEqual([]);
    await press("Say no", screen.getByRole("dialog"));
    expect(held.made).toEqual([["answer_home_invite", expect.objectContaining({ p_accept: false, p_commune_id: null, p_elsewhere: [] })]]);
  });

  it("offers only communes this person runs that aren't trips or already paid for", async () => {
    held.app.places = [place("park", "The Kitchen Table"), place("lisbon", "Lisbon", { type: "Trip" }), place("mums", "Mum’s", { role: "member" }), place("studio", "Studio")];
    held.app.landlords = { studio: "Maple Housing" };
    await open();
    expect([...screen.getByLabelText<HTMLSelectElement>("Which commune is it for?").options].map((option) => option.text)).toEqual(["The Kitchen Table", "Start a new one"]);
  });

  it("shows on Home as one line, and nothing at all when it can't be read", async () => {
    await open(<HomeInviteNote />);
    await press("Have a look");
    expect(go).toHaveBeenCalledWith("your-home");
    cleanup();
    held.homes = new Error("offline");
    forgetHomeInvites();
    await open(<HomeInviteNote />);
    expect(document.body.textContent).toBe("");
  });
});

describe("a landlord who hasn’t paid", () => {
  it("tells the people living there why nothing can be added, and asks nobody else", async () => {
    held.plan = { hostName: "Priya Nair", youAreHost: true, covered: false, paused: "sponsor", paidBy: { name: "Maple Housing" }, people: 2, plan: null, status: null };
    await open(<PausedCard communeId="park" />);
    const card = screen.getByRole("region", { name: "This commune is paused" });
    expect(card.textContent).toContain("It starts again as soon as Maple Housing pays for it. Everything here is kept");
    expect(within(card).queryByRole("button")).toBeNull();
    cleanup();
    held.asked = [];
    await open(<PausedCard communeId="studio" />);
    expect(held.asked).toEqual([]);
  });
});
