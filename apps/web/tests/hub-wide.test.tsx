import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider } from "../src/state";
import { api, loadCommunes, loadSnapshot, post } from "../src/live/api";
import type { Commune, Snapshot } from "../src/live/model";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/live/api")>()),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

const user = { id: "user-1", name: "Test Person", email: "test@example.test", emailVerified: true };
const commune: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const snapshot: Snapshot = {
  commune,
  members: [
    { userId: user.id, name: user.name, role: "admin", active: true },
    { userId: "user-2", name: "Housemate Two", role: "member", active: true },
  ],
  expenses: [], funds: [], notes: [], operations: [], notifications: [], reminderTargets: [], sentReminders: [],
  recurringBills: [], splitTemplates: [], activityEvents: [], announcements: [],
};

function mount(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: width >= Number(query.match(/min-width: (\d+)px/)?.[1] ?? Infinity),
    addEventListener: () => {}, removeEventListener: () => {},
  }));
  const location = memoryLocation({ path: "/hub", record: true });
  render(<Router hook={location.hook}><AppProvider><App /></AppProvider></Router>);
}

beforeAll(preloadAll);
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 8, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    return { ok: true };
  });
  vi.mocked(post).mockResolvedValue({ ok: true });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [commune] });
  vi.mocked(loadSnapshot).mockResolvedValue(snapshot);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("This Hub in a wide window", () => {
  it("puts the money card on the photo, once, and leaves it out on the Money tab", async () => {
    mount(1280);
    const money = await screen.findByRole("heading", { name: "Money here" });
    expect(money.closest(".c-hub-identity")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "This week" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Money" }));
    expect(screen.queryByRole("heading", { name: "Money here" })).toBeNull();
  });

  it("offers the first note where the essentials will be", async () => {
    mount(1280);
    const essentials = (await screen.findByRole("heading", { name: "Essentials" })).closest("section")!;
    fireEvent.click(within(essentials).getByRole("button", { name: "Add a note" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("keeps the money card below the photo in a narrow window", async () => {
    mount(820);
    const money = await screen.findByRole("heading", { name: "Money here" });
    expect(money.closest(".c-hub-identity")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Essentials" })).toBeNull();
  });
});
