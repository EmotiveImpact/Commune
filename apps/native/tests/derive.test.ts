import { describe, expect, it } from "vitest";
import { demoBackend } from "../src/lib/demo";
import { aheadBy, billMonths, billPeople, billStand, findShares, paidAllOutcome, payAllShares, settleLines, settlePeople, byBillDate, essentials, feed, hubMoneyLine, hubStanding, needs, needsYou, owedTotals, oweTotals, people, recorded, settle, standing, standingClause, statusFor, tilePulse, undatedLine, waiting, week, weekSentence } from "../src/lib/derive";
import { amountShares, equalShares, moneyList, monthLabel, parseAmount } from "../src/lib/format";
import { parsePayLinks, payLinkHref } from "../src/lib/payLinks";
import type { Snapshot } from "../src/lib/types";

// Saturday 11 October 2026, the prototype's day.
const TODAY = "2026-10-11";

async function load() {
  const backend = demoBackend(() => TODAY);
  const user = (await backend.me())!;
  const snapshots: Snapshot[] = await Promise.all((await backend.communes()).map((commune) => backend.snapshot(commune)));
  return { backend, user, snapshots };
}

describe("what Maya has to do", () => {
  it("lists her shares and her turns, overdue first", async () => {
    const { user, snapshots } = await load();
    const items = needs(snapshots, user.id, TODAY);
    expect(items.map((item) => item.title)).toEqual([
      "Printer ink", "Broadband", "Put the bins out", "Hoover the stairs", "British Gas", "Cleaning supplies", "Pizza night",
    ]);
    expect(items[0]).toMatchObject({ kind: "share", amountMinor: 1600, payerName: "Theo", band: "Overdue", status: { text: "6 days overdue", tone: "late" } });
    expect(items[2]).toMatchObject({ kind: "task", status: { text: "Due yesterday" } });
    expect(items.at(-1)).toMatchObject({ band: "No due date", status: { text: "No due date" } });
  });

  it("puts everything after the next step in one list: late first, then payments to confirm, then the rest", async () => {
    const { user, snapshots } = await load();
    const mine = needs(snapshots, user.id, TODAY);
    const list = needsYou(mine.slice(1), waiting(snapshots, user.id, TODAY));
    expect(list.items.map((item) => item.kind === "need" ? item.need.title : `confirm ${item.entry.title}`)).toEqual([
      "Broadband", "Put the bins out", "confirm Big Tesco shop", "Hoover the stairs", "British Gas", "Cleaning supplies",
    ]);
    expect(list.undated.map((need) => need.title)).toEqual(["Pizza night"]);
    expect(undatedLine(list.undated)).toBe("Pizza night, £13.50, has no due date.");
    expect(undatedLine([...list.undated, { ...list.undated[0], title: "Takeaway" }])).toBe("Pizza night and Takeaway, £27.00 in all, have no due date.");
  });

  it("lists bills with no due date when nothing else needs you", async () => {
    const { user, snapshots } = await load();
    const undated = needs(snapshots, user.id, TODAY).filter((need) => need.band === "No due date");
    const list = needsYou(undated, []);
    expect(list.items.map((item) => item.key)).toEqual(undated.map((need) => need.key));
    expect(list.undated).toEqual([]);
  });

  it("puts the Hub's one money thing first: a late bill, then a payment to confirm", async () => {
    const { user, snapshots } = await load();
    const park = "demo-park";
    const shares = needs(snapshots, user.id, TODAY).filter((need) => need.kind === "share" && need.communeId === park);
    const owed = waiting(snapshots, user.id, TODAY).filter((entry) => entry.communeId === park);
    const first = needsYou(shares, owed).items[0];
    expect(first.kind === "need" && first.need.title).toBe("Broadband");
    const next = needsYou(shares.filter((need) => need.title !== "Broadband"), owed).items[0];
    expect(next.kind === "confirm" && next.entry.title).toBe("Big Tesco shop");
  });

  it("says where you stand in one commune", () => {
    expect(hubStanding(7335, 18180, "GBP", "14 Park Street")).toBe("All told you’re £108.45 ahead in 14 Park Street.");
    expect(hubStanding(1600, 0, "GBP", "Studio East")).toBe("All told you’re £16.00 behind in Studio East.");
    expect(hubStanding(500, 500, "GBP", "Studio East")).toBe("All told you’re even in Studio East.");
    expect(hubStanding(0, 0, "EUR", "Lisbon")).toBe("Nothing is owed either way in Lisbon.");
  });

  it("keeps pounds and euros apart", async () => {
    const { user, snapshots } = await load();
    const owed = waiting(snapshots, user.id, TODAY);
    expect(oweTotals(needs(snapshots, user.id, TODAY))).toEqual({ GBP: 1600 + 1200 + 4200 + 585 + 1350 });
    const totals = owedTotals(owed);
    expect(totals.EUR).toBe(32000);
    expect(totals.GBP).toBe(2160 * 3 + 3900 * 3);
    expect(moneyList(totals)).toBe("£181.80 and €320.00");
  });

  it("shows Jean Phil's report for Maya to confirm, and stops asking Maya to nudge him", async () => {
    const { user, snapshots } = await load();
    const tesco = waiting(snapshots, user.id, TODAY).find((entry) => entry.title === "Big Tesco shop")!;
    const jordan = tesco.debtors.find((debtor) => debtor.name === "Jean Phil")!;
    expect(jordan.pending?.amountMinor).toBe(2160);
    expect(tesco.debtors.filter((debtor) => debtor.canNudge && !debtor.pending)).toHaveLength(2);
    const people = settle([], waiting(snapshots, user.id, TODAY)).owedToYou;
    expect(people.find((row) => row.name === "Mei" && row.currency === "EUR")?.amountMinor).toBe(32000);
  });
});

