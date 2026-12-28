import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider } from "../src/state";
import { api, loadCommunes, loadSnapshot, post } from "../src/live/api";
import type { Commune, Expense, RecurringBill, Snapshot } from "../src/live/model";
import { bodyRepeatsFacts } from "../src/data/notePresentation";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/live/api")>()),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

const user = { id: "user-1", name: "Test Person", email: "test@example.test", emailVerified: true };
const commune: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const bill = (id: string, title: string, category: string, paidByUserId: string, amountMinor: number, dueOn: string): Expense => ({
  id, title, category, amountMinor, paidByUserId, dueOn, createdAt: "2026-12-01T12:00:00.000Z", version: 1, voidedAt: null,
  shares: ["user-1", "user-2"].map((userId) => ({ id: `${id}-${userId}`, userId, amountMinor: amountMinor / 2, settledMinor: userId === paidByUserId ? amountMinor / 2 : 0 })),
});
const repeating = (id: string, title: string, amountMinor: number, frequency: RecurringBill["frequency"], nextDueOn: string): RecurringBill => ({
  id, title, amountMinor, frequency, nextDueOn, paidByUserId: "user-2", createdBy: "user-1", paused: false, version: 1,
  allocations: ["user-1", "user-2"].map((userId) => ({ userId, amountMinor: amountMinor / 2 })),
});
const full: Snapshot = {
  commune,
  members: [
    { userId: "user-1", name: "Test Person", role: "admin", active: true },
    { userId: "user-2", name: "Housemate Two", role: "member", active: true },
  ],
  expenses: [
    bill("gas", "Gas", "Bills", "user-2", 6000, "2026-12-28"),
    bill("shop", "Big shop", "Groceries", "user-1", 2000, "2026-12-20"),
  ],
  notes: [
    { id: "wifi", title: "Wi-Fi", pill: "Wi-Fi", kicker: "Everyone", lede: "", body: "Ask Theo for the spare router.", facts: [["Network", "Home-5G"]], version: 1 },
    { id: "bins", title: "Bin days", pill: "Bins", kicker: "Everyone", lede: "", body: "Black bin Thursday.", facts: [["Black", "Thursday"]], version: 1 },
  ],
  recurringBills: [repeating("tv", "TV licence", 1500, "monthly", "2027-01-05")],
  funds: [], operations: [], notifications: [], reminderTargets: [], sentReminders: [], splitTemplates: [], announcements: [],
  activityEvents: [{ id: "e1", actorId: "user-2", kind: "notes", entityId: "wifi", title: "Wi-Fi", description: "Updated", createdAt: "2026-12-22T09:00:00.000Z" }],
};
const empty: Snapshot = { ...full, expenses: [], notes: [], recurringBills: [], activityEvents: [] };

async function open(path: string, width: number, snapshot = full) {
  vi.mocked(loadSnapshot).mockResolvedValue(snapshot);
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: width >= Number(query.match(/min-width: (\d+)px/)?.[1] ?? Infinity),
    addEventListener: () => {}, removeEventListener: () => {},
  }));
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook}><AppProvider><App /></AppProvider></Router>);
  await screen.findByRole("button", { name: "Notifications" });
  return location;
}
const bar = () => document.querySelector<HTMLElement>(".a-header-actions")!;
const page = () => document.querySelector<HTMLElement>("#main-content")!;

beforeAll(preloadAll);
// jsdom draws a dialog but cannot open or close one.
beforeAll(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); },
    close(this: HTMLDialogElement) { this.removeAttribute("open"); },
  });
});
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00"));
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 8, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    return { ok: true };
  });
  vi.mocked(post).mockResolvedValue({ ok: true });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [commune] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ACTIONS = [
  ["/", "Add a bill"], ["/hub", "Add a bill"], ["/expenses", "Add a bill"], ["/recurring", "Add a repeating bill"],
  ["/notes", "Add a note"], ["/operations", "Add a chore"], ["/members", "Invite someone"], ["/places", "New commune"],
] as const;

