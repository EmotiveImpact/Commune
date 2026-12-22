import { formatDay } from "@commune/core";
import { addDays, type OperationItem } from "./operations";
import { addTo, capital, currencyWord, daysBetween, firstName, FORMER_MEMBER, joinAnd, moneyList, monthLabel, monthShort, weekdayShort, word, type Totals } from "./words";
import { money, personName, type CurrencyCode, type Expense, type PaymentReport, type Share, type Snapshot } from "../live/model";

/**
 * Where the viewer stands: what needs them, what others owe them, each
 * commune's week and each person's side of it, worked out from the snapshots
 * the app already holds. The phone app (apps/native/src/lib/derive.ts) uses
 * the same rules, so a figure or a phrase reads the same in both. Screens
 * never do arithmetic of their own, and amounts are kept per currency.
 */

/** Anyone a snapshot knows by name, people who have left included. */
export function memberName(snapshot: Snapshot, userId: string, viewerId?: string): string {
  if (viewerId && userId === viewerId) return "You";
  return personName(snapshot.members, userId, FORMER_MEMBER);
}
export const activeMembers = (snapshot: Snapshot) => snapshot.members.filter((member) => member.active !== false);

export type Tone = "late" | "attention" | "plain";
export type Band = "Overdue" | "Today" | "This week" | "Later" | "No due date";
export const BAND_ORDER: Band[] = ["Overdue", "Today", "This week", "Later", "No due date"];

type NeedBase = { key: string; communeId: string; title: string; dueOn: string | null; band: Band; status: { text: string; tone: Tone } };
export type ShareNeed = NeedBase & {
  kind: "share";
  expenseId: string;
  shareId: string;
  payerId: string;
  payerName: string;
  /** What is still to pay on this share. */
  amountMinor: number;
  totalMinor: number;
  currency: CurrencyCode;
  createdAt?: string;
};
export type TaskNeed = NeedBase & { kind: "task"; operationId: string; date: string };
export type Need = ShareNeed | TaskNeed;

export type Debtor = {
  userId: string;
  name: string;
  shareId: string;
  amountMinor: number;
  /** Their "I've sent it", waiting for you to confirm. */
  pending: PaymentReport | null;
  canNudge: boolean;
  nudgedToday: boolean;
};
export type Waiting = {
  key: string;
  communeId: string;
  expenseId: string;
  title: string;
  currency: CurrencyCode;
  dueOn: string | null;
  status: { text: string; tone: Tone };
  debtors: Debtor[];
};
/** A payment you reported that the bill payer has not confirmed yet. */
export type Recorded = {
  key: string; communeId: string; expenseId: string; title: string; payerId: string; payerName: string;
  amountMinor: number; currency: CurrencyCode; report: PaymentReport;
};

export function outstanding(share: Share): number {
  return Math.max(0, share.amountMinor - share.settledMinor);
}

export function pendingReport(share: Share): PaymentReport | null {
  return share.paymentReports?.find((report) => report.status === "pending") ?? null;
}

function live(snapshot: Snapshot): Expense[] {
  return snapshot.expenses.filter((expense) => !expense.voidedAt);
}

export function bandFor(dueOn: string | null, today: string): Band {
  if (!dueOn) return "No due date";
  if (dueOn < today) return "Overdue";
  if (dueOn === today) return "Today";
  return dueOn <= addDays(today, 7) ? "This week" : "Later";
}

export function statusFor(dueOn: string | null, today: string, kind: "share" | "task" = "share"): { text: string; tone: Tone } {
  if (!dueOn) return { text: "No due date", tone: "plain" };
  const late = daysBetween(dueOn, today);
  if (late > 0) {
    if (kind === "task" && late === 1) return { text: "Due yesterday", tone: "late" };
    return { text: `${late} ${late === 1 ? "day" : "days"} overdue`, tone: "late" };
  }
  if (late === 0) return { text: "Today", tone: "attention" };
  // A weekday says enough this week; the year is only worth its room when it could be mistaken.
  const day = dueOn <= addDays(today, 300) ? `${Number(dueOn.slice(8))} ${monthShort(dueOn)}` : formatDay(dueOn, today);
  return { text: dueOn <= addDays(today, 6) ? `Due ${weekdayShort(dueOn)}` : `Due ${weekdayShort(dueOn)} ${day}`, tone: "plain" };
}

