import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { readReceiptParts, type Seen } from "@commune/receipt/receiptText";
import seen from "../../native/tests/fixtures/receipt-seen.json";
import { App } from "../src/App";
import { preloadAll } from "../src/shell/lazyComponent";
import { AppProvider } from "../src/state";
import { api, post, loadCommunes, loadSnapshot } from "../src/live/api";
import type { Commune, Snapshot } from "../src/live/model";
import { keepablePhoto } from "../src/receipts/photo";
import { readReceipt } from "../src/receipts/reader";
import { forgetReceipts, keepReceipt, receiptOf } from "../src/receipts/store";

/*
 * Adding a bill from its receipt. The photo itself is read by the reader's
 * worker, which jsdom has none of, so these start from what the reader saw in
 * the phone app's sample photos (apps/native/tests/fixtures). What the words
 * come to is checked in apps/native/tests/receipt.test.ts.
 */
vi.mock("../src/live/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/live/api")>()),
  api: vi.fn(), post: vi.fn(), loadCommunes: vi.fn(), loadSnapshot: vi.fn(),
}));
vi.mock("../src/receipts/reader", () => ({ readReceipt: vi.fn(), warmReader: vi.fn(), readerReady: () => true }));
vi.mock("../src/receipts/photo", () => ({ keepablePhoto: vi.fn() }));
vi.mock("../src/receipts/store", () => ({ keepReceipt: vi.fn(), receiptOf: vi.fn(), forgetReceipts: vi.fn() }));

const user = { id: "user-1", name: "Maya Chen", email: "test@example.test", emailVerified: true };
const commune: Commune = { id: "home-1", name: "Our home", kind: "household", currency: "GBP", role: "admin" };
const initial: Snapshot = {
  commune,
  members: [
    { userId: user.id, name: user.name, role: "admin", active: true },
    { userId: "user-2", name: "Theo", role: "member", active: true },
  ],
  expenses: [], funds: [], notes: [], operations: [], notifications: [], reminderTargets: [], sentReminders: [],
  recurringBills: [], splitTemplates: [], activityEvents: [],
};
const PICTURE = "data:image/jpeg;base64,AAAA";
let current: Snapshot;

beforeAll(preloadAll);
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  current = structuredClone(initial);
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/auth/me") return { user };
    if (path === "/reminders/usage") return { totalUsed: 0, totalLimit: 60, recipientLimit: 8, recipientUsage: {}, nextSlotAt: null };
    if (path.endsWith("/invites")) return { invites: [] };
    return { id: "new-id", ok: true };
  });
  vi.mocked(post).mockImplementation(async (to) => to === "/communes/home-1/expenses" ? { id: "expense-9", duplicate: false } : { id: "new-id", ok: true });
  vi.mocked(loadCommunes).mockImplementation(async () => ({ communes: [current.commune] }));
  vi.mocked(loadSnapshot).mockImplementation(async () => current);
  vi.mocked(keepablePhoto).mockResolvedValue(PICTURE);
  vi.mocked(keepReceipt).mockResolvedValue(true);
  vi.mocked(receiptOf).mockResolvedValue(null);
  vi.mocked(forgetReceipts).mockResolvedValue(undefined);
  reads("pub.jpg");
});
afterEach(cleanup);

/** The next photo chosen is read as this sample was, on the given day. */
function reads(sample: string, today = "2026-12-20") {
  vi.mocked(readReceipt).mockImplementation(async () => readReceiptParts([(seen as unknown as Record<string, Seen>)[sample]], { today }));
}
const photo = (name = "receipt.jpg") => new File(["x"], name, { type: "image/jpeg" });
const bills = () => vi.mocked(post).mock.calls.filter(([to]) => to === "/communes/home-1/expenses").map(([, body]) => body as Record<string, unknown>);
const amountOf = (dialog: HTMLElement) => (within(dialog).getByLabelText(/^Amount \(GBP\)/) as HTMLInputElement).value;
const titleOf = (dialog: HTMLElement) => (within(dialog).getByLabelText("What was it for?") as HTMLInputElement).value;

