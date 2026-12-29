import { addDays, calParts, cap, daysBetween, firstName, joinAnd, money, moneyList, monthLabel, word } from "./format";
import { parsePayLinks, type PayLink } from "./payLinks";
import { shownFacts, shownLabel } from "./noteKinds";
import type { CurrencyCode, Expense, Operation, PaymentReport, Share, Snapshot } from "./types";

/**
 * Everything the phone screens show is worked out here from the same
 * snapshots the web app reads. Screens never do arithmetic of their own.
 * Amounts are always kept per currency.
 */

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

export function memberName(snapshot: Snapshot, userId: string, viewerId?: string): string {
  if (viewerId && userId === viewerId) return "You";
  return snapshot.members.find((member) => member.userId === userId)?.name ?? "A former member";
}

export function outstanding(share: Share): number {
  return Math.max(0, share.amountMinor - share.settledMinor);
}

/**
 * What the viewer still has to pay in a commune, leaving out shares already
 * reported (waiting for the payer to confirm) and, optionally, one share
 * being paid now. Zero means they're all square on their side.
 */
export function leftToPay(snapshot: Snapshot, viewerId: string, except?: string): number {
  return live(snapshot).reduce((sum, expense) => expense.paidByUserId === viewerId ? sum : sum + expense.shares
    .filter((share) => share.userId === viewerId && share.id !== except && !pendingReport(share))
    .reduce((inner, share) => inner + outstanding(share), 0), 0);
}

/** What the viewer still owes one person in a commune, leaving out one share and anything already reported. */
export function leftTo(snapshot: Snapshot, viewerId: string, creditorId: string, except?: string): number {
  return live(snapshot).reduce((sum, expense) => expense.paidByUserId !== creditorId ? sum : sum + expense.shares
    .filter((share) => share.userId === viewerId && share.id !== except && !pendingReport(share))
    .reduce((inner, share) => inner + outstanding(share), 0), 0);
}

/**
 * The words that close a payment sheet. "All square." only when nothing is left in the commune;
 * square with this one person when others are still owed; otherwise what is left with them.
 */
export function paidOutcome(snapshot: Snapshot, viewerId: string, shareId: string, creditorId: string, name: string, sentMinor: number, leftOnShare: number) {
  const currency = snapshot.commune.currency;
  const withThem = leftTo(snapshot, viewerId, creditorId, shareId) + leftOnShare;
  const overall = leftToPay(snapshot, viewerId, shareId) + leftOnShare;
  const gone = hasLeft(snapshot, creditorId);
  const next = gone ? "They’ve left, so there’s nothing to confirm." : `${name} gets a note to confirm it.`;
  if (overall <= 0) return { title: "All square.", body: `${next} Nothing is left for you to pay in ${snapshot.commune.name}. Commune records it, it never moves your money.` };
  if (withThem <= 0) return { title: `All square with ${name}.`, body: `${next} You still have ${money(overall, currency)} to settle with others in ${snapshot.commune.name}.` };
  return { title: "Recorded.", body: `${gone ? next : `${name} gets a note to confirm your ${money(sentMinor, currency)}.`} You still owe ${name} ${money(withThem, currency)} in ${snapshot.commune.name}.` };
}

/** What one person still owes the viewer in a commune, leaving out one share. */
export function leftFrom(snapshot: Snapshot, viewerId: string, debtorId: string, except?: string): number {
  return live(snapshot).reduce((sum, expense) => expense.paidByUserId !== viewerId ? sum : sum + expense.shares
    .filter((share) => share.userId === debtorId && share.id !== except)
    .reduce((inner, share) => inner + outstanding(share), 0), 0);
}

export function pendingReport(share: Share): PaymentReport | null {
  return share.paymentReports?.find((report) => report.status === "pending") ?? null;
}

/**
 * All the viewer has not paid, for someone about to delete their account.
 * Unlike what's left to pay, a share with a payment waiting for an answer
 * still counts for the part that payment doesn't cover. `heldOnly` gives just those parts.
 */