function byDue<T extends { dueOn: string | null }>(a: T, b: T): number {
  return (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999");
}

/** What the viewer has to do: shares to pay and their turns on tasks, soonest first. */
export function needs(snapshots: Snapshot[], viewerId: string, today: string): Need[] {
  const out: Need[] = [];
  for (const snapshot of snapshots) {
    const { commune } = snapshot;
    for (const expense of live(snapshot)) {
      if (expense.paidByUserId === viewerId) continue;
      for (const share of expense.shares) {
        if (share.userId !== viewerId) continue;
        const due = outstanding(share);
        if (!due || pendingReport(share)) continue;
        out.push({
          kind: "share", key: `share:${share.id}`, communeId: commune.id, title: expense.title,
          dueOn: expense.dueOn, band: bandFor(expense.dueOn, today), status: statusFor(expense.dueOn, today),
          expenseId: expense.id, shareId: share.id, payerId: expense.paidByUserId,
          payerName: memberName(snapshot, expense.paidByUserId), amountMinor: due, totalMinor: expense.amountMinor,
          currency: commune.currency, createdAt: expense.createdAt,
        });
      }
    }
    for (const item of snapshot.operations ?? []) {
      if (!isMyTurn(item, viewerId, today)) continue;
      out.push({
        kind: "task", key: `task:${item.id}`, communeId: commune.id, title: item.title, dueOn: item.date,
        band: bandFor(item.date, today), status: statusFor(item.date, today, "task"), operationId: item.id, date: item.date,
      });
    }
  }
  return out.sort((a, b) => BAND_ORDER.indexOf(a.band) - BAND_ORDER.indexOf(b.band) || byDue(a, b));
}

function isMyTurn(item: OperationItem, viewerId: string, today: string): boolean {
  return item.kind === "task" && item.status === "open" && item.assigneeId === viewerId && item.date <= today;
}

/** Shares other people owe the viewer, by expense. */
export function waiting(snapshots: Snapshot[], viewerId: string, today: string): Waiting[] {
  const out: Waiting[] = [];
  for (const snapshot of snapshots) {
    for (const expense of live(snapshot)) {
      if (expense.paidByUserId !== viewerId) continue;
      const debtors: Debtor[] = expense.shares
        .filter((share) => share.userId !== viewerId && outstanding(share) > 0)
        .map((share) => {
          const target = snapshot.reminderTargets.find((item) => item.kind === "nudge" && item.sourceId === share.id);
          return {
            userId: share.userId, name: memberName(snapshot, share.userId), shareId: share.id,
            amountMinor: outstanding(share), pending: pendingReport(share),
            canNudge: !!target, nudgedToday: !!target?.lastSentAt && target.lastSentAt.slice(0, 10) === today,
          };
        });
      if (!debtors.length) continue;
      out.push({
        key: `wait:${expense.id}`, communeId: snapshot.commune.id, expenseId: expense.id, title: expense.title,
        currency: snapshot.commune.currency, dueOn: expense.dueOn,
        status: expense.dueOn && expense.dueOn < today
          ? { text: `${daysBetween(expense.dueOn, today)} ${daysBetween(expense.dueOn, today) === 1 ? "day" : "days"} past due`, tone: "attention" }
          : statusFor(expense.dueOn, today),
        debtors,
      });
    }
  }
  return out.sort(byDue);
}

/** Payments the viewer reported that are waiting for the bill payer. */
export function recorded(snapshots: Snapshot[], viewerId: string): Recorded[] {
  const out: Recorded[] = [];
  for (const snapshot of snapshots) {
    for (const expense of live(snapshot)) {
      for (const share of expense.shares) {
        const report = share.userId === viewerId ? pendingReport(share) : null;
        if (!report) continue;
        out.push({
          key: `rec:${report.id}`, communeId: snapshot.commune.id, expenseId: expense.id, title: expense.title,
          payerId: expense.paidByUserId, payerName: memberName(snapshot, expense.paidByUserId), amountMinor: report.amountMinor,
          currency: snapshot.commune.currency, report,
        });
      }
    }
  }
  return out;
}

export function oweTotals(items: Need[], communeId?: string): Totals {
  const totals: Totals = {};
  for (const item of items) if (item.kind === "share" && (!communeId || item.communeId === communeId)) addTo(totals, item.currency, item.amountMinor);
  return totals;
}

export function owedTotals(items: Waiting[], communeId?: string): Totals {
  const totals: Totals = {};
  for (const item of items) {
    if (communeId && item.communeId !== communeId) continue;
    for (const debtor of item.debtors) addTo(totals, item.currency, debtor.amountMinor);
  }
  return totals;
}

export type Settle = {
  youOwe: Array<{ userId: string; name: string; currency: CurrencyCode; amountMinor: number; items: ShareNeed[] }>;
  owedToYou: Array<{ userId: string; name: string; currency: CurrencyCode; amountMinor: number; items: Array<{ waiting: Waiting; debtor: Debtor }> }>;
};
/** Who you pay and who pays you, one row per person and currency. */
export function settle(items: Need[], owed: Waiting[]): Settle {
  const youOwe = new Map<string, Settle["youOwe"][number]>();
  for (const item of items) {
    if (item.kind !== "share") continue;
    const key = `${item.payerId}:${item.currency}`;
    const row = youOwe.get(key) ?? { userId: item.payerId, name: item.payerName, currency: item.currency, amountMinor: 0, items: [] };
    row.amountMinor += item.amountMinor;
    row.items.push(item);
    youOwe.set(key, row);
  }
  const owedToYou = new Map<string, Settle["owedToYou"][number]>();
  for (const entry of owed) {
    for (const debtor of entry.debtors) {
      const key = `${debtor.userId}:${entry.currency}`;
      const row = owedToYou.get(key) ?? { userId: debtor.userId, name: debtor.name, currency: entry.currency, amountMinor: 0, items: [] };
      row.amountMinor += debtor.amountMinor;
      row.items.push({ waiting: entry, debtor });
      owedToYou.set(key, row);
    }
  }
  return { youOwe: [...youOwe.values()], owedToYou: [...owedToYou.values()] };
}

/** One line for a commune tile or the Hub: the viewer's standing there. */
export function standing(snapshot: Snapshot, items: Need[], owed: Waiting[], mine: Recorded[]):
  { line: string; state: { text: string; tone: Tone } | null } {
  const id = snapshot.commune.id;
  const currency = snapshot.commune.currency;
  const owe = oweTotals(items, id)[currency] ?? 0;
  const late = items.filter((item) => item.kind === "share" && item.communeId === id && item.band === "Overdue").length;
  if (owe > 0) return { line: `You owe ${money(owe, currency)}`, state: late ? { text: late > 1 ? `${late} overdue` : "Overdue", tone: "late" } : null };
  const due = owedTotals(owed, id)[currency] ?? 0;
  if (due > 0) {
    const toConfirm = owed.some((entry) => entry.communeId === id && entry.debtors.some((debtor) => debtor.pending));
    const pastDue = owed.some((entry) => entry.communeId === id && entry.status.tone === "attention");
    return {
      line: `Owed ${money(due, currency)}`,
      state: toConfirm ? { text: "To confirm", tone: "attention" } : pastDue ? { text: "Past due", tone: "attention" } : null,
    };
  }
  if (mine.some((item) => item.communeId === id)) return { line: "All recorded", state: { text: "Waiting to confirm", tone: "plain" } };
  return { line: "All square", state: null };
}

export type FeedItem = { key: string; actorId: string; actorName: string; text: string; communeName: string; at: string };
/** The newest things other people did, across communes. The text follows the person's first name. */
export function feed(snapshots: Snapshot[], viewerId: string, limit = 4): FeedItem[] {
  const out: FeedItem[] = [];
  for (const snapshot of snapshots) {
    const { commune } = snapshot;
    for (const expense of live(snapshot)) {
      if (!expense.createdAt || expense.paidByUserId === viewerId) continue;
      const name = memberName(snapshot, expense.paidByUserId);
      out.push({
        key: `e:${expense.id}`, actorId: expense.paidByUserId, actorName: name, communeName: commune.name, at: expense.createdAt,
        text: `added ${expense.title}, ${money(expense.amountMinor, commune.currency)}, to ${commune.name}.`,
      });
    }
    for (const expense of live(snapshot)) {
      if (expense.paidByUserId !== viewerId) continue;
      for (const share of expense.shares) {
        const report = pendingReport(share);
        if (!report || share.userId === viewerId) continue;
        out.push({
          key: `r:${report.id}`, actorId: share.userId, actorName: memberName(snapshot, share.userId), communeName: commune.name, at: report.reportedAt,
          text: `said they paid you ${money(report.amountMinor, commune.currency)} for ${expense.title}.`,
        });
      }
    }
    for (const event of snapshot.activityEvents ?? []) {
      if (event.actorId === viewerId || event.kind === "expenses") continue;
      const name = memberName(snapshot, event.actorId);
      out.push({
        key: `a:${event.id}`, actorId: event.actorId, actorName: name, communeName: commune.name, at: event.createdAt,
        text: event.kind === "operations" && /completed/i.test(event.description)
          ? `finished ${event.title} · ${commune.name}`
          // Joining names the person as the title; say it once.
          : `· ${event.title === name ? "" : `${event.title}: `}${event.description.replace(/\.$/, "")} · ${commune.name}`,
      });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

export type WeekItem = {
  key: string;
  kind: "task" | "event" | "bill";
  title: string;
  date: string;
  /** "You", a first name, or "Nobody yet". */
  who: string;
  assigneeId: string | null;
  mine: boolean;
  operation?: OperationItem;
  expenseId?: string;
  amountMinor?: number;
  /** What is still yours to pay on a bill. */
  yourShareMinor?: number;
  currency: CurrencyCode;
};
export type Week = { late: WeekItem[]; days: Array<{ date: string; items: WeekItem[] }> };

/** One commune's week: late tasks first, then seven days of tasks, events and bills due. */
export function week(snapshot: Snapshot, viewerId: string, today: string): Week {
  const { currency } = snapshot.commune;
  const end = addDays(today, 6);
  const who = (assigneeId: string | null | undefined) =>
    !assigneeId ? "Nobody yet" : assigneeId === viewerId ? "You" : firstName(memberName(snapshot, assigneeId));
  const fromOperation = (item: OperationItem): WeekItem => ({
    key: `op:${item.id}`, kind: item.kind, title: item.title, date: item.date, who: who(item.assigneeId),
    assigneeId: item.assigneeId ?? null, mine: item.assigneeId === viewerId, operation: item, currency,
  });
  const open = (snapshot.operations ?? []).filter((item) => item.status === "open");
  const late = open.filter((item) => item.kind === "task" && item.date < today).sort((a, b) => a.date.localeCompare(b.date)).map(fromOperation);
  const bills: WeekItem[] = live(snapshot)
    .filter((expense) => expense.dueOn && expense.dueOn >= today && expense.dueOn <= end && expense.shares.some((share) => outstanding(share) > 0))
    .map((expense) => {
      const mine = expense.shares.find((share) => share.userId === viewerId && expense.paidByUserId !== viewerId);
      return {
        key: `bill:${expense.id}`, kind: "bill", title: expense.title, date: expense.dueOn!, who: who(expense.paidByUserId),
        assigneeId: expense.paidByUserId, mine: expense.paidByUserId === viewerId, expenseId: expense.id,
        amountMinor: expense.amountMinor, yourShareMinor: mine ? outstanding(mine) : 0, currency,
      };
    });
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(today, index);
    const items = [
      ...open.filter((item) => item.date === date && (item.kind === "event" || item.date >= today)).map(fromOperation),
      ...bills.filter((bill) => bill.date === date),
    ];
    return { date, items };
  });
  return { late, days };
}

/** The one line under a commune's photo on Home: the most pressing thing there, short enough for one line. */
export function tilePulse(snapshot: Snapshot, viewerId: string, today: string): { text: string; late: boolean } {
  const value = week(snapshot, viewerId, today);
  const overdue = live(snapshot).filter((expense) => expense.dueOn && expense.dueOn < today && expense.shares.some((share) => outstanding(share) > 0)).length;
  if (overdue) return { text: `${overdue} ${overdue === 1 ? "bill" : "bills"} overdue`, late: true };
  if (value.late.length) return { text: `${value.late.length} ${value.late.length === 1 ? "chore" : "chores"} late`, late: true };
  const bills = value.days.reduce((sum, day) => sum + day.items.filter((item) => item.kind === "bill").length, 0);
  if (bills) return { text: `${bills} ${bills === 1 ? "bill" : "bills"} this week`, late: false };
  const next = live(snapshot)
    .filter((expense) => expense.dueOn && expense.dueOn > today && expense.shares.some((share) => outstanding(share) > 0))
    .sort((a, b) => a.dueOn!.localeCompare(b.dueOn!))[0];
  if (next) {
    const days = daysBetween(today, next.dueOn!);
    return { text: `Bill due in ${days} ${days === 1 ? "day" : "days"}`, late: false };
  }
  return { text: "Nothing due", late: false };
}

/** One row of Home's list: something of yours to do, or a payment someone says they sent you. */
export type NeedsYouItem = { kind: "need"; key: string; need: Need } | { kind: "confirm"; key: string; entry: Waiting };

/**
 * Home's one list of what needs you: late things first, then payments
 * someone says they sent you, then the rest by date. Bills with no due date
 * are handed back apart, for a line under the list.
 */
export function needsYou(items: Need[], owed: Waiting[]): { items: NeedsYouItem[]; undated: ShareNeed[] } {
  const undated = items.filter((need): need is ShareNeed => need.kind === "share" && need.band === "No due date");
  const dated = items.filter((need) => !undated.includes(need as ShareNeed));
  const row = (need: Need): NeedsYouItem => ({ kind: "need", key: need.key, need });
  const confirms = owed.filter(hasReport).map((entry): NeedsYouItem => ({ kind: "confirm", key: `confirm:${entry.key}`, entry }));
  const list = [...dated.filter((need) => need.band === "Overdue").map(row), ...confirms, ...dated.filter((need) => need.band !== "Overdue").map(row)];
  // With nothing else to list, the undated bills are the list.
  return list.length ? { items: list, undated } : { items: undated.map(row), undated: [] };
}

/** The line under Home's list for bills with no due date: "Pizza night, £13.50, has no due date." */
export function undatedLine(undated: ShareNeed[]): string {
  if (!undated.length) return "";
  const total = moneyList(oweTotals(undated));
  if (undated.length === 1) return `${undated[0].title}, ${total}, has no due date.`;
  const what = undated.length === 2 ? joinAnd(undated.map((need) => need.title)) : `${capital(word(undated.length))} bills`;
  return `${what}, ${total} in all, have no due date.`;
}

/** The start of a status written mid-sentence: "Due Thu" reads "due Thu" after a commune's name. */
export function midSentence(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** True when someone on this bill says they have paid you and waits for you to confirm. */
export function hasReport(entry: Waiting): boolean {
  return entry.debtors.some((debtor) => debtor.pending);
}

export type PersonLine = {
  userId: string; name: string; isYou: boolean;
  /** "Owes you £5.10", "You owe £12.00", "£108.45 ahead" or "All square". */
  balance: string;
  /** Money coming to the viewer reads green. */
  coming: boolean;
  /** Their next job, such as "Water the plants · Sun". */
  job: string;
};

/**
 * Each member's balance with the viewer in this commune, and what they have
 * on next. Worked out from the shares themselves, so a payment someone says
 * they sent still counts until it is confirmed.
 */
export function people(snapshot: Snapshot, viewerId: string, today: string): PersonLine[] {
  const { currency } = snapshot.commune;
  const net = new Map<string, number>();
  for (const expense of live(snapshot)) {
    for (const share of expense.shares) {
      const left = outstanding(share);
      if (!left) continue;
      if (expense.paidByUserId === viewerId && share.userId !== viewerId) net.set(share.userId, (net.get(share.userId) ?? 0) + left);
      if (share.userId === viewerId && expense.paidByUserId !== viewerId) net.set(expense.paidByUserId, (net.get(expense.paidByUserId) ?? 0) - left);
    }
  }
  const end = addDays(today, 6);
  const job = (userId: string) => {
    const next = (snapshot.operations ?? [])
      .filter((item) => item.kind === "task" && item.status === "open" && item.assigneeId === userId)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    if (!next || next.date > end) return "Nothing this week";
    const when = next.date < today ? "late" : next.date === today ? "today" : weekdayShort(next.date);
    return `${next.title} · ${when}`;
  };
  const members = activeMembers(snapshot);
  const you = members.find((member) => member.userId === viewerId);
  const yourNet = [...net.values()].reduce((sum, value) => sum + value, 0);
  const others = members.filter((member) => member.userId !== viewerId).map((member): PersonLine => {
    const value = net.get(member.userId) ?? 0;
    return {
      userId: member.userId, name: member.name, isYou: false, coming: value > 0, job: job(member.userId),
      balance: value > 0 ? `Owes you ${money(value, currency)}` : value < 0 ? `You owe ${money(-value, currency)}` : "All square",
    };
  });
  return [
    ...(you ? [{
      userId: you.userId, name: "You", isYou: true, coming: yourNet > 0, job: job(you.userId),
      balance: yourNet > 0 ? `${money(yourNet, currency)} ahead` : yourNet < 0 ? `You owe ${money(-yourNet, currency)}` : "All square",
    }] : []),
    ...others,
  ];
}

/** Bills newest first by their date; bills with no date last, newest added first. */
type Dated = Pick<Expense, "dueOn" | "createdAt">;
export function byBillDate(a: Dated, b: Dated): number {
  if (a.dueOn && b.dueOn) return b.dueOn.localeCompare(a.dueOn) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  if (a.dueOn) return -1;
  if (b.dueOn) return 1;
  return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
}

/** Bills under the month of their date ("December", "No due date"), in the order given, with each month's total. */
export function billMonths<Bill extends Pick<Expense, "dueOn" | "amountMinor">>(list: Bill[], today: string): Array<{ key: string; label: string; totalMinor: number; items: Bill[] }> {
  const groups: Array<{ key: string; label: string; totalMinor: number; items: Bill[] }> = [];
  for (const expense of list) {
    const key = expense.dueOn ? expense.dueOn.slice(0, 7) : "none";
    let group = groups.find((item) => item.key === key);
    if (!group) { group = { key, label: expense.dueOn ? monthLabel(expense.dueOn, today) : "No due date", totalMinor: 0, items: [] }; groups.push(group); }
    group.items.push(expense);
    group.totalMinor += expense.amountMinor;
  }
  return groups;
}

/** Where the viewer stands on one bill, in a few words, for the Expenses list. */
export function billStand(expense: Pick<Expense, "shares" | "paidByUserId" | "dueOn">, viewerId: string, today: string, currency: CurrencyCode): { kind: "owe" | "owed" | "settled" | "others"; text: string; tone: Tone } {
  const mine = expense.shares.find((share) => share.userId === viewerId);
  const paidByMe = expense.paidByUserId === viewerId;
  const owedToMe = paidByMe ? expense.shares.reduce((sum, share) => sum + (share.userId === viewerId ? 0 : outstanding(share)), 0) : 0;
  const iOwe = !paidByMe && mine ? outstanding(mine) : 0;
  // Said to be sent in full: the next move is the payer's, so it isn't called owed or late.
  if (mine && iOwe && (pendingReport(mine)?.amountMinor ?? 0) >= iOwe) return { kind: "others", text: `Sent ${money(iOwe, currency)}, unconfirmed`, tone: "plain" };
  if (iOwe) return { kind: "owe", text: `You owe ${money(iOwe, currency)}`, tone: expense.dueOn && expense.dueOn < today ? "late" : "plain" };
  if (owedToMe) return { kind: "owed", text: `You’re owed ${money(owedToMe, currency)}`, tone: "plain" };
  if (!expense.shares.some((share) => outstanding(share) > 0)) return { kind: "settled", text: "Settled", tone: "plain" };
  return { kind: "others", text: "Others still to pay", tone: "plain" };
}

export type BillPerson = {
  shareId: string;
  userId: string;
  /** "You", or their first name. */
  name: string;
  /** Their full name, for their face. */
  fullName: string;
  you: boolean;
  amountMinor: number;
  leftMinor: number;
  /** Paid back and confirmed, said they've sent it, or still to pay. */
  state: "paid" | "sent" | "owes";
  late: boolean;
  /** When they paid back, or the day they say they sent it. */
  on: string | null;
  /** The payment they say they've sent, waiting to be confirmed. */
  reportId: string | null;
};

/**
 * Everyone who shares a bill apart from whoever paid it, you first, with how
 * far each has got paying it back, and how much has come back so far.
 */
export function billPeople(expense: Pick<Expense, "shares" | "paidByUserId" | "dueOn">, snapshot: Snapshot, viewerId: string, today: string): {
  payerName: string; people: BillPerson[]; backCount: number; backMinor: number; dueMinor: number;
} {
  const people = expense.shares
    .filter((share) => share.userId !== expense.paidByUserId)
    .map((share): BillPerson => {
      const fullName = memberName(snapshot, share.userId);
      const you = share.userId === viewerId;
      const leftMinor = outstanding(share);
      const report = pendingReport(share);
      const confirmed = share.paymentReports?.find((item) => item.status === "confirmed") ?? null;
      const state = leftMinor === 0 ? "paid" : report ? "sent" : "owes";
      return {
        shareId: share.id, userId: share.userId, name: you ? "You" : firstName(fullName), fullName, you,
        amountMinor: share.amountMinor, leftMinor, state,
        late: state === "owes" && !!expense.dueOn && expense.dueOn < today,
        on: state === "paid" ? confirmed?.resolvedAt?.slice(0, 10) ?? null : state === "sent" ? report?.sentOn ?? null : null,
        reportId: state === "sent" ? report?.id ?? null : null,
      };
    })
    .sort((a, b) => Number(b.you) - Number(a.you));
  return {
    payerName: memberName(snapshot, expense.paidByUserId, viewerId) === "You" ? "You" : firstName(memberName(snapshot, expense.paidByUserId)),
    people,
    backCount: people.filter((person) => person.state === "paid").length,
    backMinor: people.reduce((sum, person) => sum + person.amountMinor - person.leftMinor, 0),
    dueMinor: people.reduce((sum, person) => sum + person.amountMinor, 0),
  };
}

export type Repayment = {
  key: string; communeId: string; expenseId: string; title: string; currency: CurrencyCode;
  /** The other person: whoever you paid back, or whoever paid you. */
  userId: string; name: string; fromYou: boolean;
  receipt: NonNullable<Share["receipts"]>[number];
};
/** Money recorded as received, to you or from you, newest first. */
export function repayments(snapshots: Snapshot[], viewerId: string, limit = 8): Repayment[] {
  const out: Repayment[] = [];
  for (const snapshot of snapshots) for (const expense of live(snapshot)) for (const share of expense.shares) {
    const fromYou = share.userId === viewerId;
    if (share.userId === expense.paidByUserId || (!fromYou && expense.paidByUserId !== viewerId)) continue;
    const userId = fromYou ? expense.paidByUserId : share.userId;
    for (const receipt of share.receipts ?? []) out.push({
      key: receipt.id, communeId: snapshot.commune.id, expenseId: expense.id, title: expense.title, currency: snapshot.commune.currency,
      userId, name: memberName(snapshot, userId), fromYou, receipt,
    });
  }
  const at = (item: Repayment) => Date.parse(item.receipt.reversedAt ?? item.receipt.recordedAt);
  return out.sort((a, b) => at(b) - at(a)).slice(0, limit);
}

export type SettlePerson = {
  key: string;
  userId: string;
  name: string;
  currency: CurrencyCode;
  /** What you still owe them, and the bills, overdue first. */
  oweMinor: number;
  owe: ShareNeed[];
  /** What they still owe you, and the bills. */
  owedMinor: number;
  owed: Array<{ waiting: Waiting; debtor: Debtor }>;
  /** Payments you've told them about that they haven't confirmed yet. */
  sent: Recorded[];
  /** Their payments to you, waiting for you to confirm. */
  toConfirm: Array<{ waiting: Waiting; debtor: Debtor }>;
  late: boolean;
};

/**
 * Settle by person: everyone you owe or who owes you, once per currency,
 * both ways together. Overdue first, then payments waiting for you to
 * confirm, then what you owe, then what you're owed.
 */
export function settlePeople(settled: Settle, sentByYou: Recorded[]): SettlePerson[] {
  const people = new Map<string, SettlePerson>();
  const get = (userId: string, name: string, currency: CurrencyCode) => {
    const key = `${userId}:${currency}`;
    let person = people.get(key);
    if (!person) { person = { key, userId, name, currency, oweMinor: 0, owe: [], owedMinor: 0, owed: [], sent: [], toConfirm: [], late: false }; people.set(key, person); }
    return person;
  };
  for (const row of settled.youOwe) {
    const person = get(row.userId, row.name, row.currency);
    person.oweMinor += row.amountMinor;
    person.owe.push(...row.items);
    person.late ||= row.items.some((item) => item.band === "Overdue");
  }
  for (const row of settled.owedToYou) {
    const person = get(row.userId, row.name, row.currency);
    person.owedMinor += row.amountMinor;
    person.owed.push(...row.items);
    person.toConfirm.push(...row.items.filter((item) => item.debtor.pending));
  }
  for (const item of sentByYou) get(item.payerId, item.payerName, item.currency).sent.push(item);
  const rank = (person: SettlePerson) => person.late ? 0 : person.toConfirm.length ? 1 : person.oweMinor ? 2 : person.owedMinor ? 3 : 4;
  for (const person of people.values()) person.owe.sort((a, b) => BAND_ORDER.indexOf(a.band) - BAND_ORDER.indexOf(b.band) || (a.dueOn ?? "9").localeCompare(b.dueOn ?? "9"));
  return [...people.values()].sort((a, b) => rank(a) - rank(b) || (b.oweMinor + b.owedMinor) - (a.oweMinor + a.owedMinor));
}

/**
 * Where you stand with one person, each way on its own line, because each
 * bill is paid on its own: "You owe £21.85, overdue", "Owes you £60.60, £21.60 to confirm".
 */
export function settleLines(person: SettlePerson): Array<{ text: string; tone: Tone }> {
  const lines: Array<{ text: string; tone: Tone }> = [];
  if (person.oweMinor) lines.push({ text: `You owe ${money(person.oweMinor, person.currency)}${person.late ? ", overdue" : ""}`, tone: person.late ? "late" : "plain" });
  else if (person.sent.length) lines.push({ text: `You’ve sent ${money(person.sent.reduce((sum, item) => sum + item.amountMinor, 0), person.currency)}, waiting for ${firstName(person.name)}`, tone: "plain" });
  if (person.owedMinor) {
    const sent = person.toConfirm.reduce((sum, item) => sum + (item.debtor.pending?.amountMinor ?? 0), 0);
    lines.push(sent ? { text: `Owes you ${money(person.owedMinor, person.currency)}, ${money(sent, person.currency)} to confirm`, tone: "attention" }
      : { text: `Owes you ${money(person.owedMinor, person.currency)}`, tone: "plain" });
  }
  return lines;
}

/**
 * Where you stand once both directions count, per currency: positive when
 * you are ahead. Only currencies you owe in are listed, because otherwise
 * "you're owed" already says it.
 */
export function aheadBy(owe: Totals, owed: Totals): Array<{ currency: CurrencyCode; netMinor: number }> {
  return (Object.keys(owe) as CurrencyCode[])
    .filter((currency) => (owe[currency] ?? 0) > 0)
    .map((currency) => ({ currency, netMinor: (owed[currency] ?? 0) - (owe[currency] ?? 0) }));
}

/** "you’re £92.45 ahead overall", or "in pounds you’re £92.45 ahead" when more than one currency is in play. */
export function standingClause(net: { currency: CurrencyCode; netMinor: number }, manyCurrencies: boolean): string {
  const amount = money(Math.abs(net.netMinor), net.currency);
  const where = manyCurrencies ? `in ${currencyWord(net.currency)} ` : "";
  const end = manyCurrencies ? "" : " overall";
  if (net.netMinor > 0) return `${where}you’re ${amount} ahead${end}`;
  if (net.netMinor < 0) return `${where}you owe ${amount}${end}`;
  return `${where}you’re even${end}`;
}

/**
 * What someone has done for their communes, never what they owe now (Home and
 * Settle say that): bills they paid for, bills they paid back in full, and
 * each time they ticked off a chore, so a repeating chore counts every time.
 */
export function doneFor(snapshots: Snapshot[], viewerId: string): { billsAdded: number; paidBack: number; choresDone: number } {
  let billsAdded = 0, paidBack = 0, choresDone = 0;
  for (const snapshot of snapshots) {
    for (const expense of live(snapshot)) {
      if (expense.paidByUserId === viewerId) billsAdded += 1;
      else if (expense.shares.some((share) => share.userId === viewerId && share.amountMinor > 0 && !outstanding(share))) paidBack += 1;
    }
    for (const event of snapshot.activityEvents ?? []) {
      if (event.kind !== "operations" || event.actorId !== viewerId) continue;
      if (/completed/i.test(event.description)) choresDone += 1;
      else if (/completion undone/i.test(event.description)) choresDone -= 1;
    }
  }
  return { billsAdded, paidBack, choresDone: Math.max(0, choresDone) };
}

/** "With Jean Phil, Mei and Theo", or "With Jean Phil, Mei and ten others" past three. */
export function withWhom(snapshots: Snapshot[], viewerId: string): string {
  const names = [...new Map(snapshots.flatMap((snapshot) => activeMembers(snapshot)
    .filter((member) => member.userId !== viewerId)
    .map((member) => [member.userId, firstName(member.name)] as const))).values()];
  if (!names.length) return "Just you so far";
  return `With ${names.length <= 3 ? joinAnd(names) : `${names.slice(0, 2).join(", ")} and ${word(names.length - 2)} others`}`;
}
