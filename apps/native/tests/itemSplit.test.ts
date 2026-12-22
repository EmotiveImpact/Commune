// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addLine, claim, editExtra, editLine, itemSplit, removeLine, shareOut, splitLine, toggleClaim, type Claims } from "../src/lib/itemSplit";
import { readReceiptText, type ReceiptItems, type Seen } from "../src/lib/receiptText";
import { billItems, itemShares, parseBillItems, parseBillItemsList } from "../src/lib/billItems";
import sampleReads from "./fixtures/receipt-seen.json";

const pub = readReceiptText((sampleReads as unknown as Record<string, Seen>)["pub.jpg"], { today: "2026-12-20" });
const PUB = pub.items!;
const ORDER = ["maya", "jp", "mei", "kofi"];
// Who had what at The Golden Lion, as in the drawing: Maya and Mei share the second pudding.
const TABLE: Claims = { 0: ["jp"], 1: ["kofi"], 2: ["mei"], 3: ["maya"], 4: ["jp"], 5: ["mei"], 6: ["kofi"], 7: ["maya"], 8: ["jp"], 9: ["maya", "mei"] };

describe("sharing out pennies", () => {
  it("always comes to the amount, largest remainder first, ties to whoever comes first", () => {
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareOut(1183, [2045, 2880, 2405, 2130])).toEqual([256, 360, 301, 266]);
    expect(shareOut(-200, [3, 1])).toEqual([-150, -50]);
    expect(shareOut(5, [0, 0])).toEqual([3, 2]);
    for (let amount = 1; amount < 400; amount += 37) expect(shareOut(amount, [7, 3, 11, 1]).reduce((a, b) => a + b, 0)).toBe(amount);
  });
});

describe("splitting by what each person had", () => {
  it("gives the drawing's figures: each person's things plus their part of the service", () => {
    const got = itemSplit(PUB, TABLE, 10643, ORDER);
    expect(got.shares).toEqual([{ userId: "maya", amountMinor: 2301 }, { userId: "jp", amountMinor: 3240 }, { userId: "mei", amountMinor: 2706 }, { userId: "kofi", amountMinor: 2396 }]);
    expect(got.parts.kofi).toEqual({ itemsMinor: 2130, extrasMinor: 266 });
    expect(got).toMatchObject({ untaken: 0, offByMinor: 0 });
  });

  it("can share the service equally instead", () => {
    const got = itemSplit(PUB, TABLE, 10643, ORDER, "equally");
    expect(got.shares!.map((share) => share.amountMinor)).toEqual([2045 + 296, 2880 + 296, 2405 + 296, 2130 + 295]);
  });

  it("gives no shares while a line is untaken, and says how many", () => {
    const { 3: _, 7: __, ...some } = TABLE;
    const got = itemSplit(PUB, some, 10643, ORDER);
    expect(got.shares).toBeNull();
    expect(got.untaken).toBe(2);
  });

  it("gives no shares when the lines don't come to the total, and says by how much", () => {
    const got = itemSplit(PUB, TABLE, 10700, ORDER);
    expect(got.shares).toBeNull();
    expect(got.offByMinor).toBe(-57);
  });

  it("leaves out anyone who had nothing, and ignores someone not on the bill", () => {
    const items: ReceiptItems = { lines: [{ name: "Pizza", minor: 1000, group: 0, unit: 0, units: 1 }], extras: [] };
    expect(itemSplit(items, { 0: ["mei", "stranger"] }, 1000, ORDER).shares).toEqual([{ userId: "mei", amountMinor: 1000 }]);
  });

  it("shares a discount the same way, so it comes off everyone's part", () => {
    const items: ReceiptItems = { lines: [{ name: "Pizza", minor: 1200, group: 0, unit: 0, units: 1 }, { name: "Salad", minor: 800, group: 1, unit: 0, units: 1 }],
      extras: [{ kind: "discount", name: "Discount", minor: -200 }] };
    expect(itemSplit(items, { 0: ["maya"], 1: ["jp"] }, 1800, ORDER).shares).toEqual([{ userId: "maya", amountMinor: 1080 }, { userId: "jp", amountMinor: 720 }]);
  });
});

