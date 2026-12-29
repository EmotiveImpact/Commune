import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyInvites, OperatorAccount, OperatorBilling, OperatorWork } from "../src/live/operators";

const calls = vi.hoisted(() => ({ account: null as unknown, work: null as unknown, invites: null as unknown, made: [] as [string, Record<string, unknown>][], refuse: "", billing: null as unknown, pressed: [] as string[], paid: true }));
vi.mock("../src/live/operators", async (original) => {
  const real = await original<typeof import("../src/live/operators")>();
  return {
    ...real,
    loadOperatorAccount: async () => calls.account, loadOperatorWork: async () => calls.work, loadMyInvites: async () => calls.invites, loadOperatorBilling: async () => calls.billing,
    pressBilling: async (action: string) => { calls.pressed.push(action); if (calls.refuse) throw new Error(calls.refuse); return { paid: calls.paid }; },
    storeHomeFile: async () => "file-1",
    callOperator: async (name: string, args: Record<string, unknown> = {}) => { if (calls.refuse) throw new Error(calls.refuse); calls.made.push([name, args]); return {}; },
  };
});
vi.mock("../src/state", () => ({ useApp: () => ({ dark: false, signOut: vi.fn() }) }));
import { OperatorApp } from "../src/operators/OperatorApp";

const account = (over: Partial<OperatorAccount> = {}): OperatorAccount => ({
  today: "2026-12-28", operator: { id: "o", name: "Maple Housing", kind: "agent", status: "approved", note: null }, me: { id: "m", name: "Anna Reed", role: "owner" },
  team: [{ id: "m", name: "Anna Reed", role: "owner" }], teamInvites: [], log: [],
  homes: [
    { id: "h1", reference: "P-1201", building: "North block", state: "on", since: "2026-12-01", endsOn: null, movingOn: null, invite: null, nextSaidYes: false, people: ["Priya Nair", "Tom Ellis"] },
    { id: "h2", reference: "P-1202", building: "North block", state: "new", since: null, endsOn: null, movingOn: null, invite: null, nextSaidYes: false, people: null },
  ], ...over,
});
const work = (): OperatorWork => ({
  repairs: [{ id: "r1", homeId: "h1", title: "Boiler has no hot water", detail: "It clicks.", urgent: true, fileId: null, sentAt: "2026-12-28T09:00:00Z", status: "new", bookedOn: null, bookedFrom: null, reply: null, fixedOn: null, version: 3, job: null }],
  visits: [], notices: [], certificates: [], packs: {},
});
const invites = (over: Partial<MyInvites> = {}): MyInvites => ({ homes: [], teams: [], operator: false, approver: false, ...over });
const open = async (path = "/operators") => { window.history.replaceState(null, "", path); await act(async () => { render(<OperatorApp />); }); };
const press = (name: string | RegExp, within_: HTMLElement = document.body) => act(async () => { fireEvent.click(within(within_).getAllByRole("button", { name })[0]); });
const main = () => screen.getByRole("main");

beforeEach(() => { calls.account = account(); calls.work = work(); calls.invites = invites(); calls.made = []; calls.refuse = ""; calls.billing = null; calls.pressed = []; calls.paid = true; });
afterEach(cleanup);

