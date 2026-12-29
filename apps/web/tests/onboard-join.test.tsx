import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { readJoinEntry } from "../src/auth/InviteOnboard";
import { preloadAll } from "../src/shell/lazyComponent";
import { forgetHomeInvites } from "../src/ui/HomeInvite";
import { AppProvider } from "../src/state";
import { readReturn } from "../src/nav";
import { api, post, loadCommunes, loadSnapshot } from "../src/live/api";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/live/api")>(),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

const user = { id: "user-1", name: "Theo Okafor", email: "theo@example.test", emailVerified: true };
const TOKEN = "c0de".repeat(8);

function mount(path = "/onboard") {
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook}><AppProvider><App /></AppProvider></Router>);
  return location;
}

/** What was sent to find or join a commune. Asking whether a landlord is involved isn't. */
const lookups = () => vi.mocked(post).mock.calls.map(([path]) => path).filter((path) => !path.startsWith("/operators/call/"));

beforeAll(preloadAll);
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  forgetHomeInvites();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 6, recipientUsage: {}, nextSlotAt: null };
    if (path === `/join/${TOKEN}`) {
      return { preview: { communeName: "14 Park Street", communeKind: "household", memberCount: 3, joinMode: "approve", alreadyMember: false, waiting: false } };
    }
    throw new Error(`Unexpected API request ${path}`);
  });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [] });
});
afterEach(cleanup);

describe("reading what someone was given to join with", () => {
  it("takes the long code out of a link, a QR code or on its own", () => {
    expect(readJoinEntry(`https://app.ourcommune.io/j/${TOKEN}`)).toEqual({ token: TOKEN });
    expect(readJoinEntry(`https://app.ourcommune.io/join?code=${TOKEN}`)).toEqual({ token: TOKEN });
    expect(readJoinEntry(`  ${TOKEN.toUpperCase()} `)).toEqual({ token: TOKEN });
  });

  it("tidies a short code typed loosely, and refuses anything else", () => {
    expect(readJoinEntry("park 7q4m2")).toEqual({ code: "PARK-7Q4M2" });
    expect(readJoinEntry("elm-x2pq9")).toEqual({ code: "ELM-X2PQ9" });
    expect(readJoinEntry("P0ND-7Q4M2")).toEqual({ code: "POND-7Q4M2" });
    expect(readJoinEntry("hello")).toBeNull();
    expect(readJoinEntry("https://example.test/j/short")).toBeNull();
  });
});

describe("after sign-up: start a commune or join one", () => {
  it("asks first, by first name, and starts a commune from there", async () => {
    mount();
    await screen.findByRole("heading", { name: "Start a commune, Theo, or join one?" });
    fireEvent.click(screen.getByRole("button", { name: "Start a new commune" }));
    await screen.findByRole("heading", { name: "Name your commune." });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("heading", { name: "Start a commune, Theo, or join one?" });
  });

  it("looks up a typed short code and opens the join page for it", async () => {
    vi.mocked(post).mockResolvedValue({ token: TOKEN });
    const location = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Join one that’s already going" }));
    await screen.findByRole("heading", { name: "Join your people." });
    fireEvent.change(screen.getByLabelText("Join code or link"), { target: { value: "park 7q4m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Find commune" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/join-code-lookups", { code: "PARK-7Q4M2" }));
    await screen.findByRole("heading", { name: "Join 14 Park Street" });
    expect(location.history?.at(-1)).toBe(`/join?code=${TOKEN}`);
    expect(screen.getByRole("button", { name: "Ask to join" })).toBeTruthy();
  });

  it("opens a pasted link without a lookup", async () => {
    const location = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Join one that’s already going" }));
    fireEvent.change(await screen.findByLabelText("Join code or link"), { target: { value: `https://app.ourcommune.io/j/${TOKEN}` } });
    fireEvent.click(screen.getByRole("button", { name: "Find commune" }));
    await screen.findByRole("heading", { name: "Join 14 Park Street" });
    expect(location.history?.at(-1)).toBe(`/join?code=${TOKEN}`);
    expect(lookups()).toEqual([]);
  });

  it("says plainly when no commune has the code, or when it is not a code", async () => {
    vi.mocked(post).mockResolvedValue({ token: null });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Join one that’s already going" }));
    const field = await screen.findByLabelText("Join code or link");
    fireEvent.change(field, { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Find commune" }));
    expect((await screen.findByRole("alert")).textContent).toContain("doesn’t look like a join code");
    expect(lookups()).toEqual([]);
    fireEvent.change(field, { target: { value: "PARK-22222" } });
    fireEvent.click(screen.getByRole("button", { name: "Find commune" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("No commune has that code right now"));
    expect(loadSnapshot).not.toHaveBeenCalled();
  });

  it("goes straight to a landlord's invitation when one is waiting", async () => {
    vi.mocked(post).mockImplementation(async (path) => path === "/operators/call/my_home_invites"
      ? { value: { homes: [{ id: "i1", operator: "Maple Housing", kind: "agent", reference: "P-1201", building: "North block", startsOn: null, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }], teams: [], operator: false, approver: false } }
      : { value: null });
    const location = mount();
    await screen.findByRole("heading", { name: "Maple Housing would like to pay for your commune" });
    expect(location.history?.at(-1)).toBe("/your-home");
  });

  it("tells someone joining which landlord will see their name", async () => {
    vi.mocked(post).mockImplementation(async (path) => ({ value: path === "/operators/call/landlord_of_link" ? "Maple Housing" : null }));
    mount(`/join?code=${TOKEN}`);
    await screen.findByText(/^Maple Housing pays for this commune and sees the names of the people who live there\./);
    expect(post).toHaveBeenCalledWith("/operators/call/landlord_of_link", { p_token: TOKEN });
  });
});

describe("a landlord's way in", () => {
  it("signs in from the usual page and is sent to their own side", async () => {
    vi.mocked(api).mockResolvedValue({ user: null });
    const location = mount("/login");
    fireEvent.click(await screen.findByRole("button", { name: "Use your landlord account" }));
    await screen.findByText("Sign in to your landlord account.");
    expect(readReturn()).toBe("/operators");
    // Creating an account instead keeps the choice, and it can be taken back.
    fireEvent.click(screen.getByRole("link", { name: "Create an account" }));
    await screen.findByText(/^One account for the homes you look after/);
    expect(location.history?.at(-1)).toBe("/signup");
    fireEvent.click(screen.getByRole("button", { name: "Go to your commune" }));
    expect(readReturn()).toBeNull();
  });

  it("offers their account, or setting one up, to someone with no commune", async () => {
    mount();
    await screen.findByRole("link", { name: "Set up your account" });
    cleanup();
    forgetHomeInvites();
    vi.mocked(post).mockResolvedValue({ value: { homes: [], teams: [], operator: true, approver: false } });
    mount();
    expect((await screen.findByRole("link", { name: "Open your landlord account" })).getAttribute("href")).toBe("/operators");
  });
});
