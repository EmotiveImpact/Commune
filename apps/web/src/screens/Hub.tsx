import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CalendarDays, Check, ChevronDown, ChevronRight, Files, Megaphone, Plus, ReceiptText, Repeat2, ShoppingBag, UsersRound, type LucideIcon } from "lucide-react";
import { useApp } from "../state";
import { FEATURES } from "../features";
import { Avatar } from "../ui/widgets";
import { Icon } from "../ui/Icon";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { ConfirmRow, NeedsYouList, PayRow, WaitingRow, useMoneyActions } from "../ui/MoneyRows";
import { TaskRow } from "../ui/TaskRow";
import { FaceStack, Face, Row, RowButton, RowList, SectionHead } from "../ui/rows";
import { useMedia } from "../ui/useMedia";
import { useStanding, type StandingNow } from "../ui/useStanding";
import { billMonths, byBillDate, hasReport, midSentence, needsYou, people, statusFor, week, type ShareNeed, type WeekItem } from "../data/standing";
import { count, dayHeading, firstName, monthShort, weekdayShort } from "../data/words";
import { isNotePinned, noteCategory, shownFacts } from "../data/notePresentation";
import { NoteFacts } from "../ui/NoteFacts";
import { addDays, dateFromIso, isoFromDate, todayIso } from "../data/operations";
import { formatTimestampDay } from "../data/reminders";
import type { Hub, NoteCard } from "../data/household";
import { money, type Snapshot } from "../live/model";
import { cx } from "../ui/cx";
import { WhatsAppMark } from "../ui/WhatsAppMark";
import { useWide } from "../ui/useWide";
import { NoteIcon } from "./Notes";
import "./Hub.css";

// The Hub is the phone app's Hub (apps/native/app/(tabs)/hub.tsx): the
// commune's photo, four tabs, and in each the same cards in the same order.
// On a computer the photo is taller and carries the money card, and the week,
// the people and the shared details sit in three columns below it.
const POSTCARD = "(min-width: 1080px)";

const NOTICE_DAYS = 14;

/** What a card says when there is nothing in it. */
function Empty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return <li className="c-hub-empty"><span className="c-hub-done" aria-hidden="true"><Check size={18} strokeWidth={2.2} /></span><strong>{title}</strong>{body ? <span>{body}</span> : null}{children}</li>;
}

/** Trips say the area first, then where you are staying; anywhere else has its address. */
function placeOf(hub: Pick<Hub, "type" | "address" | "destination" | "stayName" | "stayAddress">): { line: string; stay: string } {
  const stay = [hub.stayName, hub.stayAddress].filter(Boolean).join(", ");
  if (hub.type !== "Trip") return { line: hub.address ?? "", stay: "" };
  return hub.destination ? { line: hub.destination, stay } : { line: stay, stay: "" };
}