describe("the operator's account", () => {
  it("answers a repair with the version it was read at, and says so", async () => {
    await open();
    expect(main().textContent).toContain("1 of 2 homes has said yes.");
    await press("Reply");
    const dialog = screen.getByRole("dialog", { name: "Boiler has no hot water" });
    await press("Tell them", dialog);
    expect(calls.made).toEqual([["answer_home_repair", expect.objectContaining({ p_repair_id: "r1", p_expected_version: 3, p_fixed: false })]]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("status").some((element) => element.textContent)).toBe(true);
  });

  it("keeps the window open with the reason when the database refuses", async () => {
    await open();
    await press("Reply");
    calls.refuse = "Someone else changed this. Have another look.";
    await press("Tell them", screen.getByRole("dialog"));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("Someone else changed this.");
  });

  it("passes a repair on with a link, and ends it", async () => {
    await open();
    await press("Reply");
    await press("Pass it on", screen.getByRole("dialog"));
    let dialog = screen.getByRole("dialog", { name: "Pass it on" });
    await press("Make the link", dialog);
    expect(calls.made).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText("Who’s it for?"), { target: { value: "Dave’s Plumbing" } });
    const passed = work();
    passed.repairs[0].job = { id: "j1", to: "Dave’s Plumbing", note: null, token: "f".repeat(64), endsOn: "2027-01-27" };
    calls.work = passed;
    await press("Make the link", dialog);
    expect(calls.made).toEqual([["pass_home_repair", expect.objectContaining({ p_repair_id: "r1", p_to: "Dave’s Plumbing", p_note: null })]]);
    dialog = screen.getByRole("dialog", { name: "Send this to Dave’s Plumbing" });
    expect(dialog.textContent).toContain(`/job/${"f".repeat(64)}`);
    await press("End the link", dialog);
    expect(calls.made[1]).toEqual(["end_repair_job", { p_job_id: "j1" }]);
  });

  it("shows who lives in a home, and what that list is not", async () => {
    await open("/operators/homes");
    await press(/P-1201/, main());
    const dialog = screen.getByRole("dialog", { name: "P-1201" });
    expect(dialog.textContent).toContain("Who lives here (2)");
    expect(dialog.textContent).toContain("Priya Nair");
    expect(dialog.textContent).toContain("It doesn’t replace your right to rent checks.");
  });

  it("does not invite anyone while the business is being checked", async () => {
    calls.account = account({ operator: { ...account().operator, status: "checking" } });
    await open("/operators/homes");
    await press("Invite", main());
    expect(within(screen.getByRole("dialog")).queryByRole("textbox")).toBeNull();
    expect(calls.made).toEqual([]);
  });

  it("finds a home by its reference or by someone who lives there", async () => {
    await open("/operators/homes");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a home" }), { target: { value: "priya" } });
    await waitFor(() => expect(within(main()).queryByText("P-1202")).toBeNull());
    expect(within(main()).getByText("P-1201")).toBeTruthy();
  });

  it("gives each role only its own pages", async () => {
    calls.account = account({ me: { id: "m", name: "Cara", role: "billing" } });
    calls.work = null;
    await open("/operators/repairs");
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link").map((link) => link.textContent);
    expect(links).toEqual(["Home", "Homes", "Billing", "Team", "What you can see"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Home");
  });

  it("names no price before one is agreed", async () => {
    await open("/operators/billing");
    expect(main().textContent).toContain("Payments haven’t opened yet.");
    expect(main().textContent).not.toMatch(/£/);
  });
});

describe("paying for the homes", () => {
  const billing = (over: Partial<OperatorBilling> = {}): OperatorBilling => ({
    next: { on: "2027-01-01", homes: 12, totalMinor: 5788, lines: [{ homes: 10, eachMinor: 499 }, { homes: 2, eachMinor: 399 }] },
    started: true, card: { brand: "Visa", last4: "4242" }, failed: null, bills: [{ id: "b1", month: "2026-12-01", homes: 1, totalMinor: 499, state: "paid", url: "https://invoice.example.test/1" }], ...over,
  });

  it("shows the next bill, how it adds up, the card and what came before", async () => {
    calls.billing = billing();
    await open("/operators/billing");
    const words = main().textContent;
    for (const part of ["£57.88 for 12 homes.", "First 10 homes£4.99 each", "Next 2 homes£3.99 each", "Visa ending 4242", "December 20261 home, £4.99"]) expect(words).toContain(part);
    expect(screen.getByRole("link", { name: "Open the invoice for December 2026" }).getAttribute("href")).toBe("https://invoice.example.test/1");
    expect(screen.queryByText("Not paid")).toBeNull();
  });

  it("puts a payment that failed before everything else, and says when it can’t be taken again", async () => {
    calls.billing = billing({ failed: { until: "2027-01-08", paused: false, owedMinor: 499 }, bills: [{ id: "b1", month: "2026-12-01", homes: 1, totalMinor: 499, state: "failed", url: null }] });
    await open();
    expect(main().textContent).toContain("Payment didn’t go through£4.99 from Visa ending 4242");
    expect(main().textContent).toContain("Every home keeps working until 8 Jan 2027");
    expect(main().textContent).toContain("Boiler has no hot water");
    calls.paid = false;
    await press("Pay £4.99");
    expect(screen.getByRole("alert").textContent).toBe("Visa ending 4242 was turned down. Try another card, or ask your bank.");
    calls.paid = true;
    calls.billing = billing();
    await press("Pay £4.99");
    expect(calls.pressed).toEqual(["pay", "pay"]);
    expect(main().textContent).not.toContain("Payment didn’t go through");
    expect(main().textContent).toContain("Your next bill is £57.88 on 1 Jan 2027.");
  });

  it("asks for a card when there is none, and never opens a page that isn’t one", async () => {
    calls.billing = billing({ card: null, failed: { until: "2027-01-08", paused: true, owedMinor: 499 }, bills: [] });
    await open("/operators/billing");
    expect(main().textContent).toContain("Your homes are paused until it’s paid");
    await press("Add a card");
    expect(calls.pressed).toEqual(["card"]);
    expect(screen.getAllByRole("alert").map((element) => element.textContent)).toContain("The payment page didn’t open. Try again.");
  });

  it("says a home’s first month is paid for before it is stopped", async () => {
    calls.billing = billing();
    await open("/operators/homes");
    await press(/P-1201/, main());
    await press("Stop paying");
    expect(screen.getByRole("dialog").textContent).toContain("This month goes on your next bill, as it’s their first.");
  });
});

describe("signing up", () => {
  it("asks for the proof that fits, and sends it once", async () => {
    calls.account = null;
    await open();
    await press("Continue");
    expect(screen.getByRole("alert").textContent).toContain("Enter a name");
    await press("Landlord");
    fireEvent.change(screen.getByRole("textbox", { name: "Name residents will know you by" }), { target: { value: "Dan Cole" } });
    await press("Continue");
    await press("Send for checking");
    expect(screen.getByRole("alert").textContent).toContain("Choose a file.");
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [new File(["%PDF-1.4"], "bill.pdf", { type: "application/pdf" })] } });
    await press("Send for checking");
    expect(calls.made).toEqual([["start_operator", expect.objectContaining({ p_name: "Dan Cole", p_kind: "landlord", p_document_id: "file-1", p_company_number: null, p_redress_scheme: null })]]);
  });

  it("tells someone we couldn’t check what to send again", async () => {
    calls.account = account({ operator: { id: "o", name: "Maple Housing", kind: "agent", status: "refused", note: "The company number is for another business." } });
    await open();
    expect(main().textContent).toContain("The company number is for another business.");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Business name" }).value).toBe("Maple Housing");
  });

  it("lets an invited colleague join instead of starting an account", async () => {
    calls.account = null;
    calls.invites = invites({ teams: [{ id: "t1", operator: "Maple Housing", role: "repairs", expiresAt: "2027-01-04T00:00:00Z" }] });
    await open();
    expect(main().textContent).toContain("Join Maple Housing’s team?");
    await press("Join the team");
    expect(calls.made).toEqual([["answer_operator_staff_invite", { p_invite_id: "t1", p_accept: true }]]);
  });
});
