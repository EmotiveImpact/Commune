import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider } from "../src/state";
import { api, loadCommunes, loadSnapshot, post } from "../src/live/api";
import { comingUp, type Commune, type PaymentReport, type Snapshot } from "../src/live/model";
import { billStand, needs, needsYou, recorded, waiting } from "../src/data/standing";
import { toastText } from "./toast";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/live/api")>()),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

// What needs you is one rule on Home and This Hub (data/standing.ts), the
// phone app's: what is overdue, then payments someone says they have sent
// (only the bill payer can confirm them), then the rest by date. What others
// owe you waits separately.
// It is Friday 9 October 2026.
const today = "2026-10-09";
const user = { id: "me", name: "Maya Chen", email: "maya@example.test", emailVerified: true };
const home: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const trip: Commune = { id: "trip-1", name: "Lisbon trip", kind: "trip", currency: "EUR", role: "member" };
const members = [
  { userId: "me", name: "Maya Chen", role: "admin" as const, active: true },
  { userId: "ben", name: "Ben Baker", role: "member" as const, active: true },
  { userId: "cat", name: "Cat Cole", role: "member" as const, active: true },
  { userId: "lee", name: "Lee Lane", role: "member" as const, active: false },
];
const pending = (reportedBy: string, amountMinor: number): PaymentReport => ({
  id: `report-${reportedBy}-${amountMinor}`, reportedBy, amountMinor, sentOn: "2026-10-08", reference: null, reportedAt: "2026-10-08T10:00:00Z",
  status: "pending", resolvedAt: null, resolvedBy: null, note: null, receiptId: null,
});
type Expense = Snapshot["expenses"][number];
const expense = (id: string, title: string, paidByUserId: string, dueOn: string | null, shares: Expense["shares"], extra: Partial<Expense> = {}): Expense =>
  ({ id, title, amountMinor: shares.reduce((total, share) => total + share.amountMinor, 0), paidByUserId, dueOn, shares, ...extra });
const share = (userId: string, amountMinor: number, settledMinor = 0, paymentReports: PaymentReport[] = []) =>
  ({ id: `share-${userId}-${amountMinor}`, userId, amountMinor, settledMinor, paymentReports });
type Operation = NonNullable<Snapshot["operations"]>[number];
const task = (id: string, title: string, date: string, assigneeId: string, kind: Operation["kind"] = "task") => ({
  id, kind, category: kind === "task" ? "chore" : "visit", title, date, time: "", allDay: true, assignee: "", assigneeId,
  rotation: [], rotationIds: [], repeat: "none", status: "open", notes: "", version: 1,
}) as unknown as Operation;
function snapshotOf(commune: Commune, extra: Partial<Snapshot> = {}): Snapshot {
  return {
    commune, members, expenses: [], funds: [], notes: [], operations: [], notifications: [], reminderTargets: [],
    recurringBills: [], splitTemplates: [], activityEvents: [], announcements: [], sentReminders: [], ...extra,
  };
}
const homeSnapshot = () => snapshotOf(home, {
  expenses: [
    expense("electricity", "Electricity", "me", "2026-10-20", [share("me", 2000, 2000), share("ben", 2000, 0, [pending("ben", 2000)]), share("cat", 2000)]),
    expense("internet", "Internet", "ben", "2026-10-01", [share("ben", 1500, 1500), share("me", 1500)]),
    expense("rent", "Rent", "cat", "2026-10-15", [share("cat", 50000, 50000), share("me", 50000, 0, [pending("me", 50000)])]),
    expense("takeaway", "Takeaway", "me", null, [share("ben", 1000), share("cat", 1000), share("lee", 1000)]),
    expense("voided", "Voided bill", "ben", "2026-10-02", [share("me", 700)], { voidedAt: "2026-10-03T09:00:00Z" }),
    expense("groceries", "Groceries", "ben", "2026-10-02", [share("me", 900, 900)]),
    expense("water", "Water", "cat", null, [share("me", 800)]),
  ],
  operations: [
    task("bins", "Bins", "2026-10-07", "me"), task("hoover", "Hoover", today, "me"), task("mop", "Mop", "2026-10-10", "me"),
    task("party", "Party", today, "me", "event"), task("dust", "Dust", "2026-10-01", "ben"),
  ],
  funds: [
    { id: "boiler", name: "Boiler", targetMinor: 50000, createdBy: "me", archivedAt: null, commitments: [
      { id: "pledge-1", userId: "me", amountMinor: 10000, contributedMinor: 4000, dueOn: "2026-10-05", cancelledAt: null, contributions: [] },
      { id: "pledge-2", userId: "ben", amountMinor: 10000, contributedMinor: 0, dueOn: "2026-10-05", cancelledAt: null, contributions: [] },
    ] },
    { id: "old", name: "Old sofa", targetMinor: null, createdBy: "me", archivedAt: "2026-09-01T00:00:00Z", commitments: [
      { id: "pledge-3", userId: "me", amountMinor: 5000, contributedMinor: 0, dueOn: "2026-09-01", cancelledAt: null, contributions: [] },
    ] },
  ] as unknown as Snapshot["funds"],
});
// Another commune, seen on Home through its summary: Ben says he has sent Maya his share of the ferry.
const tripSummary = () => ({ ...snapshotOf(trip, {
  expenses: [expense("ferry", "Ferry", "me", "2026-10-30", [share("me", 2500, 2500), share("ben", 2500, 0, [pending("ben", 2500)])])],
}), detail: "summary" as const });

