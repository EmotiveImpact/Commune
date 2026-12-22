import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SplitMethod } from "@commune/core";
import type { LiveHub } from "../src/live/model";
import { SplitEditor } from "../src/ui/SplitEditor";

vi.mock("../src/state", () => ({ useApp: () => ({ you: { id: "first", name: "Alex", initials: "AL" }, session: { userId: "first" }, places: [] }) }));

const members: LiveHub["members"] = [
  { userId: "first", name: "Alex", ini: "AL", cls: "alex", meta: "Admin", bal: "Even" },
  { userId: "second", name: "Jordan with a longer household member name", ini: "JO", cls: "jordan", meta: "Member", bal: "Even" },
];

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [included, setIncluded] = useState(["first", "second"]);
  const [method, setMethod] = useState<SplitMethod>("Equal");
  const [values, setValues] = useState<Record<string, string>>({ first: "12.01", second: "12.00" });
  return (
    <SplitEditor
      members={members}
      includedIds={included}
      onIncludedIds={setIncluded}
      method={method}
      onMethod={setMethod}
      values={values}
      onValues={setValues}
      amountMinor={2401}
      currency="GBP"
      disabled={disabled}
    />
  );
}

afterEach(cleanup);

const METHODS = { Equal: "Equally", Exact: "By amount", Percentage: "By percentage", Shares: "By shares" } as const;
const lines = (container: HTMLElement) => Array.from(container.querySelectorAll(".c-split-person"));
const amounts = (container: HTMLElement) => lines(container).map((line) => line.querySelector(".c-split-amount")?.textContent);

describe("the split on a bill's slip", () => {
  it.each(["Equal", "Exact", "Percentage", "Shares"] as const)("keeps one line for each person and says what each comes to for %s", (method) => {
    const { container } = render(<Harness />);
    const before = lines(container);
    if (method !== "Equal") fireEvent.click(screen.getByRole("button", { name: METHODS[method] }));
    if (method === "Percentage" || method === "Shares") {
      const value = method === "Percentage" ? "50" : "1";
      for (const member of members)
        fireEvent.change(screen.getByLabelText(`${member.name} ${METHODS[method].toLowerCase()}`), { target: { value } });
    }
    expect(lines(container)).toEqual(before);
    expect(screen.queryAllByRole("textbox")).toHaveLength(method === "Equal" ? 0 : 2);
    // A typed amount is its own answer, already split to begin with.
    if (method === "Exact") {
      expect((screen.getAllByRole("textbox") as HTMLInputElement[]).map((field) => field.value)).toEqual(["12.01", "12.00"]);
      expect(screen.getByText("Adds up to the total.")).toBeTruthy();
    } else expect(amounts(container)).toEqual(["£12.01", "£12.00"]);
  });

  it("says what is wrong without showing a guessed allocation", () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "By percentage" }));
    expect(screen.getByText("Percentages must add up to 100%.")).toBeTruthy();
    expect(amounts(container)).toEqual(["–", "–"]);
  });

  it("says how much is left to share out, or how much too much, as amounts are typed", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "By amount" }));
    fireEvent.change(screen.getByLabelText("Alex by amount"), { target: { value: "10" } });
    expect(screen.getByText("£2.01 still to share out.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Alex by amount"), { target: { value: "13" } });
    expect(screen.getByText("£0.99 more than the total.")).toBeTruthy();
  });

  it("keeps a line for someone left out, with nothing to type and nothing to pay", () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "By amount" }));
    fireEvent.click(screen.getByRole("checkbox", { name: `Include ${members[1].name}` }));
    expect(lines(container)).toHaveLength(2);
    expect(screen.queryByLabelText(`${members[1].name} by amount`)).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByText("Not sharing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Equally" }));
    expect(amounts(container)).toEqual(["£24.01", "–"]);
  });

  it("continues to disable all split controls while saving", () => {
    render(<Harness disabled />);
    expect(screen.getByRole("group", { name: "Who shares it" }).matches(":disabled")).toBe(true);
    expect(screen.getAllByRole("button").every((button) => button.matches(":disabled"))).toBe(true);
    expect(screen.getAllByRole("checkbox").every((checkbox) => checkbox.matches(":disabled"))).toBe(true);
  });
});
