import { memo, useCallback, useState } from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { formatMoney } from "@commune/core";
import { useApp, type AppState, type CurrencyCode, type LiveExpenseRow } from "../state";
import type { Hub } from "../data/household";
import { LIMITS } from "../data/limits";
import { todayIso } from "../data/operations";
import { billMonths, billStand, byBillDate } from "../data/standing";
import { firstName } from "../data/words";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { SplitBar } from "../ui/Lead";
import { PageAction } from "../ui/PageAction";
import { useWide } from "../ui/useWide";
import { cx } from "../ui/cx";
import { Face, Row, RowButton, RowList, State } from "../ui/rows";
import { seenStory } from "../stories/choose";
import { FirstBillCard } from "../stories/StoryParts";
import "./Money.css";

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
    <span className="c-commune-bar-change">Change{" "}<span className="c-visually-hidden">commune</span><ChevronDown size={16} aria-hidden="true" /></span>
  </button>;
});

function HubBar() {
  const { hub, setMoreOpen } = useApp();
  return <CommuneBar name={hub.name} type={hub.type} photo={hub.photo} people={hub.members.length} onChange={setMoreOpen} />;
}

export function ExpensesScreen() {
  const { go, expenses, voidedExpenses, session, hub, expenseHistory, loadEarlierExpenses, setMoreOpen } = useApp();
  const wide = useWide();
  const add = useCallback(() => go("add-expense"), [go]);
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
  const today = todayIso();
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

  const chips = [["All", "All"], ["Open", "To settle"], ["Settled", "Settled"],
    ...(voidedExpenses.length || expenseHistory.olderVoidedCount ? [["Voided", "Voided"]] : [])] as Array<[typeof filter, string]>;
  const bills = `${rows.length} ${rows.length === 1 ? "bill" : "bills"}`;
  const total = `${formatMoney(rows.reduce((sum, row) => sum + row.amountMinor, 0), hub.currency)} in all.`;
  const viewerId = session?.userId ?? "";

  return (
    <div className="c-expenses">
      <PageAction label="Add a bill" onAdd={add} />
      {wide ? <MonthSide expenses={expenses} viewerId={viewerId} currency={hub.currency} /> : null}
      <CommuneBar name={hub.name} type={hub.type} photo={hub.photo} people={hub.members.length} onChange={setMoreOpen} />
      <div className="c-expenses-tools">
        <div className="c-pills" role="group" aria-label="Show">
          {chips.map(([id, label]) => <button key={id} className={cx("c-pill", filter === id && "is-on")} type="button"
            aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
        </div>
        <label className="c-record-filter"><Search size={16} aria-hidden="true" /><input type="search"
          aria-label="Filter bills in this commune" placeholder="Filter bills…" maxLength={LIMITS.search}
          value={searchQuery} onChange={event => setSearchQuery(event.target.value)} /></label>
        {wide ? null : <RowButton variant="primary" size="md" onClick={add}>
          <Plus size={16} aria-hidden="true" /> Add{" "}<span className="c-visually-hidden">a bill</span>
        </RowButton>}
      </div>
      <p className="c-expenses-sum" data-answer="fade">{showVoided ? `${bills} voided, kept for history and not counted in any balance.`
        : filter === "Open" ? `${bills} still to settle, ${total}`
        : filter === "Settled" ? `${bills} settled, ${total}` : `${bills}, ${total}`}</p>
      {rows.length ? <div className="c-expense-months">{billMonths([...rows].sort(byBillDate), today).map((month) => <section className="c-expense-month" key={month.key} aria-labelledby={`month-${month.key}`}>
        <h2 id={`month-${month.key}`}><span>{month.label}</span>{" "}<span>{formatMoney(month.totalMinor, hub.currency)}</span></h2>
        <RowList labelledBy={`month-${month.key}`}>{month.items.map((row) =>
          <BillRow key={row.id} row={row} viewerId={viewerId} currency={hub.currency} today={today} go={go} />)}</RowList>
      </section>)}</div>
        : <div className="r-panel c-expenses-none"><p>{needle ? "No bills match. Try another search." : filter === "Open" ? "Nothing left to settle here."
          : filter === "Settled" ? "No settled bills yet." : "Nothing recorded here yet. Add the first bill."}</p></div>}
      {more ? <div data-flip="" className="c-settle-footer">
        {earlier === "error" ? <p role="alert">Earlier bills couldn’t be loaded. Try again.</p>
          : <p role="status">{earlier === "loading" ? "Loading earlier bills…"
            : `${showVoided ? "Voided" : "Settled"} bills before ${monthName(shownFrom)} aren’t shown yet.`}</p>}
        <button className="a-btn ghost" type="button" disabled={earlier === "loading"} aria-busy={earlier === "loading"}
          onClick={() => void showEarlier()}>Show earlier</button>
      </div> : null}
    </div>
  );
}

const TONES = [1, 2, 3, 4, 5] as const;
const CATEGORIES_SHOWN = 4;

/** What rows come to for each key, the largest first. */
function totalsBy(rows: LiveExpenseRow[], key: (row: LiveExpenseRow) => string): Array<[string, number]> {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(key(row), (totals.get(key(row)) ?? 0) + row.amountMinor);
  return [...totals].sort((a, b) => b[1] - a[1]);
}

/** Beside the list on a computer: what this month went on, and who paid for it up front. */
function MonthSide({ expenses, viewerId, currency }: { expenses: LiveExpenseRow[]; viewerId: string; currency: CurrencyCode }) {
  const { personName } = useApp();
  const today = todayIso();
  const months = billMonths([...expenses].sort(byBillDate), today).filter((month) => month.items[0]?.dueOn);
  const month = months.find((item) => item.items[0]!.dueOn!.startsWith(today.slice(0, 7))) ?? months[0];
  if (!month) return null;
  const categories = totalsBy(month.items, (row) => row.category || "Other");
  // The smallest ones share a line, so the lines always add up to the bar.
  const lines = categories.length > CATEGORIES_SHOWN + 1
    ? [...categories.slice(0, CATEGORIES_SHOWN), ["Everything else", categories.slice(CATEGORIES_SHOWN).reduce((sum, [, minor]) => sum + minor, 0)] as [string, number]]
    : categories;
  const payers = totalsBy(month.items, (row) => row.paidByUserId);
  const most = Math.max(1, payers[0]?.[1] ?? 1);
  return <aside className="wide-side" aria-label={`${month.label} in figures`}>
    <section className="wide-card">
      <h2>Where {month.label} went</h2>
      <SplitBar parts={lines.map(([name, minor], index) => ({ key: name, minor, tone: TONES[index]! }))} />
      <ul className="wide-legend">{lines.map(([name, minor], index) => <li key={name}><i className={`is-tone-${TONES[index]}`} aria-hidden="true" /><span>{name}</span>
        <em>{Math.round(minor / Math.max(1, month.totalMinor) * 100)}%</em><strong>{formatMoney(minor, currency)}</strong></li>)}</ul>
    </section>
    <section className="wide-card">
      <h2>Who paid up front</h2>
      <ul className="wide-paid">{payers.map(([id, minor]) => {
        const name = personName(id, "Former member");
        return <li key={id}><Face userId={id} name={name} /><span><b>{id === viewerId ? "You" : firstName(name)}<strong>{formatMoney(minor, currency)}</strong></b>
          <i aria-hidden="true"><em style={{ width: `${minor / most * 100}%` }} /></i></span></li>;
      })}</ul>
    </section>
  </aside>;
}

/**
 * One bill: the face of whoever paid, the bill and its total, then who paid
 * and when, with where you stand under the total. It re-renders when its row
 * does, not when the filter around it changes.
 */
const BillRow = memo(function BillRow({ row, viewerId, currency, today, go }: {
  row: LiveExpenseRow; viewerId: string; currency: CurrencyCode; today: string; go: AppState["go"];
}) {
  const stand = billStand(row, viewerId, today, currency);
  const payer = row.paidByUserId === viewerId ? "You" : firstName(row.paidBy);
  return <Row className="c-bill" left={<Face userId={row.paidByUserId} name={row.paidBy} />} onOpen={() => go("expense", { expense: row.id })}
    title={<span className="c-bill-line"><span className="c-bill-name">{row.name}</span>{" "}<span className={cx("r-amount", row.voidedAt && "is-muted")}>{row.amount}</span></span>}
    meta={<span className="c-bill-line">
      <span>{payer} paid{row.dueOn ? ` · ${row.due}` : ""}</span>
      {row.voidedAt ? <State text="Voided" /> : stand.kind === "settled"
        ? <span className="c-bill-settled"><Check size={13} strokeWidth={2.4} aria-hidden="true" />Settled</span>
        : <State text={stand.text} tone={stand.tone} />}
    </span>} />;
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
      <PageAction label="Add a bill" onAdd={() => go("add-expense")} />
      <HubBar />
      <div className="a-empty">
        <h2>No bills yet.</h2>
        <p>Add something you’ve paid for and share it with your commune.</p>
      </div>
      <FirstBillCard story={seenStory()} onAdd={() => go("add-expense")} />
    </>
  );
}
