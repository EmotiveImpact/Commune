import { memo, useState } from "react";
import { useApp, type AppState, type CurrencyCode, type LiveExpenseRow } from "../state";
import { Avatar, Pill } from "../ui/widgets";
import { cx } from "../ui/cx";
import { RecipientReminderCount, ReminderAllowanceNotice } from "../ui/ReminderUsage";
import { Plus, ReceiptText, ChevronDown, ChevronRight, Search } from "lucide-react";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { LIMITS } from "../data/limits";
import { ReminderFlowDialog, useReminderFlow } from "../ui/ReminderConfirm";
import { formatReminderDay, reminderEligibility } from "../data/reminders";
import { LatestReportAnswer, pendingReport, useReceiptActions } from "../ui/Receipts";
import { todayIso } from "../data/operations";
import type { Share } from "../live/model";
import { CalendarDate } from "../ui/CalendarDate";
import { initialsOf, type Hub } from "../data/household";
import { formatMoney } from "@commune/core";
import "./Money.css";
import { seenStory } from "../stories/choose";
import { FirstBillCard } from "../stories/StoryParts";

// Months start at midnight UTC, as the shared records count them.
function monthName(month: string): string {
  const date = new Date(`${month}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC",
    ...(date.getUTCFullYear() === new Date().getUTCFullYear() ? {} : { year: "numeric" }) }).format(date);
}

/** The commune a list belongs to, with Change, as the phone app heads Expenses. Phone only. */
const CommuneBar = memo(function CommuneBar({ name, type, photo, people, onChange }: {
  name: string; type: Hub["type"]; photo: string; people: number; onChange: (open: boolean) => void;
}) {
  return <button className="c-commune-bar" type="button" onClick={() => onChange(true)}>
    <span className={cx("c-commune-bar-photo", coverToneClass({ type, photo }))} aria-hidden="true">{photo ? <CoverImage hub={{ type, photo }} placement="thumb" /> : null}</span>
    <span className="c-commune-bar-copy"><strong>{name}</strong><small>{type} · {people} {people === 1 ? "person" : "people"}</small></span>
    <span className="c-commune-bar-change">Change<span className="c-visually-hidden"> commune</span><ChevronDown size={16} aria-hidden="true" /></span>
  </button>;
});

function HubBar() {
  const { hub, setMoreOpen } = useApp();
  return <CommuneBar name={hub.name} type={hub.type} photo={hub.photo} people={hub.members.length} onChange={setMoreOpen} />;
}

export function ExpensesScreen() {
  const { go, expenses, voidedExpenses, session, hub, expenseHistory, loadEarlierExpenses, setMoreOpen } = useApp();
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<"All" | "Open" | "Settled" | "Voided">("All");
  // Open expenses always show. Settled and voided ones show from the start of
  // the latest month (UTC) with a settled one loaded, or of this month, and
  // Show earlier reaches back a month at a time.
  const [shownFrom, setShownFrom] = useState(() => {
    const newest = Math.max(...expenses.filter((row) => !row.open).map((row) => Date.parse(row.createdAt ?? "")).filter(Number.isFinite));
    return `${new Date(Number.isFinite(newest) ? newest : Date.now()).toISOString().slice(0, 7)}-01`;
  });
  const [earlier, setEarlier] = useState<"" | "loading" | "error">("");
  const shown = (row: (typeof expenses)[number]) =>
    row.open || !row.createdAt || Date.parse(row.createdAt) >= Date.parse(`${shownFrom}T00:00:00Z`);
  const needle = searchQuery.trim().toLocaleLowerCase();
  // Voided expenses are history only: never in All, Open, Settled or a total.
  const showVoided = filter === "Voided";
  const pool = showVoided ? voidedExpenses : expenses;
  const more = filter !== "Open" && (pool.some((row) => !shown(row)) ||
    (showVoided ? expenseHistory.olderVoidedCount : expenseHistory.olderCount - expenseHistory.olderVoidedCount) > 0);
  async function showEarlier() {
    setEarlier("loading");
    try {
      const month = await loadEarlierExpenses(shownFrom, showVoided);
      if (month) setShownFrom(month);
      setEarlier("");
    } catch {
      setEarlier("error");
    }
  }
  const rows = [...pool.filter((row) => row.open), ...pool.filter((row) => !row.open && shown(row))]
    .filter((row) => {
      if (filter === "All") return true;
      if (filter === "Open") return row.open === true;
      if (filter === "Settled") return row.status === "settled";
      return true;
    })
    .filter(
      (row) =>
        !needle ||
        [row.name, row.category, row.paidBy, row.statusLabel].some((value) =>
          value.toLocaleLowerCase().includes(needle),
        ),
    );

  return (
    <>
      <CommuneBar name={hub.name} type={hub.type} photo={hub.photo} people={hub.members.length} onChange={setMoreOpen} />
      <div className="a-toolbar">
        <div className="a-filters">
          {(voidedExpenses.length || expenseHistory.olderVoidedCount ? ["All", "Open", "Settled", "Voided"] as const : ["All", "Open", "Settled"] as const).map((chip) => (
            <button
              key={chip}
              className={cx("a-chip", filter === chip && "is-on")}
              type="button"
              aria-pressed={filter === chip}
              onClick={() => setFilter(chip)}
            >
              {chip}
            </button>
          ))}
        </div>
        <label className="c-record-filter"><Search size={16} aria-hidden="true" /><input type="search"
          aria-label="Filter expenses in this commune" placeholder="Filter expenses…" maxLength={LIMITS.search}
          value={searchQuery} onChange={event => setSearchQuery(event.target.value)} /></label>
        <button className="a-btn" type="button" onClick={() => go("add-expense")}>
          <Plus size={16} aria-hidden="true" /> Add expense
        </button>
      </div>
      <p className="c-scope-label" data-answer="fade">{showVoided
        ? `${rows.length} voided ${rows.length === 1 ? "expense" : "expenses"} · kept for history, not counted in any balance`
        : `${rows.length} ${rows.length === 1 ? "expense" : "expenses"} · ${formatMoney(rows.reduce((sum, row) => sum + row.amountMinor, 0), hub.currency)} total recorded in this view`}</p>
      <section className="c-expense-list" aria-label="Shared expenses">
        {rows.map(row => <ExpenseCard key={row.id} row={row} viewerId={session?.userId} currency={hub.currency} go={go} />)}
        {!rows.length && <p className="c-money-empty">No expenses match this view. Try another filter or search.</p>}
      </section>
      {more ? <div data-flip="" className="c-settle-footer">
        {earlier === "error" ? <p role="alert">Earlier expenses couldn’t be loaded. Try again.</p>
          : <p role="status">{earlier === "loading" ? "Loading earlier expenses…"
            : `${showVoided ? "Voided" : "Settled"} expenses before ${monthName(shownFrom)} aren’t shown yet.`}</p>}
        <button className="a-btn ghost" type="button" disabled={earlier === "loading"} aria-busy={earlier === "loading"}
          onClick={() => void showEarlier()}>Show earlier</button>
      </div> : null}
    </>
  );
}

// One expense in the list. It re-renders when its row does, not when the
// filter around it changes.
const ExpenseCard = memo(function ExpenseCard({ row, viewerId, currency, go }: {
  row: LiveExpenseRow; viewerId: string | undefined; currency: CurrencyCode; go: AppState["go"];
}) {
  const yours = row.shares.find(share => share.userId === viewerId);
  return <button className="c-expense-entry" type="button" data-flip="" onClick={() => go("expense", { expense: row.id })}>
    <span className="c-expense-card-head"><span className="c-money-icon"><ReceiptText size={19} strokeWidth={1.5} aria-hidden="true" /></span><span className="c-expense-copy"><strong>{row.name}</strong></span><Pill tone={row.voidedAt ? undefined : row.status}>{row.statusLabel}</Pill></span>
    <span className="c-expense-amount"><span><small>Total paid</small><strong>{row.amount}</strong></span><span className="c-expense-personal"><small>Your share</small><span>{yours ? formatMoney(yours.amountMinor, currency) : "Not included"}</span></span></span>
    <span className="c-expense-card-foot">{row.dueOn && <CalendarDate date={row.dueOn} label="Due" />}<span className="c-expense-footer-copy"><span>Paid by {row.paidBy}</span><small>{row.category}{row.dueOn ? ` · due ${row.due}` : ""}</small></span><ChevronRight size={16} aria-hidden="true" /></span>
  </button>;
});

export function ExpensesEmptyScreen() {
  const { go, session } = useApp();
  if (!session?.hasHubs) {
    return (
      <div className="a-empty">
        <h2>Create your first commune.</h2>
        <p>Then you can add an expense and share it with members.</p>
        <button className="a-btn" type="button" onClick={() => go("commune-new")}>Create a commune</button>
      </div>
    );
  }
  return (
    <>
      <HubBar />
      <div className="a-toolbar">
        <button className="a-btn" type="button" onClick={() => go("add-expense")}>
          <Plus size={16} aria-hidden="true" /> Add expense
        </button>
      </div>
      <div className="a-empty">
        <h2>No expenses yet.</h2>
        <p>Add something you’ve paid for and share it with your commune.</p>
      </div>
      <FirstBillCard story={seenStory()} onAdd={() => go("add-expense")} quiet />
    </>
  );
}

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

type Move = { expense: LiveExpenseRow; share: Share; outstanding: number };
type PersonMoves = { userId: string; items: Move[]; total: number };

/** Outstanding shares gathered by the other person, each person's oldest bill first. */
function byPerson(moves: Move[], other: (move: Move) => string): PersonMoves[] {
  const sorted = [...moves].sort((a, b) => (a.expense.dueOn ?? "9999").localeCompare(b.expense.dueOn ?? "9999"));
  const groups = new Map<string, Move[]>();
  for (const move of sorted) groups.set(other(move), [...(groups.get(other(move)) ?? []), move]);
  return [...groups].map(([userId, items]) => ({ userId, items, total: items.reduce((sum, item) => sum + item.outstanding, 0) }));
}

/** When a bill is due, in words. Only what you owe yourself is ever marked late. */
function dueWords(expense: LiveExpenseRow, today: string, waiting: boolean): { text: string; late: boolean } {
  if (!expense.dueOn) return { text: "no due date", late: false };
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${expense.dueOn}T00:00:00Z`)) / 86400000);
  if (days > 0) return { text: `${days} ${days === 1 ? "day" : "days"} ${waiting ? "past due" : "overdue"}`, late: !waiting };
  if (days === 0) return { text: "due today", late: false };
  return { text: `due ${expense.due}`, late: false };
}

