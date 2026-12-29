import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JobPage } from "../src/operators/JobPage";

const token = "a".repeat(64);
const job = (over = {}) => ({
  operator: "Maple Housing", to: "Dave’s Plumbing", title: "No hot water", status: "new", version: 4, today: "2026-12-29", reference: "P-1201", building: "North block",
  detail: "The boiler clicks.", urgent: true, note: "Keys at the office.", sentAt: "2026-12-29T09:00:00Z", bookedOn: null, bookedFrom: null, photo: false, ...over,
});
let answers: [number, unknown][];
const asked: [string, RequestInit][] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    asked.push([url, init]);
    const next = answers.shift();
    if (!next) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(next[1]), { status: next[0] });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = () => act(async () => { render(<JobPage token={token} />); });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const page = () => screen.getByRole("main").textContent;

it("shows the one job and books a day with the version it was read at", async () => {
  answers = [[200, job()], [200, job({ status: "booked", version: 5, bookedOn: "2026-12-30", bookedFrom: 9 })]];
  await open();
  expect(page()).toContain("P-1201, North block");
  expect(page()).toContain("Keys at the office.");
  await press("Tell them");
  expect(asked[1][0]).toBe(`/api/jobs/${token}`);
  expect(JSON.parse(String(asked[1][1].body))).toEqual({ version: 4, on: "2026-12-30", from: 9 });
  expect(page()).toContain("You’re booked");
});

it("asks before marking it fixed, then shows nothing more of the home", async () => {
  answers = [[200, job()], [200, { operator: "Maple Housing", to: "Dave’s Plumbing", title: "No hot water", status: "fixed", version: 5, today: "2026-12-29", fixedOn: "2026-12-29" }]];
  await open();
  await press("It’s already fixed");
  expect(asked).toHaveLength(1);
  await press("Yes, it’s fixed");
  expect(JSON.parse(String(asked[1][1].body))).toEqual({ version: 4, fixed: true });
  expect(page()).toContain("All done.");
  expect(page()).not.toContain("P-1201");
});

it("says an ended link has ended, and that a lost connection can be tried again", async () => {
  answers = [[404, { error: "This link has ended." }]];
  await open();
  expect(screen.getByRole("alert").textContent).toContain("This link has ended.");
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  answers = [];
  await open();
  answers = [[200, job()]];
  await press("Try again");
  expect(page()).toContain("No hot water");
});

it("reloads the job when the landlord changed it since, and says so", async () => {
  answers = [[200, job()], [409, { error: "This has changed. Have another look.", changed: true }], [200, job({ status: "booked", version: 6, bookedOn: "2027-01-04", bookedFrom: 13 })]];
  await open();
  await press("Tell them");
  expect(page()).toContain("You’re booked");
  expect(screen.getByRole("alert").textContent).toContain("This has changed.");
});