async function openBill() {
  render(<Router hook={memoryLocation({ path: "/expenses", record: true }).hook}><AppProvider><App /></AppProvider></Router>);
  fireEvent.click((await screen.findAllByRole("button", { name: "Add a bill" }))[0]);
  return screen.getByRole("dialog", { name: "Add a bill" });
}
async function choose(dialog: HTMLElement, files = [photo()]) {
  await act(async () => { fireEvent.change(within(dialog).getByLabelText("Choose receipt photos", { selector: "input" }), { target: { files } }); });
}
const save = (dialog: HTMLElement) => act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: /^Add (£|the bill)/ })); });

describe("adding a bill from its receipt", () => {
  it("fills in the amount, the shop and the category, and keeps the photo with the saved bill", async () => {
    const dialog = await openBill();
    await choose(dialog);
    expect(within(dialog).getByText("Read from your receipt")).toBeTruthy();
    expect(amountOf(dialog)).toBe("106.43");
    expect(titleOf(dialog)).toBe("The Golden Lion");
    await save(dialog);
    expect(bills()).toMatchObject([{ title: "The Golden Lion", amountMinor: 10643, category: "Food" }]);
    expect(keepReceipt).toHaveBeenCalledWith("user-1", "expense-9", { photos: [PICTURE], items: null });
  });

  it("never replaces a name or category someone chose", async () => {
    const dialog = await openBill();
    fireEvent.change(within(dialog).getByLabelText("What was it for?"), { target: { value: "Theo’s birthday" } });
    fireEvent.change(within(dialog).getByLabelText("Category"), { target: { value: "Household" } });
    await choose(dialog);
    expect(titleOf(dialog)).toBe("Theo’s birthday");
    expect((within(dialog).getByLabelText("Category") as HTMLSelectElement).value).toBe("Household");
    expect(amountOf(dialog)).toBe("106.43");
  });

  it("takes a photo dropped on the page or pasted", async () => {
    const dialog = await openBill();
    await act(async () => { fireEvent.drop(document.body, { dataTransfer: { types: ["Files"], files: [photo()] } }); });
    expect(amountOf(dialog)).toBe("106.43");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Remove/ }));
    expect(within(dialog).getByText("Got a receipt?")).toBeTruthy();
    vi.mocked(readReceipt).mockClear();
    await act(async () => { fireEvent.paste(document.body, { clipboardData: { files: [photo()] } }); });
    expect(readReceipt).toHaveBeenCalledTimes(1);
  });

  it("leaves the bill to be typed in, photo attached, when this browser can't read it", async () => {
    vi.mocked(readReceipt).mockResolvedValue(null);
    const dialog = await openBill();
    await choose(dialog);
    expect(within(dialog).getByText("Type the amount. The photo stays with the bill.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "By item" })).toBeNull();
  });

  it("says why a file can't be used, and keeps what was there", async () => {
    vi.mocked(keepablePhoto).mockRejectedValue(new Error("Couldn’t open that photo."));
    const dialog = await openBill();
    await choose(dialog);
    expect(within(dialog).getByRole("alert").textContent).toBe("Couldn’t open that photo.");
    expect(readReceipt).not.toHaveBeenCalled();
  });

  it("doesn't convert a receipt in other money, and says to check it", async () => {
    reads("bakery-euros.jpg");
    const dialog = await openBill();
    await choose(dialog);
    expect(within(dialog).getByText("This receipt is in euros")).toBeTruthy();
    expect(within(dialog).getByText("The bill is in pounds, so check the amount.")).toBeTruthy();
  });

  it("asks before closing would lose the receipt", async () => {
    const dialog = await openBill();
    await choose(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel and close" }));
    expect(await screen.findByRole("button", { name: "Discard" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Add a bill" })).toBeTruthy();
  });

  it("says so when the bill is saved but this browser wouldn't keep the photo", async () => {
    vi.mocked(keepReceipt).mockResolvedValue(false);
    const dialog = await openBill();
    await choose(dialog);
    await save(dialog);
    expect((await screen.findAllByText(/This browser couldn’t keep the photo\./)).length).toBeGreaterThan(0);
  });
});

describe("Add a bill opened straight from a link", () => {
  it("shares it between everyone, though the form is there before the people are", async () => {
    let arrive = () => {};
    vi.mocked(loadSnapshot).mockImplementation(() => new Promise((resolve) => { arrive = () => resolve(current); }));
    render(<Router hook={memoryLocation({ path: "/expenses/new?commune=home-1", record: true }).hook}><AppProvider><App /></AppProvider></Router>);
    const dialog = await screen.findByRole("dialog", { name: "Add a bill" });
    await act(async () => arrive());
    expect(Array.from(dialog.querySelectorAll<HTMLInputElement>(".c-split-person input[type=checkbox]")).map((box) => box.checked)).toEqual([true, true]);
  });
});

describe("splitting a bill by who had what", () => {
  async function openItems() {
    const dialog = await openBill();
    await choose(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "By item" }));
    return screen.getByRole("dialog", { name: "Who had what" });
  }
  const lines = (dialog: HTMLElement) => Array.from(dialog.querySelectorAll<HTMLElement>(".c-had-line"));
  function give(dialog: HTMLElement, index: number, ...people: string[]) {
    const line = lines(dialog)[index];
    if (line.getAttribute("aria-expanded") !== "true") fireEvent.click(line);
    for (const name of people) fireEvent.click(within(dialog).getByRole("button", { name, pressed: false }));
  }

  it("saves each person's lines with their part of the service, to the penny", async () => {
    const dialog = await openItems();
    // Everything to Maya, except the pie (£14.50), which is Theo's.
    lines(dialog).forEach((line, index) => give(dialog, index, line.textContent!.includes("Pie") ? "Theo" : "You"));
    expect(within(dialog).getByText("Everything’s picked.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(dialog).getByText("All 10 picked, service included.")).toBeTruthy();
    await save(dialog);
    // £14.50 of £94.60, and the same part of the £11.83 service.
    const shares = Object.fromEntries((bills()[0].shares as Array<{ userId: string; amountMinor: number }>).map((share) => [share.userId, share.amountMinor]));
    expect(shares).toEqual({ "user-1": 9012, "user-2": 1631 });
    const kept = vi.mocked(keepReceipt).mock.calls[0][2];
    expect(kept.items?.lines.find((line) => line.name.includes("Pie"))?.who).toEqual(["Theo"]);
    expect(kept.items?.lines[0].who).toEqual(["You"]);
  });

  it("won't save while an item has nobody, and says how many are left", async () => {
    const dialog = await openItems();
    lines(dialog).slice(1).forEach((_, index) => give(dialog, index + 1, "You"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await save(dialog);
    expect(bills()).toEqual([]);
    expect(within(dialog).getByRole("alert").textContent).toBe("Say who had the last item, or split it another way.");
  });

  it("adds a guest's part to whoever paid", async () => {
    const dialog = await openItems();
    fireEvent.click(lines(dialog)[0]);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Add a guest/ }));
    fireEvent.change(within(dialog).getByLabelText("Their first name"), { target: { value: "Sam Jones" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(within(dialog).getByRole("button", { name: "Sam", pressed: true })).toBeTruthy();
    lines(dialog).slice(1).forEach((_, index) => give(dialog, index + 1, "Theo"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(within(dialog).getByText("Not on Commune, pays you back")).toBeTruthy();
    await save(dialog);
    const shares = bills()[0].shares as Array<{ userId: string; amountMinor: number }>;
    expect(shares.map((share) => share.userId).sort()).toEqual(["user-1", "user-2"]);
    expect(shares.reduce((sum, share) => sum + share.amountMinor, 0)).toBe(10643);
  });

  it("notices when a price is changed and the lines no longer come to the total", async () => {
    const dialog = await openItems();
    fireEvent.click(lines(dialog)[0]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));
    fireEvent.change(within(dialog).getByLabelText("Its price"), { target: { value: "10.50" } });
    expect(within(dialog).getByText("£5.00 short of the total")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Its price"), { target: { value: "15.50" } });
    expect(within(dialog).queryByText(/short of the total/)).toBeNull();
  });

  it("goes back to the bill, not out of it, when the list is closed", async () => {
    const dialog = await openItems();
    fireEvent.click(within(dialog).getByRole("button", { name: "Back to the bill" }));
    expect(screen.getByRole("dialog", { name: "Add a bill" })).toBeTruthy();
    expect(amountOf(dialog)).toBe("106.43");
  });
});
