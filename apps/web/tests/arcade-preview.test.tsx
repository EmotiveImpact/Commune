import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { click, openPreview } from "./preview-fixtures";
import { PATH_SCREEN } from "../src/data/household";
vi.hoisted(() => {
  vi.stubEnv("VITE_COMMUNE_LOCAL", "");
  vi.stubEnv("VITE_COMMUNE_ARCADE", "1");
});

it.each([false, true])("browses Indigo with Local off and no game or account requests (phone %s)", async phone => {
  const { api, post } = await openPreview("Arcade", phone);
  await screen.findByText("by Indigo", {}, { timeout: 4000 });
  expect(PATH_SCREEN["/local"]).toBeUndefined();
  expect(PATH_SCREEN["/arcade"]).toBe("arcade");
  const count = vi.mocked(api).mock.calls.length;
  expect(screen.getByRole("img", { name: "Conga! prototype still" })).toBeTruthy();
  click("Preview Shove Off");
  expect(screen.getByRole("img", { name: "Indigo cast portrait" })).toBeTruthy();
  click("Save for later");
  click("Saved (1)");
  expect(screen.queryByRole("button", { name: "Preview Conga!" })).toBeNull();
  click("All previews");
  click("Preview Go On Then");
  expect(screen.getByText(/An early look/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /play|buy|sign in/i })).toBeNull();
  expect(document.querySelector("#arcade :is(a, iframe, video, canvas)")).toBeNull();
  expect(api).toHaveBeenCalledTimes(count);
  expect(post).not.toHaveBeenCalled();
});
