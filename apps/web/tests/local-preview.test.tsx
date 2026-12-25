import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { click, input, openPreview } from "./preview-fixtures";
vi.hoisted(() => vi.stubEnv("VITE_COMMUNE_LOCAL", "1"));

it("rehearses a change, saves, then reviews and confirms independently via the sidebar", async () => {
  const { post } = await openPreview("Local Beta");
  await screen.findByText("Sunday trims in Brixton", {}, { timeout: 4000 });
  click("Change times, 10 am");
  click("10 am");
  click("12.30 pm");
  expect(screen.getByText(/If you save/).textContent).toContain("8 of 8");
  expect(screen.getByText("7", { selector: "strong" })).toBeTruthy();
  click("Save my terms");
  expect(screen.getByText("8", { selector: "strong" })).toBeTruthy();
  expect(screen.getByText("0 confirmed")).toBeTruthy();
  click("Review my place");
  expect(screen.getByText("0 confirmed")).toBeTruthy();
  click("Confirm my demo place");
  expect(screen.getByText("1 confirmed")).toBeTruthy();
  expect(screen.queryByText("Withdraw terms")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("starts a crew from the phone menu, edits the preview and fills two distinct jobs", async () => {
  const { post } = await openPreview("Local Beta", true);
  await screen.findByText("I need");
  click("I need");
  input("What", "a community workshop");
  input(/build a crew/, "Fix shelves\nPaint walls");
  input("Exchange", "pay_out");
  input("Amount in pounds", "6");
  click("Preview plan");
  click("Edit plan");
  click("Preview plan");
  click("Start this demo plan");
  click(/Simulate join · Paint walls/);
  expect(screen.getByText("2 of 3 needed")).toBeTruthy();
  click(/Simulate join · Fix shelves/);
  expect(screen.getByText(/Threshold met/)).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain("workshop");
});