describe("recording a payment", () => {
  it("moves the share out of Needs you until the bill payer confirms it", async () => {
    const { backend, user, snapshots } = await load();
    const ink = needs(snapshots, user.id, TODAY).find((item) => item.title === "Printer ink")!;
    if (ink.kind !== "share") throw new Error("expected a share");
    await backend.reportPayment(ink.shareId, { amountMinor: 1600, sentOn: TODAY, reference: null, requestId: "r1" });
    const studio = await backend.snapshot(snapshots[1].commune);
    const after = [snapshots[0], studio, snapshots[2]];
    expect(needs(after, user.id, TODAY).some((item) => item.title === "Printer ink")).toBe(false);
    const mine = recorded(after, user.id);
    expect(mine).toHaveLength(1);
    expect(standing(studio, needs(after, user.id, TODAY), waiting(after, user.id, TODAY), mine))
      .toEqual({ line: "All recorded", state: { text: "Waiting to confirm", tone: "plain" } });
  });

  it("only changes a balance when the bill payer confirms", async () => {
    const { backend, user, snapshots } = await load();
    const report = waiting(snapshots, user.id, TODAY).flatMap((entry) => entry.debtors).find((debtor) => debtor.pending)!.pending!;
    await backend.resolveReport(report.id, "confirm", "r2");
    const park = await backend.snapshot(snapshots[0].commune);
    const tesco = waiting([park], user.id, TODAY).find((entry) => entry.title === "Big Tesco shop")!;
    expect(tesco.debtors.map((debtor) => debtor.name)).toEqual(["Mei", "Theo"]);
  });
});

describe("helpers", () => {
  it("words due dates the way the prototype does", () => {
    expect(statusFor("2026-10-10", TODAY)).toEqual({ text: "1 day overdue", tone: "late" });
    expect(statusFor("2026-10-11", TODAY)).toEqual({ text: "Today", tone: "attention" });
    expect(statusFor("2026-10-15", TODAY)).toEqual({ text: "Due Thu", tone: "plain" });
    expect(statusFor("2026-10-23", TODAY)).toEqual({ text: "Due Fri 23 Oct", tone: "plain" });
  });
  it("splits pennies fairly and reads typed amounts", () => {
    expect(equalShares(1000, ["a", "b", "c"]).map((share) => share.amountMinor)).toEqual([334, 333, 333]);
    expect(parseAmount("£16")).toBe(1600);
    expect(parseAmount("16.5")).toBe(1650);
    expect(parseAmount("16.555")).toBeNull();
    expect(parseAmount("0")).toBeNull();
  });
  it("fills the amount into a Monzo link", () => {
    expect(payLinkHref({ provider: "monzo", handle: "theo", accountName: null, sortCode: null, accountNumber: null }, 1600, "GBP", "Printer ink"))
      .toEqual({ href: "https://monzo.me/theo/16.00?d=Printer%20ink", amountFilled: true });
  });
});