const firstName = (name: string) => name.split(" ")[0] || name;
const partsOf = (items: Move[]) => items.map(({ share, expense, outstanding }) => ({ shareId: share.id, expenseName: expense.name, outstandingMinor: outstanding }));

/**
 * Settle, by person: who you owe and who owes you, one row each with one
 * total, as the phone app shows it. A row with several bills lists them
 * underneath, and paying or confirming from the row covers them all.
 */
export function SettleScreen() {
  const { go, hub, expenses, session, reminderTargets, reminderUsage, sentReminders, sendReminder, personName, payLinksFor } = useApp();
  const reminder = useReminderFlow(sendReminder);
  const [message, setMessage] = useState("");
  const receipts = useReceiptActions(setMessage);
  const me = session?.userId;
  const today = todayIso();
  const fm = (minor: number) => formatMoney(minor, hub.currency);
  const moves: Move[] = expenses.flatMap((expense) =>
    expense.shares
      .filter((share) => share.userId !== expense.paidByUserId && share.amountMinor > share.settledMinor)
      .filter((share) => share.userId === me || expense.paidByUserId === me)
      .map((share) => ({ expense, share, outstanding: share.amountMinor - share.settledMinor })),
  );
  const mine = moves.filter(({ share }) => share.userId === me);
  const theirs = moves.filter(({ expense }) => expense.paidByUserId === me);
  const sum = (list: Move[]) => list.reduce((total, { outstanding }) => total + outstanding, 0);
  const youOwe = sum(mine);
  const youAreOwed = sum(theirs);
  // What you have said you paid waits for the bill payer; it is not asked for twice.
  const waiting = mine.filter(({ share }) => pendingReport(share));
  const toPay = byPerson(mine.filter(({ share }) => !pendingReport(share)), ({ expense }) => expense.paidByUserId);
  const toCollect = byPerson(theirs, ({ share }) => share.userId);
  const nudgeable = theirs.some(({ share }) => !pendingReport(share));
  // The receipt ledger is the confirmation history: every entry the viewer
  // recorded or had recorded against their own share, newest first.
  const recent = expenses.flatMap((expense) => expense.shares
    .filter((share) => share.userId !== expense.paidByUserId && (share.userId === me || expense.paidByUserId === me))
    .flatMap((share) => (share.receipts ?? []).map((receipt) => ({ expense, share, receipt }))))
    .sort((a, b) => Date.parse(b.receipt.reversedAt ?? b.receipt.recordedAt) - Date.parse(a.receipt.reversedAt ?? a.receipt.recordedAt))
    .slice(0, 8);

  // One sentence first, then where that leaves you once both directions count: the same words as Home.
  const owedTo = new Set(mine.map(({ expense }) => expense.paidByUserId));
  const oneName = owedTo.size === 1 ? personName([...owedTo][0], "the bill payer", { left: true }) : "";
  const headline = youOwe
    ? `You owe ${fm(youOwe)} to ${oneName || `${NUMBER_WORDS[owedTo.size] ?? owedTo.size} people`}.`
    : youAreOwed ? `You’re owed ${fm(youAreOwed)}.` : "You’re all square here.";
  const net = youAreOwed - youOwe;
  const overall = net > 0 ? `so you’re ${fm(net)} ahead overall` : net < 0 ? `so you owe ${fm(-net)} overall` : "so you’re even overall";
  const waitingNames = [...new Set(waiting.map(({ expense }) => firstName(personName(expense.paidByUserId, "the bill payer"))))];
  const subline = [
    youOwe && youAreOwed ? `You’re owed ${fm(youAreOwed)}, ${overall}.` : !youOwe && !youAreOwed ? "Nothing to pay and nothing waiting to collect." : "",
    waiting.length ? `${fm(sum(waiting))} of what you owe is waiting for ${waitingNames.length === 1 ? waitingNames[0] : "them"} to confirm.` : "",
  ].filter(Boolean).join(" ");

  const face = (userId: string) => {
    const member = hub.members.find((item) => item.userId === userId);
    return <Avatar tone={member?.cls ?? "house"} initials={member?.ini ?? initialsOf(personName(userId, ""))} decorative />;
  };
  // A row with one bill names it and opens it. With several, the row names them all and opens to list each one.
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const meta = (key: string, items: Move[], receiving: boolean) => {
    if (items.length === 1) {
      const due = dueWords(items[0].expense, today, receiving);
      return <button className="c-sp-meta is-link" type="button" onClick={() => go("expense", { expense: items[0].expense.id })}>
        <span>{items[0].expense.name}</span><span className={cx("c-sp-due", due.late && "is-late")}>{due.text}</span>
      </button>;
    }
    const late = items.filter(({ expense }) => dueWords(expense, today, receiving).late).length;
    const open = shown.has(key);
    // The arrow stays with the last word, so it never wraps to a line of its own.
    const titles = items.map(({ expense }) => expense.name).join(", ");
    const cut = titles.lastIndexOf(" ") + 1;
    return <button className="c-sp-meta is-link" type="button" aria-expanded={open}
      onClick={() => { const next = new Set(shown); if (open) next.delete(key); else next.add(key); setShown(next); }}>
      <span>{titles.slice(0, cut)}<span className="c-sp-last">{titles.slice(cut)}<ChevronDown className="c-sp-more" size={15} aria-hidden="true" /></span></span>
      {late ? <span className="c-sp-due is-late">{late} overdue</span> : null}
      <span className="c-visually-hidden">{open ? "Hide" : "Show"} the {items.length} bills</span>
    </button>;
  };
  const bills = (key: string, items: Move[], receiving: boolean) => items.length > 1 && shown.has(key) ? <ul className="c-sp-bills">
    {items.map(({ expense, share, outstanding }) => {
      const due = dueWords(expense, today, receiving);
      return <li key={share.id}><button type="button" onClick={() => go("expense", { expense: expense.id })}>
        <span className="c-sp-bill-name">{expense.name}</span>
        <span className={cx("c-sp-bill-due", due.late && "is-late")}>{due.text}</span>
        <span className="c-sp-bill-amt">{fm(outstanding)}</span>
        <ChevronRight size={15} aria-hidden="true" />
      </button></li>;
    })}
  </ul> : null;
  // People who say they have paid come first: that is the one thing here only you can answer.
  toCollect.sort((a, b) => Number(b.items.some(({ share }) => pendingReport(share))) - Number(a.items.some(({ share }) => pendingReport(share))));

  return (
    <>
      <HubBar />
      <div className="c-settle-head" data-answer="fade">
        <h2 className="c-settle-headline">{headline}</h2>
        {subline ? <p className="c-settle-subline">{subline}</p> : null}
      </div>
      {/* What was recorded is said in the toast; only what could not be done stays here. */}
      {message ? <p className="a-form-error" role="alert">{message}</p> : null}
      {!moves.length ? <div className="a-panel c-sp-panel c-sp-square" data-flip="">
        <strong>Nothing to settle.</strong>
        <p>Commune records what you pay each other. It never moves your money.</p>
      </div> : <div className="c-settle-columns">
        <section className="c-sp-group" aria-label="You owe" data-flip-box="">
          <h2 className="c-sp-kicker"><span>You owe</span><span>{fm(youOwe - sum(waiting))}</span></h2>
          <div className="a-panel c-sp-panel">
            {toPay.map(({ userId, items, total }) => {
              const payerName = personName(userId, "the bill payer");
              const target = {
                shareId: items[0].share.id, payerName, payerId: userId, expenseName: items.map(({ expense }) => expense.name).join(", "),
                outstandingMinor: total, currency: hub.currency, parts: items.length > 1 ? partsOf(items) : undefined,
              };
              const payable = Boolean(payLinksFor(userId)?.length);
              return <div className="c-sp-row" key={userId} data-row="" data-flip="" data-answer="wash">
                {face(userId)}
                <div className="c-sp-top"><strong className="c-sp-name">{personName(userId, "The bill payer", { left: true })}</strong><span className="c-sp-amt">{fm(total)}</span></div>
                {meta(`owe:${userId}`, items, false)}
                <div className="c-sp-actions">
                  {payable ? <>
                    <button className="a-btn ghost" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.report(target); }}>
                      Already paid{" "}<span className="c-visually-hidden">{payerName}</span>
                    </button>
                    <button className="a-btn" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.pay(target); }}>
                      Pay{" "}<span className="c-visually-hidden">{payerName} {fm(total)}</span>
                    </button>
                  </> : <button className="a-btn ghost" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.report(target); }}>
                    I’ve paid{" "}<span className="c-visually-hidden">{payerName} {fm(total)}</span>
                  </button>}
                </div>
                {bills(`owe:${userId}`, items, false)}
                {items.map(({ share }) => <LatestReportAnswer key={share.id} share={share} currency={hub.currency} viewerId={me} names={(id) => personName(id, "The bill payer")} />)}
              </div>;
            })}
            {!toPay.length ? <p data-flip="" className="c-money-empty">{waiting.length ? "Nothing else to pay." : "Nothing to pay."}</p> : null}
          </div>
          {waiting.length ? <>
            <h2 className="c-sp-kicker"><span>Waiting for them to confirm</span><span>{fm(sum(waiting))}</span></h2>
            <div className="a-panel c-sp-panel">
              {waiting.map(({ expense, share }) => {
                const report = pendingReport(share)!;
                const payerName = personName(expense.paidByUserId, "the bill payer");
                return <div className="c-sp-row is-waiting" key={share.id} data-row="" data-flip="">
                  {face(expense.paidByUserId)}
                  <div className="c-sp-top"><strong className="c-sp-name">{personName(expense.paidByUserId, "The bill payer", { left: true })}</strong><span className="c-sp-amt">{fm(report.amountMinor)}</span></div>
                  <span className="c-sp-meta">{expense.name}. You recorded {fm(report.amountMinor)} on {formatReminderDay(report.sentOn)}. {firstName(payerName)} confirms it.</span>
                  <div className="c-sp-actions">
                    <button className="c-sp-text" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); void receipts.withdraw(report); }}>
                      Withdraw{" "}<span className="c-visually-hidden">your report for {expense.name}</span>
                    </button>
                  </div>
                </div>;
              })}
            </div>
          </> : null}
        </section>
        <section className="c-sp-group" aria-label="Owed to you" data-flip-box="">
          <h2 className="c-sp-kicker"><span>Owed to you</span><span>{fm(youAreOwed)}</span></h2>
          <div className="a-panel c-sp-panel">
            {nudgeable ? <ReminderAllowanceNotice usage={reminderUsage} /> : null}
            {toCollect.map(({ userId, items, total }) => {
              const debtorName = personName(userId, "this member");
              const first = firstName(debtorName);
              const said = items.filter(({ share }) => pendingReport(share));
              const open = items.filter(({ share }) => !pendingReport(share));
              // A nudge is about one bill: the oldest one that can take one today.
              const checks = open.map((item) => ({ item, eligibility: reminderEligibility({
                kind: "nudge", recipientId: userId, usage: reminderUsage, sent: sentReminders, dueOn: item.expense.dueOn,
                target: reminderTargets.find((entry) => entry.kind === "nudge" && entry.sourceId === item.share.id),
              }) }));
              const ready = checks.find(({ eligibility }) => eligibility.canSend);
              const openTotal = sum(open);
              const check = checks[0]?.eligibility;
              const wait = ready || !check ? "" : check.state === "not-due" && open[0].expense.dueOn ? `Nudge from ${formatReminderDay(open[0].expense.dueOn)}`
                : check.state === "undated" ? "No due date" : check.reason;
              return <div className="c-sp-row is-owed" key={userId} data-row="" data-flip="" data-answer="wash">
                {face(userId)}
                <div className="c-sp-top"><strong className="c-sp-name">{personName(userId, "A former member", { left: true })}</strong><span className="c-sp-amt">{fm(total)}</span></div>
                {meta(`owed:${userId}`, items, true)}
                {open.length ? <div className="c-sp-actions">
                  {ready ? <button className="a-btn ghost" type="button" onClick={() => { setMessage(""); reminder.open({ kind: "nudge", sourceId: ready.item.share.id, recipientId: userId, name: personName(userId, "your housemate"), subject: ready.item.expense.name, amount: fm(ready.item.outstanding), dueOn: ready.item.expense.dueOn }); }}>
                    Nudge {first}{" "}<span className="c-visually-hidden">about {ready.item.expense.name}</span>
                  </button> : wait ? <span className="c-sp-wait">{wait}</span> : null}
                </div> : null}
                {open.length ? <button className="c-sp-text c-sp-received" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.record({
                  shareId: open[0].share.id, debtorName, expenseName: open.map(({ expense }) => expense.name).join(", "), shareMinor: open[0].share.amountMinor,
                  outstandingMinor: open.length > 1 ? openTotal : open[0].outstanding, currency: hub.currency, expenseId: open[0].expense.id,
                  parts: open.length > 1 ? partsOf(open) : undefined }); }}>
                  Mark as received{" "}<span className="c-visually-hidden">from {debtorName}</span>
                </button> : null}
                {said.map(({ expense, share }) => {
                  const report = pendingReport(share)!;
                  return <div className="c-sp-card" role="note" key={share.id}>
                    <p>{first} says they’ve paid you {fm(report.amountMinor)} for {expense.name}, sent {formatReminderDay(report.sentOn)}{report.reference ? `, reference “${report.reference}”` : ""}.</p>
                    <div className="c-sp-card-actions">
                      <button className="a-btn" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.answer({ report, debtorName, expenseName: expense.name, currency: hub.currency, decision: "confirm", expenseId: expense.id }); }}>
                        Confirm {fm(report.amountMinor)}{" "}<span className="c-visually-hidden">from {debtorName} for {expense.name}</span>
                      </button>
                      <button className="a-btn ghost" type="button" disabled={receipts.busy} onClick={() => { setMessage(""); receipts.answer({ report, debtorName, expenseName: expense.name, currency: hub.currency, decision: "decline" }); }}>
                        Not received{" "}<span className="c-visually-hidden">from {debtorName} for {expense.name}</span>
                      </button>
                    </div>
                  </div>;
                })}
                {bills(`owed:${userId}`, items, true)}
                {(reminderUsage?.recipientUsage[userId] ?? 0) > 0 ? <p className="c-sp-hint"><RecipientReminderCount usage={reminderUsage} recipientId={userId} /></p> : null}
              </div>;
            })}
            {!toCollect.length ? <p data-flip="" className="c-money-empty">Nothing waiting to collect.</p> : null}
          </div>
        </section>
      </div>}
      {recent.length > 0 && <section data-flip="" className="a-panel c-settle-recent" aria-label="Recent repayments">
        <h2>Recent repayments</h2>
        {recent.map(({ expense, share, receipt }) => {
          const debtor = hub.members.find((member) => member.userId === share.userId);
          const payer = hub.members.find((member) => member.userId === expense.paidByUserId);
          const own = share.userId === me;
          const other = own ? personName(expense.paidByUserId, "the bill payer", { left: true }) : personName(share.userId, "A former member", { left: true });
          return <button data-flip="" className="c-settle-receipt" type="button" key={receipt.id} onClick={() => go("expense", { expense: expense.id })}>
            <Avatar tone={own ? payer?.cls ?? "house" : debtor?.cls ?? "house"} initials={own ? payer?.ini ?? initialsOf(personName(expense.paidByUserId, "")) : debtor?.ini ?? initialsOf(personName(share.userId, ""))} />
            <span className="grow"><strong>{own ? `You to ${other}` : `${other} to you`}</strong>
              <small>{expense.name} · received {formatReminderDay(receipt.receivedOn)}{receipt.reference ? ` · ${receipt.reference}` : ""}{receipt.reversedAt ? ` · reversed: ${receipt.reversalReason}` : ""}</small></span>
            <span className="amt">{formatMoney(receipt.amountMinor, hub.currency)}</span>
            <Pill tone={receipt.reversedAt ? "open" : "settled"}>{receipt.reversedAt ? "Reversed" : "Recorded as received"}</Pill>
          </button>;
        })}
        <p className="c-settle-explainer">A receipt record in Commune, not bank verification. Open an expense to see its full history.</p>
      </section>}
      <div data-flip="" className="c-settle-footer"><p>Commune records what you pay each other. It never moves money.</p><button className="a-btn ghost" type="button" onClick={() => go("breakdown")}>View breakdown</button></div>
      <ReminderFlowDialog flow={reminder} usage={reminderUsage} />
      {receipts.dialogs}
    </>
  );
}

export function SettleEvenScreen() {
  const { go, session } = useApp();
  if (!session?.hasHubs) {
    return (
      <div className="a-empty">
        <h2>No commune yet.</h2>
        <p>Create one to track individual shares.</p>
        <button className="a-btn" type="button" onClick={() => go("commune-new")}>Create a commune</button>
      </div>
    );
  }
  return (
    <SettleScreen />
  );
}
