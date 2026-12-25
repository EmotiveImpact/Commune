import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { click, input, openPreview } from "./preview-fixtures";
vi.hoisted(() => {
  vi.stubEnv("VITE_COMMUNE_LOCAL", "1");
  vi.stubEnv("VITE_COMMUNE_PANTRY", "1");
});

it("opens Pantry from Local, checks a price, saves a voucher and rehearses a food request", async () => {
  const { post } = await openPreview("Local Beta", true);
  await screen.findByText("Pantry", {}, { timeout: 3000 });
  click("Pantry");
  await screen.findByText("Morrisons");
  click("Verify £1.35");
  expect(screen.getAllByText("Checked by neighbours")).toHaveLength(2);
  click("Request in demo");
  click("Save Morrisons");
  click("Saved");
  expect(screen.queryByText("Spare sourdough")).toBeNull();
  click("All Local");
  click("Pantry");
  expect(screen.getByText("Morrisons")).toBeTruthy();
  click("Nearby");
  click("Withdraw demo request");
  click("Add a price");
  input("Price in pounds", "2.12");
  click("Add to sample prices");
  expect(screen.getByText("£2.12")).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
