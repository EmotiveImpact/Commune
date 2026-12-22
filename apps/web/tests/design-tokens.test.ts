// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readStyle = (path: string) => readFileSync(resolve(process.cwd(), "src", path), "utf8");

const styles = {
  shared: readStyle("styles/shared.css"),
  app: readStyle("styles/app.css"),
  primitives: readStyle("styles/design-system.css"),
  hub: readStyle("screens/Hub.css"),
  money: readStyle("screens/Money.css"),
  notes: readStyle("screens/Notes.css"),
  auth: readStyle("styles/auth.css"),
};

function declarations(sheet: keyof typeof styles, selector: string) {
  const source = `\n${styles[sheet]}`;
  const start = source.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`Missing ${selector} in ${sheet}`);
  return source.slice(source.indexOf("{", start) + 1, source.indexOf("}", start));
}

describe("shared page header contract", () => {
  it("keeps Hub header styling in the shared shell, including responsive rules", () => {
    expect(styles.hub).not.toMatch(/\.hub-editorial\s+\.a-header(?:\b|[-\s])/);
    expect(declarations("app", ".a-header")).toContain("padding: 12px 28px;");
    expect(declarations("app", ".a-header")).toContain("color: var(--ink);");
    expect(declarations("primitives", ".a-header-title h1")).toContain("font-size: 24px;");
    expect(declarations("primitives", ".a-header-title h1")).toContain("font-weight: 400;");
  });
});

describe("Settle share action alignment", () => {
  it("right-aligns the buttons and their guidance while allowing narrow rows to wrap", () => {
    const actions = declarations("money", ".c-settle-column .a-row-actions");
    expect(actions).toContain("display: flex;");
    expect(actions).toContain("justify-content: flex-end;");
    expect(actions).toContain("gap: 8px;");
    expect(actions).toContain("flex-wrap: wrap;");
    expect(declarations("money", ".c-settle-column .c-action-hint")).toContain("text-align: right;");
  });
});

describe("pop-up action rows", () => {
  it.each([
    ["app", ".a-window .a-field-row"],
    ["primitives", ":is(.c-product-dialog, .c-reminder-dialog) .a-field-row"],
  ] as const)("keeps the buttons on the right in %s %s", (sheet, selector) => {
    expect(declarations(sheet, selector)).toContain("justify-content: flex-end;");
  });

  // The filled button is written last, so it is last on screen and for the keyboard.
  it.each(["windows/Windows.tsx", "windows/OperationsWindows.tsx", "windows/AnnouncementWindows.tsx",
    "ui/Receipts.tsx", "ui/ExpenseChange.tsx", "ui/ReminderConfirm.tsx", "ui/SignInSettings.tsx", "ui/NoteHistory.tsx", "ui/PayLinks.tsx"])(
    "puts the main button last in %s", (path) => {
      const rows = readStyle(path).split(/className="(?:a-field-row|a-field-row operation-actions|c-expense-actions)">/).slice(1)
        .map((row) => row.slice(0, row.indexOf("</div>")));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const main = Math.max(row.lastIndexOf('className="a-btn"'), row.lastIndexOf('className="a-btn danger"'), row.search(/<Button (?!variant="secondary")/));
        const second = Math.max(row.lastIndexOf('className="a-btn ghost"'), row.lastIndexOf('<Button variant="secondary"'));
        if (main >= 0 && second >= 0) expect(main, row).toBeGreaterThan(second);
      }
    });
});

describe("shared corner contracts", () => {
  it("defines a single control/surface family with legacy aliases", () => {
    expect(styles.shared).toContain("--radius-control: 9px;");
    expect(styles.shared).toContain("--radius-surface: 24px;");
    expect(styles.shared).toContain("--radius: var(--radius-surface);");
    expect(styles.shared).toContain("--radius-sm: var(--radius-control);");
    expect(styles.primitives).not.toMatch(/--radius(?:-sm)?:\s*\d/);
  });

  it.each([
    ["app", ".a-field textarea"],
    ["auth", ".commune-auth-field input"],
  ] as const)("uses the control token for a field to type in: %s %s", (sheet, selector) => {
    expect(declarations(sheet, selector)).toContain("border-radius: var(--radius-control);");
  });

  it.each([
    ["app", ".a-btn"],
    ["app", ".a-icon-btn"],
    ["app", ".a-window-x"],
    ["app", ".a-search"],
    ["primitives", ".c-dialog-close"],
    ["hub", ".c-hub-button"],
    ["hub", ".c-hub-settings"],
    ["notes", ".notes-toolbar select"],
    ["notes", ".note-icon-button"],
    ["auth", ".commune-auth-btn"],
  ] as const)("makes buttons and search round: %s %s", (sheet, selector) => {
    expect(declarations(sheet, selector)).toContain("border-radius: var(--radius-pill);");
  });

  it("gives the main button and whatever is switched on the one green", () => {
    for (const [sheet, selector] of [
      ["auth", ".commune-auth-btn"],
      ["app", ".ops-cuts button.is-on"],
      ["app", '.a-switch[aria-checked="true"]'],
    ] as const) expect(declarations(sheet, selector)).toContain("background: var(--action);");
  });

  it.each([
    ["app", ".a-window-frame"],
    ["primitives", ".c-product-dialog"],
    ["hub", ".c-hub-identity"],
    ["hub", ".c-hub-panel"],
    ["money", ".c-expense-entry"],
    ["money", ".c-reminder-dialog"],
    ["notes", ".note-tile"],
    ["notes", ".note-reader"],
  ] as const)("uses the surface token for %s %s", (sheet, selector) => {
    expect(declarations(sheet, selector)).toContain("border-radius: var(--radius-surface);");
  });

  it("keeps portraits and status labels intentionally round", () => {
    expect(declarations("shared", ".avatar")).toContain("border-radius: var(--radius-pill);");
    expect(declarations("shared", ".pill")).toContain("border-radius: var(--radius-pill);");
    expect(declarations("app", ".a-icon-btn.a-you-btn")).toContain("border-radius: var(--radius-pill);");
  });

  it("uses the surface token for the top corners of narrow dialog sheets", () => {
    expect(declarations("app", ".a-body.is-native .a-window-frame")).toContain(
      "border-radius: var(--radius-surface) var(--radius-surface) 0 0;",
    );
    expect(styles.app.includes("border-radius: 20px 20px 0 0;")).toBe(false);
  });
});