describe("a page's main button on a computer", () => {
  it.each(ACTIONS)("on %s is %s, once, just to the left of the bell", async (path, name) => {
    await open(path, 1280);
    const button = await within(bar()).findByRole("button", { name });
    const buttons = within(bar()).getAllByRole("button");
    expect(buttons.indexOf(button)).toBe(0);
    expect(buttons[1]).toBe(within(bar()).getByRole("button", { name: "Notifications" }));
    // The one at the foot of a phone's list is hidden by its stylesheet, which jsdom does not load.
    const onPage = within(page()).queryAllByRole("button", { name }).filter((item) => !item.matches(".notes-add, .c-repeats-add, .ops-add"));
    expect(onPage).toEqual([]);
  });

  it.each(ACTIONS.filter(([path]) => path !== "/" && path !== "/hub"))("on %s stays on the page in a smaller window", async (path, name) => {
    await open(path, 820);
    expect((await within(page()).findAllByRole("button", { name })).length).toBeGreaterThan(0);
    expect(within(bar()).queryByRole("button", { name })).toBeNull();
  });

  it("is there before there is anything on the page", async () => {
    await open("/expenses", 1280, empty);
    expect(await within(bar()).findByRole("button", { name: "Add a bill" })).toBeTruthy();
  });

  it.each(["/settle", "/activity", "/settings"])("is left out on %s, where there is nothing to add", async (path) => {
    await open(path, 1280);
    await waitFor(() => expect(page().textContent).toBeTruthy());
    expect(within(bar()).getAllByRole("button")[0]).toBe(within(bar()).getByRole("button", { name: "Notifications" }));
  });

  it("opens what it says", async () => {
    await open("/notes", 1280);
    fireEvent.click(await within(bar()).findByRole("button", { name: "Add a note" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("pages on a computer", () => {
  it("Expenses shows what the month went on beside the list", async () => {
    await open("/expenses", 1280);
    const side = await screen.findByRole("complementary", { name: "December in figures" });
    const went = within(side).getByRole("heading", { name: "Where December went" }).closest("section")!;
    expect(within(went).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Bills75%£60.00", "Groceries25%£20.00"]);
    const paid = within(side).getByRole("heading", { name: "Who paid up front" }).closest("section")!;
    expect(within(paid).getAllByRole("listitem").map((row) => row.textContent)).toEqual([expect.stringContaining("Housemate£60.00"), expect.stringContaining("You£20.00")]);
  });

  it("Settle gives each person a card with the one thing to do", async () => {
    await open("/settle", 1280);
    expect(await screen.findByRole("heading", { name: "Settle up with Housemate." })).toBeTruthy();
    const card = screen.getByRole("heading", { name: "Housemate Two" }).closest("li")!;
    expect(within(card).getAllByRole("button").map((button) => button.textContent)).toEqual(["Housemate Two", "I’ve paid £30.00"]);
    fireEvent.click(within(card).getByRole("button", { name: "Housemate Two" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("Recurring opens with what goes out each month, and says about when a bill is weekly", async () => {
    await open("/recurring", 1280);
    expect(await screen.findByRole("heading", { name: "£15.00 goes out every month." })).toBeTruthy();
    cleanup();
    await open("/recurring", 1280, { ...full, recurringBills: [repeating("clean", "Cleaner", 1200, "weekly", "2026-12-24")] });
    expect(await screen.findByRole("heading", { name: "About £52.00 goes out every month." })).toBeTruthy();
  });

  it("Notes searches from the opening and offers only the kinds that are here", async () => {
    await open("/notes", 1280);
    const kinds = await screen.findByRole("group", { name: "Filter notes" });
    expect(within(kinds).getAllByRole("button").map((button) => button.textContent)).toEqual(["All notes", "Wi-Fi", "Bins"]);
    fireEvent.click(within(kinds).getByRole("button", { name: "Bins" }));
    expect(screen.getByRole("button", { name: "Bin days" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Wi-Fi" })).toBeNull();
  });

  it("Notes leaves out words that only repeat the details, and keeps any that add to them", async () => {
    await open("/notes", 1280);
    expect(await screen.findByText("Ask Theo for the spare router.")).toBeTruthy();
    expect(screen.queryByText("Black bin Thursday.")).toBeNull();
    const note = { title: "Bin days", facts: [["Black", "Thursday"]], body: "Black bin Thursday, before 7am.", lede: "" } as unknown as Parameters<typeof bodyRepeatsFacts>[0];
    expect(bodyRepeatsFacts(note)).toBe(false);
  });

  it("Activity says who did what, and filters by kind", async () => {
    await open("/activity", 1280);
    const kinds = await screen.findByRole("group", { name: "Show" });
    expect(screen.getByText("Note updated by Housemate")).toBeTruthy();
    fireEvent.click(within(kinds).getByRole("button", { name: "Money" }));
    expect(screen.queryByText("Note updated by Housemate")).toBeNull();
  });

  it("This Hub keeps its tabs above the photo, and lays each one out two by two", async () => {
    await open("/hub", 1280);
    const tabs = await screen.findByRole("tablist");
    const photo = document.querySelector(".c-hub-identity")!;
    expect(tabs.compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const [name, link] of [["Money", "All expenses"], ["Chores", "All chores"], ["Notes", "All notes"]] as const) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(photo.isConnected).toBe(true);
      expect(within(page()).getAllByRole("button", { name: new RegExp(`^${link}`) })).toHaveLength(1);
    }
  });
});

describe("the line under a page's name", () => {
  it.each(["/", "/hub", "/expenses", "/settle", "/recurring", "/notes", "/operations", "/members", "/places", "/activity", "/settings"])("is there on %s", async (path) => {
    await open(path, 1280);
    await waitFor(() => expect(document.querySelector(".a-header-title p")?.textContent).toBeTruthy());
  });
});

describe("a small computer window", () => {
  it("has the same page as a large one", async () => {
    await open("/expenses", 1001);
    expect(await within(bar()).findByRole("button", { name: "Add a bill" })).toBeTruthy();
    await waitFor(() => expect(document.querySelector(".wide-side")).toBeTruthy());
  });
});

describe("where a page opens", () => {
  it("is its top for a new page, and where you were when you go back", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    vi.stubGlobal("scrollY", 600);
    const location = await open("/expenses", 1280);
    await screen.findByRole("complementary", { name: "December in figures" });
    act(() => location.navigate("/notes"));
    await screen.findByRole("group", { name: "Filter notes" });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockClear();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
      location.navigate("/expenses");
    });
    await screen.findByRole("complementary", { name: "December in figures" });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
