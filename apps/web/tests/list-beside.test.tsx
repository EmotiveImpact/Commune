import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider } from "../src/state";
import { api, loadCommunes, loadSnapshot, post } from "../src/live/api";
import type { Commune, Expense, Snapshot } from "../src/live/model";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/live/api")>()),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

const user = { id: "user-1", name: "Test Person", email: "test@example.test", emailVerified: true };
const commune: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "member" };
const at = new Date().toISOString();
/** A bill someone else paid, which the test person owes half of. */
const owed = (id: string, title: string, payer: string, dueOn: string | null): Expense => ({
  id, title, category: "Bills", amountMinor: 4000, paidByUserId: payer, dueOn, createdAt: at, version: 1, voidedAt: null, voidReason: null,
  shares: [
    { id: `${id}-payer`, userId: payer, amountMinor: 2000, settledMinor: 2000 },
    { id: `${id}-mine`, userId: user.id, amountMinor: 2000, settledMinor: 0 },
  ],
});
const paid: Expense = { ...owed("rent", "Rent", "user-2", "2020-01-05"), shares: owed("rent", "", "user-2", null).shares.map((share) => ({ ...share, settledMinor: share.amountMinor })) };
const snapshot: Snapshot = {
  commune,
  members: [
    { userId: user.id, name: user.name, role: "member", active: true },
    { userId: "user-2", name: "Jean Phil", role: "admin", active: true },
    { userId: "user-3", name: "Mei Lin", role: "member", active: true },
  ],
  expenses: [owed("gas", "Gas", "user-2", "2099-01-10"), owed("water", "Water", "user-3", "2020-01-10")],
  funds: [], notes: [], operations: [], notifications: [], reminderTargets: [], sentReminders: [],
  recurringBills: [], splitTemplates: [], activityEvents: [], announcements: [],
};

function mount(path: string, width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: width >= Number(query.match(/min-width: (\d+)px/)?.[1] ?? Infinity),
    addEventListener: () => {}, removeEventListener: () => {},
  }));
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook}><AppProvider><App /></AppProvider></Router>);
  return location;
}
const row = (name: RegExp) => screen.findByRole("button", { name });

beforeAll(preloadAll);
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
});
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 8, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    return { ok: true, links: [] };
  });
  vi.mocked(post).mockResolvedValue({ ok: true });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [commune] });
  vi.mocked(loadSnapshot).mockResolvedValue(snapshot);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Expenses in a wide window", () => {
  it("shows the overdue bill beside the list, then the one pressed, without a window over the list", async () => {
    mount("/expenses", 1280);
    const beside = await screen.findByRole("region", { name: "Bill" });
    expect(within(beside).getByRole("heading", { name: "Water" })).toBeTruthy();

    fireEvent.click(await row(/^Gas/));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Bill" })).getByRole("heading", { name: "Gas" })).toBeTruthy());
    expect((await row(/^Gas/)).getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".a-app")!.hasAttribute("inert")).toBe(false);
  });

  it("doesn't call a bill owed once you've said you sent the money", async () => {
    const [gas, water] = snapshot.expenses;
    const sent = { ...water, shares: water.shares.map((share) => share.userId === user.id ? { ...share, paymentReports: [
      { id: "report-1", amountMinor: 2000, method: "bank_transfer", sentOn: "2026-12-22", note: null, status: "pending", reportedAt: at }] } : share) } as Expense;
    vi.mocked(loadSnapshot).mockResolvedValue({ ...snapshot, expenses: [gas, sent] });
    mount("/expenses", 1280);
    expect(await screen.findByText("Sent £20.00, unconfirmed")).toBeTruthy();
    // So the bill still to pay is the one shown first.
    expect(within(await screen.findByRole("region", { name: "Bill" })).getByRole("heading", { name: "Gas" })).toBeTruthy();
  });

  it("shows a bill from the new list when the open one isn't in it", async () => {
    vi.mocked(loadSnapshot).mockResolvedValue({ ...snapshot, expenses: [...snapshot.expenses, paid] });
    mount("/expenses", 1280);
    fireEvent.click(await row(/^Gas/));
    fireEvent.click(await row(/^Settled$/));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Bill" })).getByRole("heading", { name: "Rent" })).toBeTruthy());
  });

  it("moves through the bills with the arrow keys", async () => {
    mount("/expenses", 1280);
    const buttons = [await row(/^Gas/), await row(/^Water/)]
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    buttons[0].focus();
    fireEvent.keyDown(buttons[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);
    await waitFor(() => expect(buttons[1].getAttribute("aria-current")).toBe("true"));
  });

  it("opens a bill in a window where there is no room", async () => {
    mount("/expenses", 1024);
    fireEvent.click(await row(/^Gas/));
    expect(within(await screen.findByRole("dialog")).getByRole("heading", { name: "Gas", level: 3 })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Bill" })).toBeNull();
  });
});

describe("Settle in a wide window", () => {
  it("shows one person beside the list and changes to the one pressed", async () => {
    mount("/settle", 1280);
    expect(await screen.findByRole("heading", { name: "You and Mei" })).toBeTruthy();
    fireEvent.click(await row(/^Jean Phil$/));
    expect(await screen.findByRole("heading", { name: "You and Jean Phil" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