describe("fixing the list by hand", () => {
  it("splits a line in two and keeps who had it on the first", () => {
    const one: ReceiptItems = { lines: [{ name: "Nachos", minor: 901, group: 0, unit: 0, units: 1 }, { name: "Cola", minor: 300, group: 1, unit: 0, units: 1 }], extras: [] };
    const got = splitLine(one, { 0: ["maya"], 1: ["jp"] }, 0, 2);
    expect(got.items.lines).toEqual([{ name: "Nachos", minor: 451, group: 0, unit: 0, units: 2 }, { name: "Nachos", minor: 450, group: 0, unit: 1, units: 2 },
      { name: "Cola", minor: 300, group: 1, unit: 0, units: 1 }]);
    expect(got.claims).toEqual({ 0: ["maya"], 2: ["jp"] });
  });

  it("removes a misread line and moves the others' ticks with them", () => {
    const got = removeLine(PUB, TABLE, 0);
    expect(got.items.lines[0]).toMatchObject({ name: "Fish and chips", unit: 0, units: 1 });
    expect(got.claims[0]).toEqual(["kofi"]);
    expect(Object.keys(got.claims)).toHaveLength(9);
  });

  it("renames a whole group, reprices one line, adds a missed one and changes an extra", () => {
    let items = editLine(PUB, 4, { name: "IPA" });
    expect(items.lines.filter((line) => line.name === "IPA")).toHaveLength(3);
    items = editLine(items, 4, { minor: 600 });
    expect(items.lines.slice(4, 7).map((line) => line.minor)).toEqual([600, 580, 580]);
    items = addLine(items, "Chips", 450);
    expect(items.lines.at(-1)).toEqual({ name: "Chips", minor: 450, group: 6, unit: 0, units: 1 });
    expect(editExtra(items, 0, 0).extras[0].minor).toBe(0);
    expect(editExtra(items, 0, null).extras).toEqual([]);
  });

  it("ticks and unticks one person, and hands a line to several", () => {
    let claims = toggleClaim({}, 2, "mei");
    claims = toggleClaim(claims, 2, "jp");
    expect(claims[2]).toEqual(["mei", "jp"]);
    expect(toggleClaim(toggleClaim(claims, 2, "jp"), 2, "mei")[2]).toBeUndefined();
    expect(claim(claims, 2, [])).toEqual({});
  });
});

describe("keeping who had what with the bill", () => {
  it("adds a guest's part to whoever paid, since only housemates can be on a bill", () => {
    const claims: Claims = { ...TABLE, 1: ["guest:Kofi"], 6: ["guest:Kofi"] };
    const got = itemShares(PUB, claims, 10643, ["maya", "jp", "mei"], ["guest:Kofi"], "maya", "what-they-had");
    expect(got.shares).toEqual([{ userId: "maya", amountMinor: 2301 + 2396 }, { userId: "jp", amountMinor: 3240 }, { userId: "mei", amountMinor: 2706 }]);
    expect(got.split.parts["guest:Kofi"]).toEqual({ itemsMinor: 2130, extrasMinor: 266 });
  });

  it("puts the payer on the bill for a guest's part even when the payer had nothing", () => {
    const items: ReceiptItems = { lines: [{ name: "Pizza", minor: 1000, group: 0, unit: 0, units: 1 }, { name: "Cola", minor: 300, group: 1, unit: 0, units: 1 }], extras: [] };
    const got = itemShares(items, { 0: ["jp"], 1: ["guest:Ola"] }, 1300, ["maya", "jp"], ["guest:Ola"], "maya", "what-they-had");
    expect(got.shares).toEqual([{ userId: "maya", amountMinor: 300 }, { userId: "jp", amountMinor: 1000 }]);
  });

  it("keeps names with each line and reads back only what looks like a record", () => {
    const names: Record<string, string> = { maya: "Maya Chen", jp: "Jean Phil", mei: "Mei", kofi: "Kofi" };
    const record = billItems(PUB, TABLE, "what-they-had", (id) => names[id]);
    expect(record.lines[9]).toEqual({ name: "Sticky toffee pudding", minor: 750, who: ["Maya Chen", "Mei"] });
    expect(record.extras).toEqual([{ name: "Service 12.5%", minor: 1183 }]);
    expect(parseBillItemsList(JSON.stringify({ "exp-1": record, "exp-2": { lines: "no" }, "": record }))).toEqual({ "exp-1": record });
    expect(parseBillItems({ lines: [{ name: "x", minor: 1.5, who: [] }], extras: [] })).toBeNull();
    expect(parseBillItemsList("not json")).toEqual({});
  });
});