// The screens and windows a browser loads on first use are loaded up front,
// so each test sees them drawn at once.
beforeAll(preloadAll);
describe("what needs you", () => {
  const snapshots = () => [homeSnapshot()];

  it("puts what is overdue first, then payments to confirm, then the rest, with undated bills apart", () => {
    const { items, undated } = needsYou(needs(snapshots(), "me", today), waiting(snapshots(), "me", today));
    expect(items.map((item) => item.kind === "confirm"
      ? ["confirm", item.entry.title, item.entry.debtors.filter((debtor) => debtor.pending).map((debtor) => debtor.name).join()]
      : [item.need.kind, item.need.title, item.need.status.text])).toEqual([
      ["share", "Internet", "8 days overdue"],
      ["task", "Bins", "2 days overdue"],
      ["confirm", "Electricity", "Ben Baker"],
      ["task", "Hoover", "Today"],
    ]);
    expect(undated.map((need) => [need.title, need.payerName, need.amountMinor])).toEqual([["Water", "Cat Cole", 800]]);
  });

  it("keeps what others owe you, and what you said you sent, waiting on them", () => {
    expect(waiting(snapshots(), "me", today).map((entry) => [entry.title, entry.debtors.map((debtor) => [debtor.name, debtor.amountMinor, Boolean(debtor.pending)])])).toEqual([
      ["Electricity", [["Ben Baker", 2000, true], ["Cat Cole", 2000, false]]],
      ["Takeaway", [["Ben Baker", 1000, false], ["Cat Cole", 1000, false], ["Lee Lane", 1000, false]]],
    ]);
    expect(recorded(snapshots(), "me").map((item) => [item.title, item.payerName, item.amountMinor])).toEqual([["Rent", "Cat Cole", 50000]]);
  });
});

type Bill = NonNullable<Snapshot["recurringBills"]>[number];
const bill = (id: string, title: string, paidByUserId: string, nextDueOn: string, allocations: Bill["allocations"], extra: Partial<Bill> = {}): Bill => ({
  id, title, amountMinor: allocations.reduce((total, share) => total + share.amountMinor, 0), paidByUserId, allocations,
  frequency: "monthly", nextDueOn, paused: false, createdBy: paidByUserId, version: 1, archivedAt: null, ...extra,
});
const nobody = (id: string, title: string, date: string) => ({ ...task(id, title, date, ""), assigneeId: null }) as unknown as Operation;

