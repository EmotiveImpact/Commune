import { beforeEach } from "vitest";
import { FEATURES } from "../src/features";

// Funds and Templates are switched off in the app for now (src/features.ts).
// Their tests keep running with both on, so the code stays sound for when
// they come back; tests/features-off.test.tsx checks the app with them off.
beforeEach(() => {
  FEATURES.funds = true;
  FEATURES.templates = true;
});

// Preferences are kept in this browser's local storage (src/live/preferences.ts),
// which jsdom keeps for every test in a file. Each test starts from a browser
// that has kept none, as each file's own sessionStorage.clear() starts a tab.
beforeEach(() => {
  if (typeof localStorage !== "undefined") localStorage.clear();
});

// jsdom has no canvas. Scenes that draw (the street runner) draw nothing in
// tests, without jsdom's "not implemented" message on every render.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
}