/** Notices from an admin. Important ones ask each member to confirm they have seen them. */
function Announcements() {
  const { announcements, hub, you, acknowledgeAnnouncement, archiveAnnouncement, personName } = useApp();
  const [pending, setPending] = useState<string | null>(null);
  const [confirmDown, setConfirmDown] = useState<string | null>(null);
  const [error, setError] = useState("");
  // A notice is news for a fortnight; one still waiting for you to say you have seen it stays until you do.
  const since = addDays(todayIso(), -NOTICE_DAYS);
  const shown = announcements.filter((item) => isoFromDate(new Date(item.createdAt)) >= since
    || (item.needsAcknowledgement && item.authorId !== you.id && !item.acknowledgements.some((entry) => entry.userId === you.id)));
  if (!shown.length) return null;
  const nameOf = (userId: string) => personName(userId, "A former member");
  async function run(id: string, action: () => Promise<unknown>) {
    setPending(id); setError("");
    try { await action(); setConfirmDown(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update the announcement. Please try again."); }
    finally { setPending(null); }
  }
  return <section className="c-hub-notices" aria-label="Announcements">
    {shown.map((item) => {
      // Everyone currently in the commune apart from the person who posted it.
      const audience = hub.members.filter(member => member.userId && member.userId !== item.authorId);
      const seen = new Set(item.acknowledgements.map(entry => entry.userId));
      const waiting = audience.filter(member => !seen.has(member.userId!));
      const mine = item.authorId === you.id;
      const canTakeDown = mine || hub.role === "admin";
      return <article className="c-hub-announcement" key={item.id}>
        <span className="c-hub-icon" aria-hidden="true"><Megaphone size={17} strokeWidth={1.7} /></span>
        <div className="c-hub-announcement-copy">
        <h2>{item.title}</h2>
        {item.body && <p>{item.body}</p>}
        <small>{mine ? "You" : firstName(nameOf(item.authorId))} · {formatTimestampDay(item.createdAt)}</small>
        {item.needsAcknowledgement && <div className="c-hub-announcement-seen">
          <span>Seen by {audience.length - waiting.length} of {audience.length}{waiting.length && (mine || hub.role === "admin")
            ? `. Waiting for ${waiting.map(member => firstName(member.name)).join(", ")}` : ""}</span>
          {!mine && (seen.has(you.id)
            ? <span className="c-hub-announcement-done">You have seen this</span>
            : <RowButton disabled={pending !== null} onClick={() => void run(item.id, () => acknowledgeAnnouncement(item.id))}>I’ve seen this</RowButton>)}
        </div>}
        {canTakeDown && (confirmDown === item.id
          ? <div className="c-hub-announcement-actions"><span>Take it down? It stays in the activity history.</span>
            <button className="r-link is-quiet" type="button" disabled={pending !== null} onClick={() => void run(item.id, () => archiveAnnouncement(item.id))}>Take down{" "}<span className="c-visually-hidden">{item.title}</span></button>
            <button className="r-link is-quiet" type="button" onClick={() => setConfirmDown(null)}>Keep it</button></div>
          : <div className="c-hub-announcement-actions"><button className="r-link is-quiet" type="button" onClick={() => setConfirmDown(item.id)}>Take down{" "}<span className="c-visually-hidden">{item.title}</span></button></div>)}
        </div>
      </article>;
    })}
    {error && <p role="alert" className="r-error">{error}</p>}
  </section>;
}

/**
 * Money here: what you owe on the left, what is owed to you on the right, a
 * bar weighing one against the other, then up to three payments that need
 * you, most urgent first. The first has the card's one filled button. On a
 * computer it is a card on the photo, with its heading inside.
 */
function MoneyHere({ now, onPhoto = false, onOpen }: { now: StandingNow; onPhoto?: boolean; onOpen: () => void }) {
  const { hub } = useApp();
  const act = useMoneyActions();
  const owe = now.owe[hub.currency] ?? 0;
  const owed = now.owed[hub.currency] ?? 0;
  const all = needsYou(now.needs.filter((need): need is ShareNeed => need.kind === "share"), now.waiting).items;
  return <section className={cx("r-section", onPhoto && "c-hub-postcard")} aria-labelledby="hub-money">
    <SectionHead id="hub-money" title="Money here" link={all.length > SHOWN_HERE ? `See all ${all.length}` : "Open Money"} onLink={onOpen} />
    <div className="r-panel">
      <dl className="c-hub-sides">
        <div><dt>You owe</dt><dd>{money(owe, hub.currency)}</dd></div>
        <div className="is-owed"><dt>Owed to you</dt><dd>{money(owed, hub.currency)}</dd></div>
      </dl>
      <span className="c-hub-bar" aria-hidden="true">{owe ? <i style={{ flexGrow: owe }} /> : null}{owed ? <i className="is-owed" style={{ flexGrow: owed }} /> : null}</span>
      <ul className="c-hub-todos">
        {all.slice(0, SHOWN_HERE).map((item, index) => item.kind === "confirm" ? <ConfirmRow key={item.key} entry={item.entry} act={act} filled={index === 0} />
          : item.need.kind === "share" ? <PayRow key={item.key} need={item.need} act={act} filled={index === 0} /> : null)}
        {!all.length ? <li className="c-hub-nothing"><span className="c-hub-done" aria-hidden="true"><Check size={18} strokeWidth={2.2} /></span>Nothing needs you here</li> : null}
      </ul>
    </div>
    {act.error ? <p className="r-error" role="alert">{act.error}</p> : null}
    {act.dialogs}
  </section>;
}
const SHOWN_HERE = 3;

/** One day of the week strip, with a dot for each thing on it. */
function WeekDay({ top, big, bottom, dots, on, today, late, label, onPick }: {
  top: string; big: string; bottom: string; dots: number; on: boolean; today?: boolean; late?: boolean; label: string; onPick: () => void;
}) {
  return <button className={cx("c-hub-weekday", on && "is-on", today && "is-today", late && "is-late")} type="button" aria-pressed={on} aria-label={label} onClick={onPick}>
    <span className="r-day" aria-hidden="true"><small>{top}</small><strong>{big}</strong><em>{bottom}</em></span>
    <span className="c-hub-dots" aria-hidden="true">{Array.from({ length: Math.min(3, dots) }, (_, index) => <i key={index} />)}</span>
  </button>;
}

/** A chore, an event or a bill on the chosen day. A chore carries its tick. */
function WeekChip({ item, late }: { item: WeekItem; late: boolean }) {
  const { go, hub } = useApp();
  if (item.kind === "task" && item.operation) {
    const who = item.assigneeId ? item.who : "Nobody yet";
    return <TaskRow communeId={hub.id} operationId={item.operation.id} meta={late ? `${who} · late` : who} late={late} tinted />;
  }
  const bill = item.kind === "bill";
  const meta = bill
    ? `Bill due · ${money(item.amountMinor ?? 0, item.currency)}${item.yourShareMinor ? ` · your share ${money(item.yourShareMinor, item.currency)}` : item.mine ? " · you paid it" : ""}`
    : [item.operation?.time ? item.operation.time.slice(0, 5) : "All day", item.assigneeId ? item.who : ""].filter(Boolean).join(" · ");
  const ItemIcon = bill ? ReceiptText : CalendarDays;
  return <Row className={cx(bill && "is-bill")} left={<span className="c-hub-icon" aria-hidden="true"><ItemIcon size={16} strokeWidth={1.7} /></span>} title={item.title} meta={<span>{meta}</span>}
    onOpen={() => bill ? go("expense", { expense: item.expenseId }) : go("operation", { operation: item.operation?.id })} />;
}

/**
 * Seven day cards, and what is on the chosen one. Something missed takes the
 * first place as a Late card and the seventh day waits until it is cleared,
 * so the strip is always seven wide.
 */
function WeekStrip({ snapshot, now, onAll }: { snapshot: Snapshot; now: StandingNow; onAll: () => void }) {
  const { go } = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  const { today } = now;
  const { late, days } = week(snapshot, now.viewer, today);
  const lateDue = late.length > 0;
  const shown = lateDue ? days.slice(0, 6) : days;
  // Clearing the last late chore, or midnight, can take the chosen card away.
  const chosen = picked && (picked === "late" ? lateDue : shown.some((day) => day.date === picked)) ? picked : lateDue ? "late" : today;
  const items = chosen === "late" ? late : shown.find((day) => day.date === chosen)?.items ?? [];
  const empty = !lateDue && days.every((day) => !day.items.length);
  return <section className="r-section" aria-labelledby="hub-week">
    <SectionHead id="hub-week" title="This week" link="All chores" onLink={onAll} />
    {empty ? <ul className="r-panel"><Empty title="Nothing planned for this week" body="Tasks, events and bills due will show here.">
      <button className="r-link" type="button" onClick={() => go("operation-new")}>Add a task or event</button></Empty></ul> : <>
      <div className="c-hub-strip" role="group" aria-label="Days">
        {lateDue ? <WeekDay late on={chosen === "late"} top="Late" big={String(late.length)} bottom="to do" dots={late.length} label={`Late, ${late.length} to do`} onPick={() => setPicked("late")} /> : null}
        {shown.map((day) => <WeekDay key={day.date} today={day.date === today} on={chosen === day.date} top={weekdayShort(day.date)} big={String(dateFromIso(day.date).getDate())}
          bottom={day.date === today ? "Today" : monthShort(day.date)} dots={day.items.length}
          label={`${dayHeading(day.date, today)}, ${day.items.length ? count(day.items.length, "thing") : "nothing"} on`} onPick={() => setPicked(day.date)} />)}
      </div>
      {items.length ? <ul className="c-hub-chips">{items.map((item) => <WeekChip key={item.key} item={item} late={chosen === "late"} />)}</ul>
        : <p className="r-kicker">Nothing {chosen === today ? "today" : chosen === addDays(today, 1) ? "tomorrow" : "on this day"}.</p>}
    </>}
  </section>;
}

/** Everyone in the commune: where you stand with them, and what they have on next. */
function People({ snapshot, now }: { snapshot: Snapshot; now: StandingNow }) {
  const { hub, go } = useApp();
  const lines = people(snapshot, now.viewer, now.today);
  return <section className="r-section" aria-labelledby="hub-people">
    <SectionHead id="hub-people" title="People" link="Members" onLink={() => go("members")} />
    <RowList labelledBy="hub-people">
      {lines.map((line) => <Row key={line.userId} left={<Face userId={line.userId} name={line.name} communeId={hub.id} />} title={line.isYou ? "You" : line.name}
        meta={<span>{line.job}</span>} onOpen={() => line.isYou ? go("you") : go("members", { record: { kind: "member", id: line.userId } })}
        right={<span className={cx("r-stand", line.coming ? "is-coming" : "is-owe")}>{line.balance}</span>} />)}
      {lines.length < 2 && hub.role === "admin" ? <li className="c-hub-empty"><span>Bring your people in to share costs, jobs and the useful details.</span>
        <button className="r-link" type="button" onClick={() => go("member-invite")}>Invite someone</button></li> : null}
    </RowList>
  </section>;
}

/** Pinned notes lead, then the details people look up most. */
function essentials(notes: Record<string, NoteCard>): Array<[string, NoteCard]> {
  const rank = (note: NoteCard) => (isNotePinned(note) ? -100 : 0) + (PRIORITY.indexOf(noteCategory(note)) + 1 || PRIORITY.length + 1);
  return Object.entries(notes).sort((a, b) => rank(a[1]) - rank(b[1]));
}

/** The first few shared details, beside the week on a computer. */
function EssentialsHere({ onAll }: { onAll: () => void }) {
  const { go, notes } = useApp();
  const shown = essentials(notes).slice(0, SHOWN_HERE);
  return <section className="r-section" aria-labelledby="hub-essentials">
    <SectionHead id="hub-essentials" title="Essentials" link="All notes" onLink={onAll} />
    <ul className="c-hub-essentials">{shown.length ? shown.map(([id, note]) => <Essential key={id} id={id} note={note} />)
      : <li className="r-panel c-hub-empty"><span>Wi-Fi, contacts and bin days go here.</span>
        <button className="r-link" type="button" onClick={() => go("note-new")}>Add a note</button></li>}</ul>
  </section>;
}

/** A shared detail as a card. Passwords and codes stay dots until asked for. */
function Essential({ id, note }: { id: string; note: NoteCard }) {
  const { go } = useApp();
  const wide = useWide();
  return <li className="c-hub-essential">
    {wide ? <i className="wide-note-icon" data-kind={noteCategory(note)}><NoteIcon type={noteCategory(note)} /></i> : null}
    <h3><button type="button" onClick={() => go("note", { note: id })}>{note.title}</button></h3>
    {shownFacts(note).length ? <NoteFacts note={note} limit={3} /> : <p>{(note.lede || note.body).slice(0, 120)}</p>}
  </li>;
}

const PRIORITY = ["Emergency", "Wi-Fi", "Keys / door", "Bins", "Contacts", "House rules", "Other"];

type HubTab = "overview" | "money" | "chores" | "notes";
const HUB_TABS: Array<{ id: HubTab; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "money", label: "Money" }, { id: "chores", label: "Chores" }, { id: "notes", label: "Notes" },
];

/** The Hub's four tabs under the photo, as in the phone app. */
function HubTabs({ tab, onPick }: { tab: HubTab; onPick: (tab: HubTab) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  function key(event: KeyboardEvent, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + HUB_TABS.length) % HUB_TABS.length;
    onPick(HUB_TABS[next].id);
    refs.current[next]?.focus();
  }
  return <div className="c-hub-tabs" role="tablist" aria-label="Hub">
    {HUB_TABS.map((item, index) => <button key={item.id} ref={(element) => { refs.current[index] = element; }} id={`hub-tab-${item.id}`}
      className={cx("c-hub-tab", tab === item.id && "is-on")} type="button" role="tab" aria-selected={tab === item.id}
      aria-controls="hub-tab-panel" tabIndex={tab === item.id ? 0 : -1} onKeyDown={(event) => key(event, index)} onClick={() => onPick(item.id)}>
      {item.label}
    </button>)}
  </div>;
}

/** One outlined "Add …" button, the same at the foot of every tab. */
function AddButton({ label, onAdd }: { label: string; onAdd: () => void }) {
  return <RowButton size="md" block onClick={onAdd}><Plus size={16} aria-hidden="true" />{label}</RowButton>;
}

/** What you owe and are owed here, bill by bill, then the money pages. */
function MoneyTab({ now }: { now: StandingNow }) {
  const { hub, go, recurringBills, splitTemplates, funds, expenses } = useApp();
  const wide = useWide();
  const act = useMoneyActions();
  const owe = now.needs.filter((need): need is ShareNeed => need.kind === "share");
  const templates = splitTemplates.filter((item) => !item.archivedAt).length;
  const pots = funds.filter((fund) => !fund.archivedAt).length;
  const more = ([
    { on: true, icon: Repeat2, label: "Recurring", go: "recurring", sub: recurringBills.length ? recurringBills.slice(0, 3).map((bill) => bill.title).join(", ") : "Nothing repeats here" },
    { on: FEATURES.templates, icon: Files, label: "Templates", go: "templates", sub: templates ? `${templates} saved ${templates === 1 ? "split" : "splits"}` : "None saved yet" },
    { on: FEATURES.funds, icon: ShoppingBag, label: "Funds", go: "funds", sub: pots ? `${pots} shared ${pots === 1 ? "pot" : "pots"}` : "No shared pots yet" },
  ] satisfies Array<{ on: boolean; icon: LucideIcon; label: string; sub: string; go: "recurring" | "templates" | "funds" }>).filter((row) => row.on);
  const month = wide ? billMonths([...expenses].sort(byBillDate), now.today).find((item) => item.items[0]?.dueOn?.startsWith(now.today.slice(0, 7))) : undefined;
  return <div className={cx("c-hub-one", wide && "wide-two")}>
    <section className="r-section" aria-labelledby="hub-owe">
      <div className="r-head"><h2 id="hub-owe">You owe here</h2>{owe.length ? <span className="c-hub-total">{owe.length} · {money(now.owe[hub.currency] ?? 0, hub.currency)}</span> : null}
        {wide && owe.length ? <button className="r-link" type="button" onClick={() => go("settle")}>Settle up</button> : null}</div>
      {owe.length ? <NeedsYouList here items={owe.map((need) => ({ kind: "need", key: need.key, need }))} undated={[]} act={act} labelledBy="hub-owe" />
        : <ul className="r-panel"><Empty title="Nothing to pay here" body={`Every bill you share in ${hub.name} is recorded.`} /></ul>}
    </section>
    <section className="r-section" aria-labelledby="hub-owed">
      <div className="r-head"><h2 id="hub-owed">Owed to you here</h2>{now.waiting.length ? <span className="c-hub-total">{money(now.owed[hub.currency] ?? 0, hub.currency)}</span> : null}</div>
      <RowList labelledBy="hub-owed">
        {now.waiting.length ? now.waiting.map((entry) => hasReport(entry) ? <ConfirmRow key={entry.key} entry={entry} act={act} /> : <WaitingRow key={entry.key} entry={entry} act={act} />)
          : <Empty title="Nobody owes you here" />}
      </RowList>
    </section>
    {/* On a computer adding a bill is in the top bar, so this place leads on to every bill. */}
    {wide ? <RowList label="All expenses"><Row left={<span className="c-hub-icon" aria-hidden="true"><ReceiptText size={17} strokeWidth={1.7} /></span>} title="All expenses"
      meta={<span>{month ? `${money(month.totalMinor, hub.currency)} in ${month.label}` : expenses.length ? "Every bill, month by month" : "No bills yet"}</span>}
      onOpen={() => go("expenses")} right={<ChevronRight size={17} aria-hidden="true" />} /></RowList> : <div className="c-hub-foot">
      <AddButton label="Add a bill" onAdd={() => go("add-expense")} />
      <p><button className="r-link" type="button" onClick={() => go("expenses")}>All expenses</button><i aria-hidden="true">·</i><button className="r-link" type="button" onClick={() => go("settle")}>Settlement</button></p>
    </div>}
    <RowList label="More money">
      {more.map((row) => <Row key={row.label} left={<span className="c-hub-icon" aria-hidden="true"><row.icon size={17} strokeWidth={1.7} /></span>} title={row.label}
        meta={<span>{row.sub}</span>} onOpen={() => go(row.go)} right={<ChevronRight size={17} aria-hidden="true" />} />)}
    </RowList>
    {act.error ? <p className="r-error" role="alert">{act.error}</p> : null}
    {act.dialogs}
  </div>;
}

/** This week's chores as one list, by day, then the rota. */
function ChoresTab({ snapshot, now }: { snapshot: Snapshot; now: StandingNow }) {
  const { go, hub } = useApp();
  const { today, viewer } = now;
  const value = week(snapshot, viewer, today);
  const tasks = (items: WeekItem[]) => items.filter((item) => item.kind === "task" && item.operation);
  const groups = [{ key: "late", label: "Late", late: true, items: tasks(value.late) },
    ...value.days.map((day) => ({ key: day.date, label: day.date === today ? "Today" : `${weekdayShort(day.date)} ${dateFromIso(day.date).getDate()} ${monthShort(day.date)}`, late: false, items: tasks(day.items) }))].filter((group) => group.items.length);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const rotas = (snapshot.operations ?? []).filter((item) => item.kind === "task" && item.status === "open" && (item.rotationIds?.length ?? 0) > 1);
  const nameOf = (id: string) => id === viewer ? "you" : firstName(hub.members.find((member) => member.userId === id)?.name ?? "someone");
  return <div className="c-hub-one">
    <section className="r-section" aria-labelledby="hub-chores">
      <SectionHead id="hub-chores" title="This week" count={total} link="All tasks" onLink={() => go("operations")} />
      <RowList labelledBy="hub-chores">
        {total ? groups.map((group) => <li key={group.key} className="c-hub-group">
          <h3 className={cx(group.late && "is-late")}>{group.label} <span>{group.items.length}</span></h3>
          <ul>{group.items.map((item) => {
            const who = item.assigneeId ? item.who : "Nobody yet";
            return <TaskRow key={item.key} communeId={hub.id} operationId={item.operation!.id} late={group.late}
              meta={group.late ? `${who} · ${midSentence(statusFor(item.date, today, "task").text)}` : who} />;
          })}</ul>
        </li>) : <Empty title="No chores left this week" />}
      </RowList>
    </section>
    {rotas.length ? <section className="r-section" aria-labelledby="hub-rota">
      <SectionHead id="hub-rota" title="Rota" />
      <RowList labelledBy="hub-rota">{rotas.map((item) => {
        const ids = item.rotationIds ?? [];
        const at = Math.max(0, ids.indexOf(item.assigneeId ?? ""));
        return <Row key={item.id} title={item.title} onOpen={() => go("operation", { operation: item.id })}
          meta={<span>{item.repeat === "monthly" ? "Monthly" : item.repeat === "weekly" ? "Weekly" : "Once"} · next: {nameOf(ids[at])}, then {nameOf(ids[(at + 1) % ids.length])}</span>}
          right={<FaceStack people={ids.map((userId) => ({ userId, name: nameOf(userId) }))} size={22} communeId={hub.id} />} />;
      })}</RowList>
    </section> : null}
    <AddButton label="Add a chore" onAdd={() => go("operation-new")} />
  </div>;
}

/** Chores on a computer, laid out as Money is: this week beside the rota, over adding one and what comes later. */
function ChoresTwoByTwo({ snapshot, now }: { snapshot: Snapshot; now: StandingNow }) {
  const { go, hub } = useApp();
  const { today, viewer } = now;
  const { late, days } = week(snapshot, viewer, today);
  const tasks = (items: WeekItem[], isLate: boolean) => items.filter((item) => item.kind === "task" && item.operation).map((item) => ({ item, late: isLate }));
  const shortDay = (iso: string) => `${dateFromIso(iso).getDate()} ${monthShort(iso)}`;
  const due = [...tasks(late, true), ...days.flatMap((day) => tasks(day.items, false))];
  const open = (snapshot.operations ?? []).filter((item) => item.kind === "task" && item.status === "open");
  const rotas = open.filter((item) => (item.rotationIds?.length ?? 0) > 1);
  const later = open.filter((item) => item.date > days.at(-1)!.date).sort((a, b) => a.date.localeCompare(b.date));
  const nameOf = (id: string) => id === viewer ? "you" : firstName(hub.members.find((member) => member.userId === id)?.name ?? "someone");
  return <div className="c-hub-one wide-two">
    <section className="r-section" aria-labelledby="hub-chores">
      <SectionHead id="hub-chores" title="This week" count={due.length} />
      <RowList labelledBy="hub-chores">
        {due.length ? due.map(({ item, late: isLate }) => <TaskRow key={item.key} communeId={hub.id} operationId={item.operation!.id} late={isLate}
          meta={`${item.assigneeId ? item.who : "Nobody yet"} · ${isLate ? midSentence(statusFor(item.date, today, "task").text) : item.date === today ? "Today" : `${weekdayShort(item.date)} ${shortDay(item.date)}`}`} />)
          : <Empty title="No chores left this week" />}
      </RowList>
    </section>
    <section className="r-section" aria-labelledby="hub-rota">
      <SectionHead id="hub-rota" title="Rota" />
      <RowList labelledBy="hub-rota">
        {rotas.length ? rotas.map((item) => {
          const ids = item.rotationIds ?? [];
          const at = Math.max(0, ids.indexOf(item.assigneeId ?? ""));
          return <Row key={item.id} left={<Face userId={ids[at]} name={nameOf(ids[at]!)} communeId={hub.id} />} title={item.title} onOpen={() => go("operation", { operation: item.id })}
            meta={<span>{item.repeat === "monthly" ? "Monthly" : item.repeat === "weekly" ? "Weekly" : "Once"} · {nameOf(ids[at]!)}, then {nameOf(ids[(at + 1) % ids.length]!)}</span>} />;
        }) : <li className="c-hub-empty"><strong>No rota yet</strong><span>Add a chore and choose who takes turns.</span></li>}
      </RowList>
    </section>
    <div className="wide-foot">
      <RowButton size="md" onClick={() => go("operation-new")}><Plus size={16} aria-hidden="true" />Add a chore</RowButton>
    </div>
    <RowList label="All chores"><Row left={<span className="c-hub-icon" aria-hidden="true"><CalendarDays size={17} strokeWidth={1.7} /></span>} title="All chores"
      meta={<span>{later.length ? `Later: ${later.slice(0, 2).map((item) => `${item.title}, ${shortDay(item.date)}`).join(" · ")}` : "Nothing after this week"}</span>}
      onOpen={() => go("operations")} right={<ChevronRight size={17} aria-hidden="true" />} /></RowList>
  </div>;
}

const ESSENTIALS_SHOWN = 8;

/** The details people look up, with the facts in place. */
function NotesTab() {
  const { go, notes, hub } = useApp();
  const all = essentials(notes);
  const shown = all.slice(0, ESSENTIALS_SHOWN);
  return <section className="r-section c-hub-notes" aria-labelledby="hub-notes">
    <SectionHead id="hub-notes" title="Shared essentials" count={shown.length} />
    {shown.length ? <ul className="c-hub-essentials">{shown.map(([id, note]) => <Essential key={id} id={id} note={note} />)}</ul>
      : <ul className="r-panel"><li className="c-hub-empty"><span>Nothing written down in {hub.name} yet. Wi-Fi, contacts and bin days go here.</span></li></ul>}
    <p className="r-note">Only people in {hub.name} can see these. Passwords and codes stay hidden until you press Show.</p>
    <div className="c-hub-foot">
      <AddButton label="Add a note" onAdd={() => go("note-new")} />
      {all.length ? <p><button className="r-link" type="button" onClick={() => go("notes")}>All {all.length} {all.length === 1 ? "note" : "notes"}</button></p> : null}
    </div>
  </section>;
}

/** Notes on a computer: two across, and adding one takes the next place. */
function NotesTwoByTwo() {
  const { go, notes, hub } = useApp();
  return <section className="r-section wide-notes" aria-labelledby="hub-notes">
    <SectionHead id="hub-notes" title="Shared essentials" count={Object.keys(notes).length} link="All notes" onLink={() => go("notes")} />
    <ul className="c-hub-essentials">
      {essentials(notes).slice(0, ESSENTIALS_SHOWN).map(([id, note]) => <Essential key={id} id={id} note={note} />)}
      <li className="wide-add-note"><button type="button" onClick={() => go("note-new")}><span aria-hidden="true"><Plus size={20} /></span><strong>Add a note</strong><em>Wi-Fi, keys, contacts, bin days</em></button></li>
    </ul>
    <p className="r-note">Only people in {hub.name} can see these. Passwords and codes stay hidden until you press Show.</p>
  </section>;
}

export function HubScreen() {
  const { hub, snapshots, go, setMoreOpen } = useApp();
  const now = useStanding(hub.id);
  const snapshot = snapshots[hub.id];
  // Another commune opens on its Overview.
  const [chosen, setChosen] = useState<{ hub: string; tab: HubTab }>({ hub: hub.id, tab: "overview" });
  const tab = chosen.hub === hub.id ? chosen.tab : "overview";
  const setTab = (next: HubTab) => setChosen({ hub: hub.id, tab: next });
  const canInvite = hub.role === "admin";
  const place = placeOf(hub);
  const postcard = useMedia(POSTCARD);
  const wide = useWide();
  const tabs = <HubTabs tab={tab} onPick={setTab} />;
  return <div className="c-hub">
    {/* On a computer the tabs come first, so they stay put when the photo is lower on the other tabs. */}
    {wide ? tabs : null}
    <section className={cx("c-hub-identity", postcard && "is-postcard", wide && tab !== "overview" && "is-low", hub.photo && "has-photo", hub.photo && coverToneClass(hub))} aria-label="Commune identity">
      {hub.photo && <CoverImage className="c-hub-cover" hub={hub} placement="hero" />}
      <div className="c-hub-identity-copy">
        <p className="c-hub-type">{hub.type}{place.line ? ` · ${place.line}` : ""}</p>
        <h2>{hub.name}</h2>
        {place.stay ? <p className="c-hub-location">Staying at {place.stay}</p> : null}
        <div className="c-hub-people-row">
          <button type="button" className="c-hub-people-link" onClick={() => go("members")}>
            <span className="r-faces" aria-hidden="true">{hub.members.slice(0, 5).map((member) => <Avatar key={member.userId ?? member.name} className="r-face" tone={member.cls} initials={member.ini} decorative />)}</span>
            <span>{hub.members.length} {hub.members.length === 1 ? "person" : "people"}</span>{" "}<span className="c-visually-hidden">in this commune, view members</span>
          </button>
          {/* The house's WhatsApp group, where the chatting happens. An admin links it in commune settings. */}
          {hub.chatLink ? <a className="c-hub-settings is-round c-hub-chat" href={hub.chatLink} target="_blank" rel="noopener noreferrer"
            aria-label="Open the group chat on WhatsApp (opens WhatsApp)" title="Group chat on WhatsApp"><WhatsAppMark size={16} /></a> : null}
        </div>
      </div>
      {/* On a phone, Change opens the menu with your communes, as in the phone app. */}
      <button className="c-hub-settings c-hub-change" type="button" onClick={() => setMoreOpen(true)}><ChevronDown size={15} strokeWidth={2} aria-hidden="true" />Change{" "}<span className="c-visually-hidden">commune</span></button>
      <div className="c-hub-hero-actions">
        {canInvite && <button className="c-hub-settings is-round" type="button" aria-label="Announce" onClick={() => go("announcement-new")}><Megaphone size={15} strokeWidth={1.8} aria-hidden="true" /></button>}
        {canInvite && <button className="c-hub-settings" type="button" onClick={() => go("member-invite")}><UsersRound size={15} strokeWidth={1.8} aria-hidden="true" />Invite</button>}
        <button className="c-hub-settings is-round c-hub-gear" type="button" aria-label="Commune settings" onClick={() => go("commune-settings")}><Icon name="settings" size={15} /></button>
      </div>
      {/* The Money tab says all of this in full, so the photo is left clear there. */}
      {postcard && snapshot && (wide ? tab === "overview" : tab !== "money") ? <MoneyHere now={now} onPhoto onOpen={() => setTab("money")} /> : null}
    </section>
    {wide ? null : tabs}
    <div className="c-hub-tab-panel" id="hub-tab-panel" role="tabpanel" aria-labelledby={`hub-tab-${tab}`} key={hub.id}>
      {!snapshot ? null : tab === "overview" ? postcard ? <div className="c-hub-three">
        <Announcements />
        <WeekStrip snapshot={snapshot} now={now} onAll={() => setTab("chores")} />
        <People snapshot={snapshot} now={now} />
        <EssentialsHere onAll={() => setTab("notes")} />
      </div> : <div className="c-hub-two">
        <Announcements />
        <div><MoneyHere now={now} onOpen={() => setTab("money")} /></div>
        <div><WeekStrip snapshot={snapshot} now={now} onAll={() => setTab("chores")} /><People snapshot={snapshot} now={now} /></div>
      </div> : tab === "money" ? <MoneyTab now={now} /> : tab === "chores" ? wide ? <ChoresTwoByTwo snapshot={snapshot} now={now} /> : <ChoresTab snapshot={snapshot} now={now} />
        : wide ? <NotesTwoByTwo /> : <NotesTab />}
    </div>
  </div>;
}

// An empty ledger still has people, notes and responsibilities. Keep them usable.
// The same component, so a first expense keeps the tab someone is on.
export const HubEmptyScreen = HubScreen;
