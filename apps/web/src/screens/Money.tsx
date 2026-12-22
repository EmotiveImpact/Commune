import { memo, useState } from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { formatMoney } from "@commune/core";
import { useApp, type AppState, type CurrencyCode, type LiveExpenseRow } from "../state";
import type { Hub } from "../data/household";
import { LIMITS } from "../data/limits";
import { todayIso } from "../data/operations";
import { billMonths, billStand, byBillDate } from "../data/standing";
import { firstName } from "../data/words";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { Beside, moveThroughList, useRoomBeside } from "../ui/Beside";
import { cx } from "../ui/cx";
import { Face, Row, RowButton, RowList, State } from "../ui/rows";
import { Bill } from "../windows/Bill";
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
  const { go, window, selectedExpense, expenses, voidedExpenses, session, hub, expenseHistory, loadEarlierExpenses, setMoreOpen } = useApp();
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
  const under = (chip: typeof filter) => {
    const from = chip === "Voided" ? voidedExpenses : expenses;
    return [...from.filter((row) => row.open), ...from.filter((row) => !row.open && shown(row))]
      .filter((row) => {
        if (chip === "Open") return row.open === true;
        if (chip === "Settled") return row.status === "settled";
        return true;
      })
      .filter(
        (row) =>
          !needle ||
          [row.name, row.category, row.paidBy, row.statusLabel].some((value) =>
            value.toLocaleLowerCase().includes(needle),
          ),
      )
      .sort(byBillDate);
  };
  const rows = under(filter);

  const chips = [["All", "All"], ["Open", "To settle"], ["Settled", "Settled"],
    ...(voidedExpenses.length || expenseHistory.olderVoidedCount ? [["Voided", "Voided"]] : [])] as Array<[typeof filter, string]>;
  const bills = `${rows.length} ${rows.length === 1 ? "bill" : "bills"}`;
  const total = `${formatMoney(rows.reduce((sum, row) => sum + row.amountMinor, 0), hub.currency)} in all.`;
  const viewerId = session?.userId ?? "";

  // With room, a bill shows beside the list: the one in the address, or the
  // most pressing one until another is chosen. It stays put when its state changes.
  const room = useRoomBeside();
  const [kept, setKept] = useState("");
  const asked = window === "expense" ? selectedExpense?.id ?? "none" : "";
  const besideId = asked || kept || mostPressing(rows, viewerId, today)?.id || "";
  const beside = [...expenses, ...voidedExpenses].find((row) => row.id === besideId) ?? null;
  if (room && beside && besideId !== kept) setKept(besideId);
  // Changing which bills are listed shows one of those, unless the open one is still among them.
  function show(chip: typeof filter) {
    setFilter(chip);
    const listed = under(chip);
    const next = listed.some((row) => row.id === besideId) ? undefined : mostPressing(listed, viewerId, today);
    if (!room || !next) return;
    if (asked) go("expense", { expense: next.id });
    else setKept(next.id);
  }

  const list = (
    <div className="c-expenses" onKeyDown={room ? moveThroughList : undefined}>
      <CommuneBar name={hub.name} type={hub.type} photo={hub.photo} people={hub.members.length} onChange={setMoreOpen} />
      <div className="c-expenses-tools">
        <div className="c-pills" role="group" aria-label="Show">
          {chips.map(([id, label]) => <button key={id} className={cx("c-pill", filter === id && "is-on")} type="button"
            aria-pressed={filter === id} onClick={() => show(id)}>{label}</button>)}
        </div>
        <label className="c-record-filter"><Search size={16} aria-hidden="true" /><input type="search"
          aria-label="Filter bills in this commune" placeholder="Filter bills…" maxLength={LIMITS.search}
          value={searchQuery} onChange={event => setSearchQuery(event.target.value)} /></label>
        <RowButton variant="primary" size="md" onClick={() => go("add-expense")}>
          <Plus size={16} aria-hidden="true" /> Add{" "}<span className="c-visually-hidden">a bill</span>
        </RowButton>
      </div>
      <p className="c-expenses-sum" data-answer="fade">{showVoided ? `${bills} voided, kept for history and not counted in any balance.`
        : filter === "Open" ? `${bills} still to settle, ${total}`
        : filter === "Settled" ? `${bills} settled, ${total}` : `${bills}, ${total}`}</p>
      {rows.length ? <div className="c-expense-months">{billMonths(rows, today).map((month) => <section className="c-expense-month" key={month.key} aria-labelledby={`month-${month.key}`}>
        <h2 id={`month-${month.key}`}><span>{month.label}</span>{" "}<span>{formatMoney(month.totalMinor, hub.currency)}</span></h2>
        <RowList labelledBy={`month-${month.key}`}>{month.items.map((row) =>
          <BillRow key={row.id} row={row} chosen={room && row.id === besideId} viewerId={viewerId} currency={hub.currency} today={today} go={go} />)}</RowList>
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
  if (!room) return list;
  return <div className="c-with-beside">{list}{besideId ? <Beside label="Bill" chosen={besideId}><Bill bill={beside} /></Beside> : null}</div>;
}

/** The bill to show first: one you're late with, then one you owe, then the first in the list. */
function mostPressing(rows: LiveExpenseRow[], viewerId: string, today: string): LiveExpenseRow | undefined {
  const stands = rows.map((row) => ({ row, stand: billStand(row, viewerId, today, "GBP") }));
  return (stands.find(({ stand }) => stand.tone === "late") ?? stands.find(({ stand }) => stand.kind === "owe") ?? stands[0])?.row;
}

/**
 * One bill: the face of whoever paid, the bill and its total, then who paid
 * and when, with where you stand under the total. It re-renders when its row
 * does, not when the filter around it changes.
 */
const BillRow = memo(function BillRow({ row, chosen, viewerId, currency, today, go }: {
  row: LiveExpenseRow; chosen: boolean; viewerId: string; currency: CurrencyCode; today: string; go: AppState["go"];
}) {
  const stand = billStand(row, viewerId, today, currency);
  const payer = row.paidByUserId === viewerId ? "You" : firstName(row.paidBy);
  return <Row className="c-bill" chosen={chosen} left={<Face userId={row.paidByUserId} name={row.paidBy} />} onOpen={() => go("expense", { expense: row.id })}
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
      <HubBar />
      <div className="a-empty">
        <h2>No bills yet.</h2>
        <p>Add something you’ve paid for and share it with your commune.</p>
      </div>
      <FirstBillCard story={seenStory()} onAdd={() => go("add-expense")} />
    </>
  );
}