describe("the Hub at a glance", () => {
  const park = (snapshots: Snapshot[]) => snapshots.find((item) => item.commune.id === "demo-park")!;

  it("tells one money story: what you owe, what you're owed, and where that leaves you", async () => {
    const { user, snapshots } = await load();
    const owe = oweTotals(needs(snapshots, user.id, TODAY));
    const owed = owedTotals(waiting(snapshots, user.id, TODAY));
    expect(aheadBy(owe, owed)).toEqual([{ currency: "GBP", netMinor: 18180 - 8935 }]);
    expect(standingClause({ currency: "GBP", netMinor: 9245 }, true)).toBe("so in pounds you’re £92.45 ahead");
    expect(hubMoneyLine(7335, 18180, "GBP")).toBe("You’re also owed £181.80, so you’re £108.45 ahead overall.");
    expect(hubMoneyLine(2000, 500, "GBP")).toBe("You’re also owed £5.00, so you owe £15.00 overall.");
  });

  it("lays out the week with late jobs first and bills on their day", async () => {
    const { user, snapshots } = await load();
    const value = week(park(snapshots), user.id, TODAY);
    expect(value.late.map((item) => [item.title, item.who])).toEqual([["Put the bins out", "You"]]);
    expect(value.days.map((day) => day.items.map((item) => item.title))).toEqual([
      ["Hoover the stairs"], [], [], ["Water the plants"], ["British Gas"], ["Clear the gutters"], ["Cleaning supplies"],
    ]);
    expect(value.days[4].items[0]).toMatchObject({ kind: "bill", amountMinor: 16800, yourShareMinor: 4200, who: "Jean Phil" });
    expect(value.days[5].items[0]).toMatchObject({ who: "Nobody yet", assigneeId: null });
    expect(weekSentence(value)).toBe("1 late, 1 due today and 2 bills due this week.");
  });

  it("gives each person their balance with you, counting a payment they say they sent until it is confirmed", async () => {
    const { user, snapshots } = await load();
    expect(people(park(snapshots), user.id, TODAY).map((line) => [line.name, line.balance, line.job])).toEqual([
      ["You", "£108.45 ahead", "Put the bins out · late"],
      ["Jean Phil", "Owes you £5.10", "Water the plants · Wed"],
      ["Mei", "Owes you £48.60", "Nothing this week"],
      ["Theo", "Owes you £54.75", "Nothing this week"],
    ]);
  });

  it("puts emergency details first and keeps passwords marked secret", async () => {
    const { snapshots } = await load();
    const items = essentials(park(snapshots));
    expect(items.map((item) => item.title)).toEqual(["Boiler", "Wi-Fi", "Bin days"]);
    expect(items[0].facts.find((fact) => fact.label === "Engineer")).toMatchObject({ phone: true, secret: false });
    expect(items[1].facts.find((fact) => fact.label === "Password")).toMatchObject({ secret: true, phone: false });
  });

  it("gives each commune tile one short line, the most pressing thing first", async () => {
    const { user, snapshots } = await load();
    expect(snapshots.map((snapshot) => tilePulse(snapshot, user.id, TODAY))).toEqual([
      { text: "2 bills overdue", late: true },
      { text: "1 bill overdue", late: true },
      { text: "Bill due in 12 days", late: false },
    ]);
  });

  it("writes the amount into a payment someone says they sent", async () => {
    const { user, snapshots } = await load();
    expect(feed(snapshots, user.id, 10).map((item) => item.text)).toContain("said they paid you £21.60 for Big Tesco shop.");
  });

  it("can undo marking a task done", async () => {
    const { backend } = await load();
    const before = (await backend.snapshot((await backend.communes())[0])).operations!.find((item) => item.id === "op-hoover")!;
    const occurrenceId = await backend.completeTask("op-hoover", { expectedDate: before.date, today: TODAY, requestId: "r1" });
    const moved = (await backend.snapshot((await backend.communes())[0])).operations!.find((item) => item.id === "op-hoover")!;
    expect(moved.date).not.toBe(before.date);
    await backend.undoCompletion(occurrenceId!);
    const back = (await backend.snapshot((await backend.communes())[0])).operations!.find((item) => item.id === "op-hoover")!;
    expect(back).toMatchObject({ date: before.date, assigneeId: before.assigneeId, status: "open" });
  });

  it("asks who did someone else's task", async () => {
    const { backend } = await load();
    const plants = (await backend.snapshot((await backend.communes())[0])).operations!.find((item) => item.id === "op-plants")!;
    await expect(backend.completeTask("op-plants", { expectedDate: plants.date, today: TODAY, requestId: "r2" })).rejects.toThrow("did it");
    await expect(backend.completeTask("op-plants", { expectedDate: plants.date, today: TODAY, requestId: "r3", doneBy: "assignee" })).resolves.toMatch(/^occ-/);
  });
});