describe("the Coming up rule", () => {
  it("lists the next fortnight's turns and regular bills, soonest first, leaving today's own task to Needs you", () => {
    const snapshot = snapshotOf(home, {
      operations: [
        task("hoover", "Hoover", today, "me"), task("mop", "Mop", "2026-10-10", "me"), task("dust", "Dust", "2026-10-12", "ben"),
        nobody("gutters", "Clear the gutters", "2026-10-14"), task("party", "Party", "2026-10-11", "me", "event"),
        task("bins", "Bins", "2026-10-07", "me"), task("windows", "Windows", "2026-10-23", "cat"),
        { ...task("oven", "Oven", "2026-10-11", "cat"), status: "done" } as unknown as Operation,
      ],
      recurringBills: [
        bill("netflix", "Netflix", "me", "2026-10-11", [{ userId: "me", amountMinor: 1000 }, { userId: "ben", amountMinor: 1000 }, { userId: "cat", amountMinor: 1000 }]),
        bill("energy", "Energy", "ben", "2026-10-22", [{ userId: "me", amountMinor: 1500 }, { userId: "ben", amountMinor: 2500 }]),
        bill("gym", "Gym", "me", "2026-10-10", [{ userId: "me", amountMinor: 3000 }], { paused: true }),
        bill("paper", "Paper", "me", "2026-10-10", [{ userId: "me", amountMinor: 500 }], { archivedAt: "2026-10-01T00:00:00Z" }),
        bill("water", "Water", "cat", "2026-10-24", [{ userId: "me", amountMinor: 900 }]),
      ],
    });
    expect(comingUp(snapshot, "me", today).map((item) => [item.dueOn, item.title, item.when, item.open ?? false])).toEqual([
      ["2026-10-10", "Mop", "your turn", false],
      ["2026-10-11", "Netflix", "£30.00, you pay · £10.00 each", false],
      ["2026-10-12", "Dust", "Ben Baker’s turn", false],
      ["2026-10-14", "Clear the gutters", "nobody yet", true],
      ["2026-10-22", "Energy", "£40.00, Ben Baker pays · your share £15.00", false],
    ]);
  });
});

function mount(path: string) {
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook}><AppProvider><App /></AppProvider></Router>);
  return location;
}
const modalDescriptor = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const closeDescriptor = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute("open"); } });
});
afterAll(() => {
  if (modalDescriptor) Object.defineProperty(HTMLDialogElement.prototype, "showModal", modalDescriptor);
  else delete (HTMLDialogElement.prototype as unknown as Record<string, unknown>).showModal;
  if (closeDescriptor) Object.defineProperty(HTMLDialogElement.prototype, "close", closeDescriptor);
  else delete (HTMLDialogElement.prototype as unknown as Record<string, unknown>).close;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 9, 12, 0));
  vi.resetAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(loadCommunes).mockImplementation(async () => ({ communes: [home, trip] }));
  vi.mocked(loadSnapshot).mockImplementation(async (commune) => commune.id === home.id ? homeSnapshot() : tripSummary());
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 8, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    return { ok: true };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const readAgain = () => vi.mocked(loadSnapshot).mock.calls.map(([commune]) => commune.id);

/** A list's rows: the title, everything under it, and what the button on the right says. */
const rows = (list: HTMLElement) => within(list).getAllByRole("listitem").filter((item) => item.matches(".r-row")).map((item) => [
  item.querySelector(".r-row-title")?.textContent, item.querySelector(".r-row-meta")?.textContent, item.querySelector(".r-row-right")?.textContent ?? ""]);