export function unpaidTotals(snapshots: Snapshot[], viewerId: string, heldOnly = false): Totals {
  const totals: Totals = {};
  for (const snapshot of snapshots) for (const expense of live(snapshot)) {
    if (expense.paidByUserId === viewerId) continue;
    for (const share of expense.shares) {
      if (share.userId === viewerId && (!heldOnly || pendingReport(share))) add(totals, snapshot.commune.currency, Math.max(0, outstanding(share) - (pendingReport(share)?.amountMinor ?? 0)));
    }
  }
  return totals;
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
  const parts = calParts(dueOn, today);
  return { text: dueOn <= addDays(today, 6) ? `Due ${parts.dow}` : `Due ${parts.dow} ${parts.day} ${parts.mon}`, tone: "plain" };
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

function isMyTurn(item: Operation, viewerId: string, today: string): boolean {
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

export type Totals = Partial<Record<CurrencyCode, number>>;
function add(totals: Totals, currency: CurrencyCode, minor: number) {
  totals[currency] = (totals[currency] ?? 0) + minor;
}
export function oweTotals(items: Need[], communeId?: string): Totals {
  const totals: Totals = {};
  for (const item of items) if (item.kind === "share" && (!communeId || item.communeId === communeId)) add(totals, item.currency, item.amountMinor);
  return totals;
}
export function owedTotals(items: Waiting[], communeId?: string): Totals {
  const totals: Totals = {};
  for (const item of items) {
    if (communeId && item.communeId !== communeId) continue;
    for (const debtor of item.debtors) add(totals, item.currency, debtor.amountMinor);
  }
  return totals;
}
export function hasAny(totals: Totals): boolean {
  return Object.values(totals).some((value) => (value ?? 0) > 0);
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

/** Things coming up in the next fortnight that are not the viewer's to do yet. */
export function comingUp(snapshots: Snapshot[], viewerId: string, today: string, limit = 3):
  Array<{ key: string; date: string; title: string; meta: string; claimable: boolean }> {
  const out: Array<{ key: string; date: string; title: string; meta: string; claimable: boolean }> = [];
  const until = addDays(today, 14);
  for (const snapshot of snapshots) {
    for (const item of snapshot.operations ?? []) {
      if (item.status !== "open" || item.date > until || (item.assigneeId === viewerId && item.date <= today)) continue;
      if (item.date < today) continue;
      const who = !item.assigneeId ? "nobody yet" : item.assigneeId === viewerId ? "your turn" : `${firstName(memberName(snapshot, item.assigneeId))}’s turn`;
      out.push({ key: `op:${item.id}`, date: item.date, title: item.title, meta: `${snapshot.commune.name} · ${who}`, claimable: !item.assigneeId && item.kind === "task" });
    }
    for (const bill of snapshot.recurringBills ?? []) {
      if (bill.paused || bill.nextDueOn < today || bill.nextDueOn > until) continue;
      const who = bill.paidByUserId === viewerId ? "you pay" : `${firstName(memberName(snapshot, bill.paidByUserId))} pays`;
      out.push({ key: `rb:${bill.id}`, date: bill.nextDueOn, title: `${bill.title} renews`, meta: `${snapshot.commune.name} · ${money(bill.amountMinor, snapshot.commune.currency)}, ${who}`, claimable: false });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, limit);
}

export function payLinksOf(snapshot: Snapshot | undefined, userId: string): PayLink[] {
  return parsePayLinks(snapshot?.payLinks?.[userId]);
}

/** Whether someone has left a commune, or deleted their account. Nobody is there to confirm a payment to them, so it is recorded at once. */
export function hasLeft(snapshot: Snapshot | undefined, userId: string): boolean {
  return snapshot?.members.some((member) => member.userId === userId && member.active === false) ?? false;
}

export function activeMembers(snapshot: Snapshot) {
  return snapshot.members.filter((member) => member.active !== false);
}

export const CURRENCY_WORD: Record<CurrencyCode, string> = { GBP: "pounds", EUR: "euros", USD: "dollars" };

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

/** "so you’re £92.45 ahead overall", or "so in pounds you’re £92.45 ahead" when more than one currency is in play. */
export function standingClause(net: { currency: CurrencyCode; netMinor: number }, manyCurrencies: boolean): string {
  const amount = money(Math.abs(net.netMinor), net.currency);
  const where = manyCurrencies ? `in ${CURRENCY_WORD[net.currency]} ` : "";
  const end = manyCurrencies ? "" : " overall";
  if (net.netMinor > 0) return `so ${where}you’re ${amount} ahead${end}`;
  if (net.netMinor < 0) return `so ${where}you owe ${amount}${end}`;
  return `so ${where}you’re even${end}`;
}

/** Under the Hub's two money tiles: where both directions leave you in this commune. */
export function hubStanding(oweMinor: number, owedMinor: number, currency: CurrencyCode, place: string): string {
  const net = owedMinor - oweMinor;
  if (!oweMinor && !owedMinor) return `Nothing is owed either way in ${place}.`;
  if (net > 0) return `All told you’re ${money(net, currency)} ahead in ${place}.`;
  if (net < 0) return `All told you’re ${money(-net, currency)} behind in ${place}.`;
  return `All told you’re even in ${place}.`;
}

/** The Hub's money sentence under the headline, matching the web Hub. */
export function hubMoneyLine(oweMinor: number, owedMinor: number, currency: CurrencyCode): string {
  if (oweMinor > 0 && owedMinor > 0) {
    return `You’re also owed ${money(owedMinor, currency)}, ${standingClause({ currency, netMinor: owedMinor - oweMinor }, false)}.`;
  }
  if (oweMinor > 0) return "Nobody owes you anything here.";
  if (owedMinor > 0) return "You don’t owe anything here.";
  return "Nothing is owed either way.";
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
  operation?: Operation;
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
  const fromOperation = (item: Operation): WeekItem => ({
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

/** One line for the photo: what this week holds, worded as the web Hub words it. */
export function weekSentence(value: Week): string {
  const late = value.late.length;
  const today = value.days[0]?.items.filter((item) => item.kind !== "bill").length ?? 0;
  const bills = value.days.reduce((sum, day) => sum + day.items.filter((item) => item.kind === "bill").length, 0);
  const parts = [late ? `${late} late` : "", today ? `${today} due today` : "", bills ? `${bills} ${bills === 1 ? "bill" : "bills"} due this week` : ""].filter(Boolean);
  if (!parts.length) return "A quiet week.";
  return `${cap(joinAnd(parts))}.`;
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
  const what = undated.length === 2 ? joinAnd(undated.map((need) => need.title)) : `${cap(word(undated.length))} bills`;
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
    const when = next.date < today ? "late" : next.date === today ? "today" : calParts(next.date, today).dow;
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

export const SECRET = /password|passcode|door code|access code|pin code|\bcode\b/i;
const PHONE = /^\+?[\d ()-]{7,}$/;
const PRIORITY = ["Emergency", "Wi-Fi", "Keys / door", "Bins", "Contacts", "House rules", "Other"];
export type Essential = {
  id: string; title: string; category: string | null;
  facts: Array<{ label: string; value: string; secret: boolean; phone: boolean }>;
  /** When there are no labelled facts, the note's first line. */
  summary: string;
};
/** Shared notes as the Hub shows them: the details people look up most first, facts in place, secrets marked. */
export function essentials(snapshot: Snapshot, limit = 4): Essential[] {
  const rank = (pill?: string) => {
    const index = PRIORITY.indexOf(pill === "Landlord" ? "Contacts" : pill ?? "");
    return index === -1 ? PRIORITY.length : index;
  };
  return [...(snapshot.notes ?? [])]
    .sort((a, b) => rank(a.pill) - rank(b.pill))
    .slice(0, limit)
    .map((note) => {
      const facts = shownFacts(note).slice(0, 3)
        .map(([label, value]) => ({ label: shownLabel(label), value, secret: SECRET.test(label), phone: !SECRET.test(label) && PHONE.test(value.trim()) }));
      const category = note.pill && note.pill !== note.title ? note.pill : null;
      return { id: note.id, title: note.title, category, facts, summary: facts.length ? "" : (note.lede || note.body || "").slice(0, 120) };
    });
}

/** Bills newest first by their date; bills with no date last, newest added first. */
export function byBillDate(a: Expense, b: Expense): number {
  if (a.dueOn && b.dueOn) return b.dueOn.localeCompare(a.dueOn) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  if (a.dueOn) return -1;
  if (b.dueOn) return 1;
  return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
}

/** Bills under the month of their date ("December", "No due date"), in the order given, with each month's total. */
export function billMonths(list: Expense[], today: string): Array<{ key: string; label: string; totalMinor: number; items: Expense[] }> {
  const groups: Array<{ key: string; label: string; totalMinor: number; items: Expense[] }> = [];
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
export function billStand(expense: Expense, viewerId: string, today: string, currency: CurrencyCode): { kind: "owe" | "sent" | "owed" | "settled" | "others"; text: string; tone: Tone } {
  const mine = expense.shares.find((share) => share.userId === viewerId);
  const paidByMe = expense.paidByUserId === viewerId;
  const owedToMe = paidByMe ? expense.shares.reduce((sum, share) => sum + (share.userId === viewerId ? 0 : outstanding(share)), 0) : 0;
  const iOwe = !paidByMe && mine ? outstanding(mine) : 0;
  // Said to be sent in full: the next move is the payer's, so it isn't called owed or late.
  if (mine && iOwe && (pendingReport(mine)?.amountMinor ?? 0) >= iOwe) return { kind: "sent", text: `Sent ${money(iOwe, currency)}, unconfirmed`, tone: "plain" };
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
export function billPeople(expense: Expense, snapshot: Snapshot, viewerId: string, today: string): {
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

export type FoundShare = { snapshot: Snapshot; expense: Expense; share: Share };

/** The shares a pay or paid sheet is about, in the order asked. */
export function findShares(snapshots: Snapshot[], shareIds: string[]): FoundShare[] {
  const found: FoundShare[] = [];
  for (const id of shareIds) {
    const hit = snapshots.flatMap((snapshot) => snapshot.expenses.flatMap((expense) => expense.shares
      .filter((share) => share.id === id).map((share) => ({ snapshot, expense, share }))))[0];
    if (hit && !found.some((item) => item.share.id === id)) found.push(hit);
  }
  return found;
}

/**
 * Paying someone everything at once: the shares in the list still open to
 * the first one's payer, in the first one's currency. A share already
 * reported, settled, voided, or owed to someone else drops out.
 */
export function payAllShares(snapshots: Snapshot[], shareIds: string[]): FoundShare[] {
  const open = findShares(snapshots, shareIds).filter(({ expense, share }) => !expense.voidedAt && outstanding(share) > 0 && !pendingReport(share));
  const first = open[0];
  if (!first) return [];
  return open.filter(({ snapshot, expense }) => expense.paidByUserId === first.expense.paidByUserId && snapshot.commune.currency === first.snapshot.commune.currency);
}

/**
 * The words that close paying someone several bills at once, as paidOutcome
 * does for one: square with everyone, square with them, or what is left.
 */
export function paidAllOutcome(settled: Settle, shareIds: string[], creditorId: string, name: string, currency: CurrencyCode, sentMinor: number, gone = false) {
  const next = gone ? "They’ve left, so there’s nothing to confirm." : `${name} gets a note to confirm each bill.`;
  const rest = (items: ShareNeed[]) => items.filter((item) => !shareIds.includes(item.shareId)).reduce((sum, item) => sum + item.amountMinor, 0);
  const rows = settled.youOwe.filter((row) => row.currency === currency);
  const withThem = rows.filter((row) => row.userId === creditorId).reduce((sum, row) => sum + rest(row.items), 0);
  const overall = rows.reduce((sum, row) => sum + rest(row.items), 0);
  if (overall <= 0) return { title: "All square.", body: `${next} Nothing is left for you to pay. Commune records it, it never moves your money.` };
  if (withThem <= 0) return { title: `All square with ${name}.`, body: `${next} You still have ${money(overall, currency)} to settle with others.` };
  return { title: "Recorded.", body: `${gone ? next : `${name} gets a note to confirm your ${money(sentMinor, currency)}.`} You still owe ${name} ${money(withThem, currency)}.` };
}