describe("a favourite way to be paid", () => {
  it("puts the favourite first and keeps the usual order after it", () => {
    const links = parsePayLinks([
      { provider: "bank", accountName: "Tom Reid", sortCode: "204577", accountNumber: "12345678" },
      { provider: "paypal", handle: "tomreid", preferred: true },
      { provider: "monzo", handle: "tomreid" },
    ]);
    expect(links.map((link) => link.provider)).toEqual(["paypal", "monzo", "bank"]);
    expect(links[0].preferred).toBe(true);
    expect(links[1].preferred).toBe(false);
  });

  it("only lets you favourite a way you have added, and clears it with null", async () => {
    const backend = demoBackend();
    await backend.signIn("maya@example.test", "x");
    await expect(backend.setPreferredPayLink("revolut")).rejects.toThrow();
    await backend.savePayLink("monzo", { handle: "maya" });
    const marked = await backend.setPreferredPayLink("monzo");
    expect(marked.find((link) => link.provider === "monzo")?.preferred).toBe(true);
    const cleared = await backend.setPreferredPayLink(null);
    expect(cleared.some((link) => link.preferred)).toBe(false);
  });
});

describe("the Expenses list", () => {
  it("puts bills newest date first, under their month with its total, and bills with no date last", async () => {
    const { snapshots } = await load();
    const park = snapshots.find((snapshot) => snapshot.commune.name === "14 Park Street")!;
    const list = [...park.expenses].sort(byBillDate);
    expect(list.map((expense) => expense.title)).toEqual([
      "Council tax, October", "Cleaning supplies", "British Gas", "Broadband", "Big Tesco shop", "Water rates", "Pizza night",
    ]);
    expect(billMonths(list, TODAY).map((month) => [month.label, month.totalMinor, month.items.length])).toEqual([
      ["October", 48180, 5], ["September", 9600, 1], ["No due date", 5400, 1],
    ]);
    expect(monthLabel("2025-12-03", TODAY)).toBe("December 2025");
  });

  it("says where you stand on each bill, red once it is overdue", async () => {
    const { user, snapshots } = await load();
    const park = snapshots.find((snapshot) => snapshot.commune.name === "14 Park Street")!;
    const stand = (title: string) => billStand(park.expenses.find((expense) => expense.title === title)!, user.id, TODAY, park.commune.currency);
    expect(stand("Broadband")).toEqual({ kind: "owe", text: "You owe £12.00", tone: "late" });
    expect(stand("British Gas")).toEqual({ kind: "owe", text: "You owe £42.00", tone: "plain" });
    expect(stand("Council tax, October")).toEqual({ kind: "owed", text: "You’re owed £117.00", tone: "plain" });
    expect(stand("Water rates")).toMatchObject({ kind: "settled", text: "Settled" });
  });

  it("says a bill you've paid is sent, never owed or late, until they confirm it", async () => {
    const { user, snapshots } = await load();
    const park = snapshots.find((snapshot) => snapshot.commune.name === "14 Park Street")!;
    const bill = park.expenses.find((expense) => expense.title === "Broadband")!;
    const told = (amountMinor: number) => ({ ...bill, shares: bill.shares.map((share) => share.userId === user.id
      ? { ...share, paymentReports: [{ id: "r1", reportedBy: user.id, amountMinor, sentOn: TODAY, reference: null, reportedAt: `${TODAY}T09:00:00Z`, status: "pending" as const, resolvedAt: null, resolvedBy: null, note: null, receiptId: null }] } : share) });
    expect(billStand(told(1200), user.id, TODAY, "GBP")).toEqual({ kind: "sent", text: "Sent £12.00, unconfirmed", tone: "plain" });
    expect(billStand(told(500), user.id, TODAY, "GBP")).toEqual({ kind: "owe", text: "You owe £12.00", tone: "late" });
  });

  it("shows everyone on a bill and how far each has got paying it back, you first", async () => {
    const { user, snapshots } = await load();
    const park = snapshots.find((snapshot) => snapshot.commune.name === "14 Park Street")!;
    const bill = (title: string) => billPeople(park.expenses.find((expense) => expense.title === title)!, park, user.id, TODAY);
    const broadband = bill("Broadband");
    expect(broadband).toMatchObject({ payerName: "Mei", backCount: 2, backMinor: 2400, dueMinor: 3600 });
    expect(broadband.people.map((person) => [person.name, person.state, person.late])).toEqual([["You", "owes", true], ["Jean Phil", "paid", false], ["Theo", "paid", false]]);
    const tesco = bill("Big Tesco shop");
    expect(tesco.payerName).toBe("You");
    expect(tesco.people[0]).toMatchObject({ name: "Jean Phil", state: "sent", on: TODAY });
    expect(tesco.people[0].reportId).toBeTruthy();
    expect(bill("Water rates")).toMatchObject({ backCount: 3, backMinor: 7200, dueMinor: 7200 });
  });
});

