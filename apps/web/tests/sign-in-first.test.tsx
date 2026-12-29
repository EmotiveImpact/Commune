import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import type { Commune, Snapshot } from "../src/live/model";

vi.mock("../src/live/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/live/api")>(),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

import { App } from "../src/App";
import { api, loadCommunes, loadSnapshot, post } from "../src/live/api";
import { setViewer } from "../src/live/session";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider, useApp, type AppState } from "../src/state";

const user = { id: "user-1", name: "Test Person", email: "test@example.test", emailVerified: true };
const commune: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const snapshot: Snapshot = { commune, members: [{ userId: user.id, name: user.name, role: "admin" }], expenses: [], funds: [], notifications: [], reminderTargets: [] };
const HOUR = 60 * 60 * 1000;

// The session check waits until a test answers it, as on a slow connection.
let answer: (found: typeof user | null) => Promise<void>;
let app: AppState;
function Capture() { app = useApp(); return null; }
function mount(path: string) {
  const location = memoryLocation({ path, record: true });
  render(<Router hook={location.hook} searchHook={location.searchHook}><AppProvider><Capture /><App /></AppProvider></Router>);
  return location;
}
const form = () => screen.queryByRole("heading", { name: "Welcome back" });
const appLoading = () => screen.queryByLabelText("Loading account");

beforeEach(async () => {
  await preloadAll();
  vi.resetAllMocks();
  sessionStorage.clear();
  setViewer(null);
  let resolve: (value: { user: typeof user | null }) => void;
  const check = new Promise<{ user: typeof user | null }>((done) => { resolve = done; });
  answer = (found) => act(async () => { resolve({ user: found }); });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return check;
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 6, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    throw new Error(`Unexpected API request ${path}`);
  });
  vi.mocked(post).mockResolvedValue({ ok: true });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [commune] });
  vi.mocked(loadSnapshot).mockResolvedValue(snapshot);
});
afterEach(cleanup);

describe("while the session is being checked", () => {
  it.each(["/login", "/", "/hub", "/settings"])("%s shows the sign-in form, never the app's loading page", async (path) => {
    const location = mount(path);
    expect(form()).not.toBeNull();
    expect(appLoading()).toBeNull();
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    fireEvent.change(email, { target: { value: "half@typed" } });
    await answer(null);
    await waitFor(() => expect(location.history).toEqual(["/login"]));
    // The same form, with what was typed still in it.
    expect(screen.getByLabelText("Email")).toBe(email);
    expect(email.value).toBe("half@typed");
    expect(appLoading()).toBeNull();
  });

  it.each([["/signup", "Create your account"], ["/forgot-password", "Reset your password"]])("%s shows its form", (path, heading) => {
    mount(path);
    expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    expect(appLoading()).toBeNull();
  });

  it("/login/ is the sign-in page too", () => {
    mount("/login/");
    expect(form()).not.toBeNull();
  });

  it("Log in shows the form even where someone is signed in, then opens the app", async () => {
    localStorage.setItem("commune.signed-in", String(Date.now()));
    const location = mount("/login");
    expect(form()).not.toBeNull();
    expect(appLoading()).toBeNull();
    await answer(user);
    await screen.findByRole("heading", { name: commune.name });
    expect(location.history).toEqual(["/"]);
  });

  it("a session this browser did not know of opens the page asked for, at its own address", async () => {
    const location = mount("/hub");
    expect(form()).not.toBeNull();
    await answer(user);
    await screen.findByRole("heading", { name: commune.name });
    expect(form()).toBeNull();
    expect(location.history).toHaveLength(1);
    expect(location.history![0]).toMatch(/^\/hub/);
  });
});

describe("coming back from Google", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("opens the app without showing the sign-in form again, though the code leaves the address", async () => {
    window.history.replaceState(null, "", "/?neon_auth_session_verifier=one-time-code");
    mount("/hub");
    expect(appLoading()).not.toBeNull();
    window.history.replaceState(null, "", "/");
    act(() => app.setTheme("dark"));
    expect(form()).toBeNull();
    expect(appLoading()).not.toBeNull();
    await answer(user);
    await screen.findByRole("heading", { name: commune.name });
  });
});

describe("a browser someone signed in on", () => {
  it("opens straight into the app on the next visit, and forgets that on signing out", async () => {
    mount("/hub");
    await answer(user);
    await screen.findByRole("heading", { name: commune.name });
    cleanup();
    setViewer(null);
    mount("/hub");
    expect(form()).toBeNull();
    await screen.findByRole("heading", { name: commune.name });
    await act(async () => { await app.signOut(); });
    expect(localStorage.getItem("commune.signed-in")).toBeNull();
    expect(form()).not.toBeNull();
  });

  it.each([[HOUR, false], [8 * 24 * HOUR, true]])("last seen %i ms ago: sign-in first is %s", (age, signInFirst) => {
    localStorage.setItem("commune.signed-in", String(Date.now() - age));
    mount("/hub");
    expect(form() !== null).toBe(signInFirst);
    expect(appLoading() !== null).toBe(!signInFirst);
  });
});
