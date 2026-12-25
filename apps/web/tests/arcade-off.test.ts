// @vitest-environment node
import { expect, it } from "vitest";
import { PATH_SCREEN } from "../src/data/household";
import { enabledPreviews } from "../src/previews";

it("hides the Arcade destination and direct address by default", () => {
  expect(PATH_SCREEN["/arcade"]).toBeUndefined();
  expect(enabledPreviews.some(row => row.id === "arcade")).toBe(false);
});
