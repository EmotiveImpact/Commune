import { afterEach, afterAll, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { App } from "../src/App";
import { AppProvider } from "../src/state";
import { api, loadCommunes, post } from "../src/live/api";

vi.mock("../src/live/api", async original => ({
  ...await original<typeof import("../src/live/api")>(),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));

const scroll = Element.prototype.scrollIntoView;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = scroll;
});
afterAll(() => vi.unstubAllEnvs());

export const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
export const input = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });

export async function openPreview(name: string, phone = false) {
  vi.clearAllMocks();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: !phone && query === "(min-width: 1100px)" }));
  vi.mocked(api).mockImplementation(async path => {
    if (path === "/auth/me") return { user: { id: "sample", name: "Viewer", email: "viewer@example.test", emailVerified: true } };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 6, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    throw new Error(`Unexpected API request ${path}`);
  });
  vi.mocked(loadCommunes).mockResolvedValue({ communes: [] });
  const router = memoryLocation({ path: "/", record: true });
  render(<Router hook={router.hook}><AppProvider><App /></AppProvider></Router>);
  if (phone) fireEvent.click(await screen.findByRole("button", { name: "Menu" }, { timeout: 4000 }));
  const scope = phone ? within(await screen.findByRole("dialog", { name: "Menu" })) : screen;
  fireEvent.click(await scope.findByRole("button", { name }, { timeout: 4000 }));
  return { router, api, post };
}