describe("Settle by person", () => {
  it("puts everyone once per currency, both ways together, overdue first", async () => {
    const { user, snapshots } = await load();
    const rows = settle(needs(snapshots, user.id, TODAY), waiting(snapshots, user.id, TODAY));
    const people = settlePeople(rows, recorded(snapshots, user.id));
    expect(people.map((person) => `${person.name} ${person.currency}`)).toEqual(["Theo GBP", "Mei GBP", "Jean Phil GBP", "Mei EUR"]);
    expect(people[0].owe.map((item) => item.title)).toEqual(["Printer ink", "Cleaning supplies"]);
    expect(settleLines(people[0])).toEqual([{ text: "You owe £21.85, overdue", tone: "late" }, { text: "Owes you £60.60", tone: "plain" }]);
    expect(settleLines(people[2])).toEqual([{ text: "You owe £55.50", tone: "plain" }, { text: "Owes you £60.60, £21.60 to confirm", tone: "attention" }]);
    expect(settleLines(people[3])).toEqual([{ text: "Owes you €320.00", tone: "plain" }]);
  });

  it("pays someone every bill at once, and says where that leaves you", async () => {
    const { user, snapshots } = await load();
    const rows = settle(needs(snapshots, user.id, TODAY), waiting(snapshots, user.id, TODAY));
    const theo = settlePeople(rows, recorded(snapshots, user.id))[0];
    const ids = theo.owe.map((item) => item.shareId);
    const all = payAllShares(snapshots, ids);
    expect(all.map((item) => item.expense.title)).toEqual(["Printer ink", "Cleaning supplies"]);
    expect(all.reduce((sum, item) => sum + item.share.amountMinor - item.share.settledMinor, 0)).toBe(theo.oweMinor);
    // A share owed to someone else, or one already told, drops out; asking twice finds it once.
    const other = rows.youOwe.find((row) => row.userId !== theo.userId)!.items[0].shareId;
    expect(payAllShares(snapshots, [...ids, other]).map((item) => item.share.id)).toEqual(ids);
    expect(findShares(snapshots, [ids[0], ids[0]]).length).toBe(1);
    const told = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares)).find((share) => share.paymentReports?.some((report) => report.status === "pending"))!;
    expect(payAllShares(snapshots, [told.id])).toEqual([]);
    const end = paidAllOutcome(rows, ids, theo.userId, "Theo", "GBP", theo.oweMinor);
    expect(end.title).toBe("All square with Theo.");
    expect(end.body).toContain("still have");
    expect(paidAllOutcome(rows, ids.slice(0, 1), theo.userId, "Theo", "GBP", 1600).body).toBe("Theo gets a note to confirm your £16.00. You still owe Theo £5.85.");
  });
});

describe("Split by amount", () => {
  it("only gives shares once the typed amounts add up to the total", () => {
    expect(amountShares(4260, ["a", "b"], { a: "20", b: "22.60" })).toEqual({ shares: [{ userId: "a", amountMinor: 2000 }, { userId: "b", amountMinor: 2260 }], leftMinor: 0 });
    expect(amountShares(4260, ["a", "b"], { a: "20", b: "20" })).toEqual({ shares: null, leftMinor: 260 });
    expect(amountShares(4260, ["a", "b"], { a: "30", b: "20" }).leftMinor).toBe(-740);
  });
  it("leaves anyone at nothing off the bill", () => {
    expect(amountShares(1000, ["a", "b"], { a: "10", b: "" })).toEqual({ shares: [{ userId: "a", amountMinor: 1000 }], leftMinor: 0 });
    expect(amountShares(1000, ["a", "b"], { a: "", b: "0" })).toEqual({ shares: null, leftMinor: 1000 });
  });
});