describe("What needs you on Home", () => {
  it("puts the first thing on its own, then every commune's list, then what others owe", async () => {
    mount("/");
    const next = await screen.findByRole("article", { name: "Internet" });
    expect(within(next).getByText("1 of 4")).toBeTruthy();
    expect(within(next).getByText("Our home · your share")).toBeTruthy();
    expect(within(next).getByText("8 days overdue")).toBeTruthy();
    expect(within(next).getByRole("button", { name: "I’ve paid Ben £15.00" })).toBeTruthy();

    const list = screen.getByRole("region", { name: /^Also needs you/ });
    await within(list).findByText("Ferry");
    expect(rows(list)).toEqual([
      ["Bins", "Our home · 2 days overdue", "Mark Bins done"],
      ["Electricity", "Sent by BenOur home", "Confirm £20.00"],
      ["Ferry", "Sent by BenLisbon trip", "Confirm €25.00"],
      ["Hoover", "Our home · today", "Mark Hoover done"],
    ]);
    // Chores are ticked off from Home, in whichever commune they are.
    expect(within(list).getByRole("checkbox", { name: "Mark Bins done" })).toBeTruthy();
    expect(within(list).getByRole("checkbox", { name: "Mark Hoover done" })).toBeTruthy();
    expect(within(list).getByRole("button", { name: "Water, £8.00, has no due date." })).toBeTruthy();

    const others = screen.getByRole("region", { name: /^Waiting on others/ });
    expect(rows(others)).toEqual([["Takeaway", "No due date", "£30.00"]]);
  });

  it("steps through what needs you, one at a time", async () => {
    mount("/");
    await screen.findByRole("article", { name: "Internet" });
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    const chore = screen.getByRole("article", { name: "Bins" });
    expect(within(chore).getByText("2 of 4")).toBeTruthy();
    expect(within(chore).getByRole("button", { name: "Mark Bins done" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(screen.getByRole("article", { name: "Internet" })).toBeTruthy();
  });

  it("says where Maya stands per currency, never adding pounds to euros", async () => {
    // Maya also owes Ben for the trip's tram passes.
    vi.mocked(loadSnapshot).mockImplementation(async (commune) => commune.id === home.id ? homeSnapshot() : { ...tripSummary(),
      expenses: [...tripSummary().expenses, expense("tram", "Tram passes", "ben", "2026-10-12", [share("ben", 1200, 1200), share("me", 1200)])] });
    mount("/");
    const standing = await screen.findByRole("heading", { name: "You owe £23.00 and €12.00." });
    expect(standing.parentElement?.querySelector(".c-home-sub")?.textContent).toBe("You’re owed £70.00 and €25.00, so in pounds you’re £47.00 ahead and in euros you’re €13.00 ahead. Two things are overdue.");
    // The bar names the page; the sentence is Home's own heading.
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeTruthy();
    // A phone's bar shows the wordmark on every page, as the phone app does; the h1 names the page.
    expect(within(screen.getByRole("banner")).getByRole("button", { name: "Commune, Home" }).textContent).toBe("commune.");
    // Home's top bar adds a bill, as drawn (a phone adds from the Hub).
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Add a bill" }));
    expect(await screen.findByRole("dialog", { name: "Add a bill" })).toBeTruthy();
  });

  it("tells the bill payer from Home, then reads the share's own commune again", async () => {
    vi.mocked(post).mockResolvedValue({ duplicate: false });
    mount("/");
    await screen.findByText("Ferry");
    vi.mocked(loadSnapshot).mockClear();
    fireEvent.click(within(screen.getByRole("article", { name: "Internet" })).getByRole("button", { name: "I’ve paid Ben £15.00" }));
    const dialog = await screen.findByRole("dialog", { name: "Tell Ben you’ve paid" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tell Ben" }));
    await waitFor(() => expect(toastText()).toBe("Recorded. Ben will confirm your £15.00."));
    expect(post).toHaveBeenCalledWith("/shares/share-me-1500/payment-reports", expect.objectContaining({ amountMinor: 1500, sentOn: today }));
    expect(readAgain()).toEqual(["home-1"]);
  });

  it("confirms a payment in another commune where it sits, and reads that commune again", async () => {
    vi.mocked(post).mockResolvedValue({ outstandingMinor: 0 });
    mount("/");
    const confirm = await screen.findByRole("button", { name: "Confirm Ben paid €25.00 for Ferry" });
    vi.mocked(loadSnapshot).mockClear();
    fireEvent.click(confirm);
    const dialog = await screen.findByRole("dialog", { name: "Confirm €25.00 received?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm Ben’s €25.00" }));
    await waitFor(() => expect(toastText()).toBe("Confirmed. Ben’s €25.00 is recorded as received."));
    expect(post).toHaveBeenCalledWith("/payment-reports/report-ben-2500/resolve", expect.objectContaining({ decision: "confirm" }));
    expect(readAgain()).toEqual(["trip-1"]);
  });
});

describe("Doing it from Home", () => {
  it("ticks off a chore in its own commune, checked against the date Home showed, with Undo", async () => {
    vi.mocked(post).mockResolvedValue({ id: "occurrence-bins", date: "2026-10-14", assigneeId: "me", turnOwnerId: "me", status: "open" });
    mount("/");
    const list = await screen.findByRole("region", { name: /^Also needs you/ });
    vi.mocked(loadSnapshot).mockClear();
    fireEvent.click(within(list).getByRole("checkbox", { name: "Mark Bins done" }));
    await waitFor(() => expect(toastText()).toBe("Bins marked done."));
    expect(post).toHaveBeenCalledWith("/operations/bins/occurrences", expect.objectContaining({ action: "completed", expectedDate: "2026-10-07", today }));
    expect(readAgain()).toEqual(["home-1"]);
  });

  const withLinks = (links: unknown[]) => vi.mocked(loadSnapshot).mockImplementation(async (commune) => commune.id === home.id
    ? { ...homeSnapshot(), reports: undefined, expenses: homeSnapshot().expenses.filter((item) => item.title !== "Electricity"),
      payLinks: { ben: links } }
    : { ...tripSummary(), expenses: [] });
  const monzo = { provider: "monzo", handle: "benbaker" };
  const bank = { provider: "bank", accountName: "Ben Baker", sortCode: "204577", accountNumber: "41029388" };

  it("with no favourite, Pay lists every way the bill payer takes money, and Already paid tells them", async () => {
    withLinks([monzo, bank]);
    mount("/");
    const next = await screen.findByRole("article", { name: "Internet" });
    fireEvent.click(within(next).getByRole("button", { name: "Pay Ben £15.00" }));
    const sheet = await screen.findByRole("dialog", { name: "Pay Ben £15.00" });
    expect(within(sheet).getByRole("link", { name: "Pay £15.00 with Monzo" }).getAttribute("href")).toBe("https://monzo.me/benbaker/15.00?d=Internet");
    fireEvent.click(within(sheet).getByRole("radio", { name: /Bank transfer/ }));
    expect(within(sheet).getByRole("button", { name: "Copy details" })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Already paid? Tell Ben" }));
    expect(await screen.findByRole("dialog", { name: "Tell Ben you’ve paid" })).toBeTruthy();
  });

  it("with a favourite, one button opens it, and coming back asks whether it went", async () => {
    withLinks([bank, { ...monzo, preferred: true }]);
    vi.mocked(post).mockResolvedValue({ duplicate: false });
    mount("/");
    const next = await screen.findByRole("article", { name: "Internet" });
    const open = within(next).getByRole("link", { name: /^Pay £15\.00 with Monzo/ });
    expect(open.getAttribute("href")).toBe("https://monzo.me/benbaker/15.00?d=Internet");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(within(next).getByRole("button", { name: "Other ways to pay Ben" })).toBeTruthy();
    expect(within(next).getByRole("button", { name: "Already paid Ben" })).toBeTruthy();
    fireEvent.click(open);
    // Nothing is asked until the person has been away and come back.
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); });
    const back = await screen.findByRole("dialog", { name: "Did £15.00 go to Ben?" });
    fireEvent.click(within(back).getByRole("button", { name: "Yes, tell Ben" }));
    await waitFor(() => expect(toastText()).toBe("Recorded. Ben will confirm your £15.00."));
    expect(post).toHaveBeenCalledWith("/shares/share-me-1500/payment-reports",
      expect.objectContaining({ amountMinor: 1500, sentOn: today, reference: "Monzo" }));
  });

  it("with no pay links saved, keeps I’ve paid and says why", async () => {
    withLinks([]);
    mount("/");
    const next = await screen.findByRole("article", { name: "Internet" });
    expect(within(next).getByRole("button", { name: "I’ve paid Ben £15.00" })).toBeTruthy();
    expect(within(next).getByText(/Ben hasn’t said how they like to be paid/)).toBeTruthy();
  });
});

describe("Coming up on Home", () => {
  // All square: nothing needs Maya, nobody owes her, and the trip's gutters need someone.
  const calm = () => snapshotOf(home, {
    operations: [task("dust", "Dust", "2026-10-12", "ben")],
    recurringBills: [bill("netflix", "Netflix", "me", "2026-10-11", [{ userId: "me", amountMinor: 1000 }, { userId: "ben", amountMinor: 1000 }])],
  });
  const tripWithGutters = () => ({ ...tripSummary(), expenses: [], operations: [nobody("gutters", "Clear the gutters", "2026-10-14")] });

  it("shows turns and bills ahead in every commune, and takes a task nobody holds, reading its own commune again", async () => {
    vi.mocked(loadSnapshot).mockImplementation(async (commune) => commune.id === home.id ? calm() : tripWithGutters());
    vi.mocked(post).mockResolvedValue({ id: "occurrence-1", date: "2026-10-14", assigneeId: "me", turnOwnerId: "me", status: "open" });
    mount("/");
    const coming = await screen.findByRole("region", { name: /^Coming up/ });
    await within(coming).findByRole("button", { name: "Clear the gutters" });
    expect(rows(coming)).toEqual([
      ["Netflix", "Our home · £20.00, you pay · £10.00 each", ""],
      ["Dust", "Our home · Ben Baker’s turn", ""],
      ["Clear the gutters", "Lisbon trip · nobody yet", "I’ll do it"],
    ]);
    // Only the task nobody holds can be taken from here.
    expect(within(coming).getAllByRole("button", { name: /I’ll do/ })).toHaveLength(1);
    vi.mocked(loadSnapshot).mockClear();
    fireEvent.click(within(coming).getByRole("button", { name: "I’ll do Clear the gutters" }));
    expect(await screen.findByText("Clear the gutters is yours now. Open the task to undo this.")).toBeTruthy();
    // A handover to Maya, checked against the task as Home saw it.
    expect(post).toHaveBeenCalledWith("/operations/gutters/handovers", expect.objectContaining({
      toMemberId: "me", expectedDate: "2026-10-14", expectedAssigneeId: null, today,
    }));
    expect(readAgain()).toEqual(["trip-1"]);
  });
});

describe("Money here on This Hub", () => {
  it("lists what needs you in this commune in Home's order, then the week's chores", async () => {
    mount("/hub");
    const money = await screen.findByRole("region", { name: "Money here" });
    await within(money).findByText("Electricity");
    expect([...money.querySelectorAll("dl > div")].map((side) => side.textContent)).toEqual(["You owe£23.00", "Owed to you£70.00"]);
    expect(rows(money)).toEqual([["Internet", "Ben · 8 days overdue", "Paid £15.00"], ["Electricity", "Sent by Ben", "Confirm £20.00"]]);
    // The first is the card's one filled button.
    expect([...money.querySelectorAll(".r-btn")].map((button) => button.classList.contains("is-primary"))).toEqual([true, false]);
    const week = screen.getByRole("region", { name: "This week" });
    // What is late has the first place in the strip.
    expect(within(week).getByRole("button", { name: "Late, 2 to do", pressed: true })).toBeTruthy();
    expect(within(week).getByRole("checkbox", { name: "Mark Bins done" })).toBeTruthy();
    fireEvent.click(within(week).getByRole("button", { name: /^Today/ }));
    expect(within(week).getByRole("checkbox", { name: "Mark Hoover done" })).toBeTruthy();
  });
});

describe("where you stand on a bill in the Expenses list", () => {
  const stand = (mine: Expense["shares"][number]) => billStand(expense("rent", "Rent", "cat", "2026-10-01", [mine]), "me", today, "GBP");

  it("does not call a share late once you have said you sent all of it", () => {
    expect(stand(share("me", 1200))).toMatchObject({ kind: "owe", text: "You owe £12.00", tone: "late" });
    expect(stand(share("me", 1200, 0, [pending("me", 1200)]))).toMatchObject({ kind: "others", text: "Sent £12.00, unconfirmed", tone: "plain" });
  });

  it("still says you owe when only part of it has been sent", () => {
    expect(stand(share("me", 1200, 0, [pending("me", 500)]))).toMatchObject({ kind: "owe", tone: "late" });
  });
});
