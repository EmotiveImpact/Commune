// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const html = readFileSync(resolve(process.cwd(), "reference/decision-games/index.html"), "utf8");
let dom: JSDOM;
const find = (selector: string) => dom.window.document.querySelector(selector) as HTMLElement;
const press = (selector: string) => {
  const el = find(selector) as HTMLButtonElement;
  expect(el).toBeTruthy();
  expect(el.disabled).not.toBe(true);
  el.click();
};
const isHidden = (selector: string) => find(selector).hidden;
const disabled = (selector: string) => (find(selector) as HTMLButtonElement).disabled;
const optIn = (id: string) => (find('[data-member="' + id + '"]') as HTMLInputElement).click();
const vote = (name: string) => {
  const target = [...dom.window.document.querySelectorAll<HTMLButtonElement>("#game-area button")]
    .find(el => el.textContent === name);
  expect(target).toBeTruthy();
  target!.click();
};
const agree = (id: string) => press('[data-person="' + id + '"][data-value="agree"]');
const all = ["sam", "maya", "alex", "leah"];
beforeEach(() => {
  dom = new JSDOM(html, {
    url: "http://localhost:3000/reference/decision-games/index.html",
    runScripts: "dangerously",
  });
});
afterEach(() => dom.window.close());

describe("private decision-games reference", () => {
  it("starts with nobody volunteered, no live action, and the existing split accessible", () => {
    expect([...dom.window.document.querySelectorAll<HTMLInputElement>("#people input")].every(el => !el.checked)).toBe(true);
    expect(disabled("#start")).toBe(true);
    press("#manual");
    expect(find("#game-area").textContent).toContain("Nobody has volunteered");
    press("#game-back");
    press("#setup-split");
    expect(find("#done-title").textContent).toBe("No new agreement");
    expect(find("#done-copy").textContent).toContain("nothing has been recorded or charged");
  });
  it("only suggests an opted-in member, and all four separate demo responses are required", () => {
    optIn("maya");
    expect(disabled("#start")).toBe(true);
    press("#manual");
    vote("MMaya"); // the button includes an initial badge
    expect(find("#suggestion").textContent).toContain("Maya is suggested");
    expect(disabled("#confirm")).toBe(true);
    for (const id of all.slice(0, 3)) agree(id);
    expect(disabled("#confirm")).toBe(true);
    press('[data-person="leah"][data-value="decline"]');
    expect(disabled("#confirm")).toBe(true);
    expect(find("#review-result").textContent).toContain("No agreement");
    agree("leah");
    expect(disabled("#confirm")).toBe(false);
    press("#confirm");
    expect(find("#done-copy").textContent).toContain("No expense, confirmation, payment, debt or account record was created");
  });
  it("clears consent and votes when changing routes or restarting", () => {
    optIn("sam");
    optIn("alex");
    press("#manual");
    vote("SSam");
    agree("sam");
    press("#review-manual");
    vote("AAlex");
    expect(find("#review-result").textContent).toContain("0 of 4");
    press("#review-split");
    press("#reset");
    expect(disabled("#start")).toBe(true);
    expect([...dom.window.document.querySelectorAll<HTMLInputElement>("#people input")].every(el => !el.checked)).toBe(true);
  });
  it("draws only from willing people", () => {
    optIn("sam"); optIn("maya");
    press("#start");
    vote("Reveal a suggestion");
    expect(find("#suggestion").textContent).toMatch(/Sam is suggested|Maya is suggested/);
    expect(disabled("#confirm")).toBe(true);
  });
  it("treats a tied vote as no automatic suggestion", () => {
    optIn("sam"); optIn("maya"); optIn("alex");
    press('[data-method="vote"]'); press("#start");
    vote("Sam"); vote("Maya"); vote("Abstain");
    expect(find("#game-area").textContent).toContain("No single suggestion");
    expect(isHidden("#review")).toBe(true);
  });
  it("offers the next willing member in fixed rotation without a new obligation", () => {
    optIn("sam"); optIn("alex");
    press('[data-method="turn"]'); press("#start");
    vote("Suggest Alex");
    expect(find("#suggestion").textContent).toContain("Alex is suggested");
    expect(disabled("#confirm")).toBe(true);
  });
  it("is a reference-only non-networked design and preserves the original fixture", () => {
    expect(html).toContain('name="robots" content="noindex,nofollow"');
    expect(html).toContain("Already agreed");
    expect(html).toContain("£12.00 each × 4");
    const script = dom.window.document.querySelector("script")!.textContent!;
    expect(script).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|WebSocket|\.submit\s*\(/);
    expect(html).not.toMatch(/<form|<script[^>]+src=|<iframe/i);
  });
});
