import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useApp } from "../state";
import { CalendarDate } from "../ui/CalendarDate";
import { money, type LiveHub, type Upcoming } from "../live/model";
import { cx } from "../ui/cx";
import { CoverImage, coverToneClass } from "../ui/CoverImage";
import { useMoneyActions, NeedsYouList, WaitingRow, payTarget, type MoneyActions } from "../ui/MoneyRows";
import { DayPage, Face, FaceStack, Row, RowButton, RowList, SectionHead, State } from "../ui/rows";
import { useTaskActions } from "../ui/TaskRow";
import { useStanding, type StandingNow } from "../ui/useStanding";
import { PayPrimary } from "../ui/PayLinks";
import { todayIso } from "../data/operations";
import { aheadBy, feed, hasReport, needsYou, standing, standingClause, tilePulse, type Need } from "../data/standing";
import { capital, count, feedTime, firstName, hasAny, joinAnd, longDate, moneyList, usedCurrencies, word } from "../data/words";
import { coverSource } from "../data/covers";
import { animate } from "../ui/motion";
import { Lead } from "../ui/Lead";
import { PageAction } from "../ui/PageAction";
import { useWide } from "../ui/useWide";
import "./Home.css";
import { seenStory } from "../stories/choose";
import { FirstBillCard } from "../stories/StoryParts";
import { FirstDayCard } from "../ui/FirstDayCard";
import { PausedCard } from "../ui/PausedCard";
import { HomeInviteNote } from "../ui/HomeInvite";

// Home is the phone app's Home (apps/native/app/(tabs)/index.tsx): where you
// stand on the band, the next step raised over it, one list of everything
// else that needs you, your communes, what others still owe, and what people
// did since. A computer has the same parts in the same order, laid out in two
// columns, with the first two sharing the pale green panel.

type Coming = { hub: LiveHub; item: Upcoming };

/** "£92.45 ahead" lifted out of the quieter line it sits in. */
function lifted(text: string): ReactNode[] {
  return text.split(/([£€$][\d,]+\.\d\d ahead)/).map((part, index) => index % 2 ? <strong key={index}>{part}</strong> : part);
}

/** The opening sentence: what you owe and are owed, per currency, never added together. */
function Standing({ now, places }: { now: StandingNow; places: LiveHub[] }) {
  const { needs, owe, owed, today } = now;
  const late = needs.filter((need) => need.band === "Overdue").length;
  const lateLine = late ? `${capital(count(late, "thing is", "things are"))} overdue.` : "Nothing is overdue.";
  const owing = usedCurrencies(owe);
  const shareIn = [...new Set(needs.filter((need) => need.kind === "share").map((need) => need.communeId))];
  const chores = needs.filter((need) => need.kind === "task").length;
  const loading = places.filter((place) => place.activityState !== "ready").length;
  const partial = !loading ? "" : places.some((place) => place.activityState === "error")
    ? "Some communes could not be loaded. Open one to try again." : `Still loading ${count(loading, "commune")}.`;
  const none = loading === places.length;
  const many = new Set([...owing, ...usedCurrencies(owed)]).size > 1;

  const head = owing.length > 1 ? `You owe ${moneyList(owe)}.`
    : owing.length ? `You owe ${moneyList(owe)} ${shareIn.length > 1 ? `across ${count(shareIn.length, "commune")}` : `in ${places.find((place) => place.id === shareIn[0])?.name ?? "one commune"}`}.`
      : hasAny(owed) ? `You’re owed ${moneyList(owed)}.` : "You owe nothing.";
  const sub = none ? "" : owing.length
    ? `${hasAny(owed) ? `You’re owed ${moneyList(owed)}, so ${joinAnd(aheadBy(owe, owed).map((net) => standingClause(net, many)))}. ` : ""}${lateLine}`
    : `You owe nothing. ${chores ? `${capital(count(chores, "chore is", "chores are"))} left.` : "Nothing needs you."}`;
  const line = [sub, partial].filter(Boolean).join(" ");
  return (
    <div className="c-home-standing" data-answer="fade">
      <p className="c-home-over">{longDate(today)}</p>
      {none ? <h2 className="c-visually-hidden">Where you stand</h2> : <h2 className="c-home-display">{head}</h2>}
      {line ? <p className="c-home-sub" role={none ? "status" : undefined}>{lifted(line)}</p> : null}
    </div>
  );
}

const DOTS = 7;
/** One dot a step, the current one drawn long; past seven the dots follow it. */
function StepDots({ total, at }: { total: number; at: number }) {
  const shown = Math.min(total, DOTS);
  const start = Math.max(0, Math.min(at - 3, total - shown));
  return <span className="c-home-dots" aria-hidden="true">{Array.from({ length: shown }, (_, index) => <i key={index} className={cx(start + index === at && "is-on")} />)}</span>;
}

/** How far a finger moves sideways before it means the next step, not a tap. */
const SWIPE = 56;

/** The first thing that needs you, with the only filled button on the page. The others are a swipe, or an arrow, away. */
function NextStep({ now, act }: { now: StandingNow; act: MoneyActions }) {
  const { go, places, snapshots } = useApp();
  const task = useTaskActions();
  const { needs, today } = now;
  const [at, setAt] = useState(0);
  const from = useRef<{ x: number; y: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  const total = needs.length;
  const index = Math.min(at, total - 1);
  const need: Need = needs[index];
  const place = places.find((item) => item.id === need.communeId)?.name ?? "";
  const step = (by: number) => {
    const next = index + by;
    if (next < 0 || next >= total) return;
    setAt(next);
    animate(card.current, [{ opacity: 0, transform: `translateX(${by * 40}px)` }, { opacity: 1, transform: "none" }], "medium");
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = from.current;
    from.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const [x, y] = [touch.clientX - start.x, touch.clientY - start.y];
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 1.5) step(x < 0 ? 1 : -1);
  };
  const open = () => need.kind === "share" ? go("expense", { hub: need.communeId, expense: need.expenseId }) : go("operation", { hub: need.communeId, operation: need.operationId });
  const item = need.kind === "task" ? snapshots[need.communeId]?.operations?.find((entry) => entry.id === need.operationId) : undefined;
  return (
    <article ref={card} className="c-home-next" aria-labelledby="home-next-title" data-flip="" data-answer="wash"
      onTouchStart={(event) => { from.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }} onTouchEnd={onTouchEnd}>
      <div className="c-home-next-top">
        <span>Your next step</span>
        <span className="c-home-steps">
          {total > 1 ? <button type="button" aria-label="Previous step" disabled={index === 0} onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden="true" /></button> : null}
          <span>{index + 1} of {total}</span>
          {total > 1 ? <button type="button" aria-label="Next step" disabled={index === total - 1} onClick={() => step(1)}><ChevronRight size={16} aria-hidden="true" /></button> : null}
        </span>
      </div>
      <div className="c-home-next-body">
        {need.kind === "share" ? <Face userId={need.payerId} name={need.payerName} size={44} communeId={need.communeId} /> : <DayPage iso={need.dueOn!} today={today} />}
        <div className="c-home-next-copy">
          <h3 id="home-next-title"><button type="button" onClick={open}>{need.title}</button></h3>
          <p>{place} · {need.kind === "share" ? "your share" : "your turn"}</p>
          <State {...need.status} />
        </div>
        {need.kind === "share" ? <strong className="c-home-next-amount">{money(need.amountMinor, need.currency)}</strong> : null}
      </div>
      <div className="c-home-next-foot">
        {need.kind === "share"
          ? <PayPrimary quiet busy={act.busy} target={{ ...payTarget([need]), payerId: need.payerId }}
            onPay={() => void act.pay([need])} onTell={() => act.tell([need])} onOpened={(link) => act.opened([need], link)} />
          : <RowButton variant="primary" size="lg" block busy={task.busy} disabled={!item} aria-label={`Mark ${need.title} done`}
            onClick={() => item ? void task.done(item, need.communeId) : undefined}>Mark done</RowButton>}
        {task.error ? <p className="r-error" role="alert">{task.error}</p> : null}
      </div>
      {total > 1 ? <StepDots total={total} at={index} /> : null}
    </article>
  );
}

/** Nothing needs you: say so, and offer to nudge whoever is late with you. */
function Calm({ now, act }: { now: StandingNow; act: MoneyActions }) {
  const late = now.waiting.find((entry) => entry.status.tone === "attention");
  const ready = now.waiting.flatMap((entry) => entry.debtors.filter((debtor) => debtor.canNudge).map((debtor) => ({ entry, debtor })))[0];
  return (
    <article className="c-home-next is-calm" aria-labelledby="home-calm-title" data-flip="">
      <div className="c-home-next-body">
        <span className="c-home-calm" aria-hidden="true"><Check size={22} strokeWidth={2} /></span>
        <div className="c-home-next-copy">
          <h3 id="home-calm-title">Nothing needs you</h3>
          <p>{late ? `${late.title} is ${late.status.text}. ${joinAnd(late.debtors.map((debtor) => firstName(debtor.name)))} can see it.` : "Everyone is up to date."}</p>
        </div>
      </div>
      {ready ? <div className="c-home-next-foot">
        <RowButton size="lg" block disabled={act.busy} onClick={() => act.nudge(ready.entry, ready.debtor)}>Nudge {firstName(ready.debtor.name)}</RowButton>
      </div> : null}
    </article>
  );
}

/** A commune: its photo, where you stand there, and its week in a few words. */
function CommuneTile({ hub, now, current, people = false }: { hub: LiveHub; now: StandingNow; current: boolean; people?: boolean }) {
  const { go, snapshots } = useApp();
  const snapshot = snapshots[hub.id];
  const pulse = snapshot ? tilePulse(snapshot, now.viewer, now.today) : null;
  return (
    <li className="c-home-commune">
      <span className={cx("c-home-commune-photo", coverToneClass(hub))}>
        <CoverImage hub={hub} placement="commune" />
        {current ? <span className="c-home-tag">Current</span> : null}
      </span>
      <span className="c-home-commune-copy">
        <h3 className="c-home-commune-name"><button type="button" onClick={() => go("hub", { hub: hub.id })}>{hub.name}</button></h3>
        <span className="c-home-commune-line">{snapshot ? standing(snapshot, now.needs, now.waiting, now.recorded).line : hub.status}</span>
        {pulse ? <State text={pulse.text} tone={pulse.late ? "late" : "plain"} /> : null}
        {people ? <FaceStack people={hub.members} size={28} max={5} /> : null}
      </span>
    </li>
  );
}

function Communes({ now, current }: { now: StandingNow; current: LiveHub }) {
  const { places } = useApp();
  // The commune whose turn it is to be dealt with comes first; the order is otherwise yours.
  const first = (hub: LiveHub) => { const at = now.needs.findIndex((need) => need.communeId === hub.id); return at < 0 ? now.needs.length : at; };
  const ordered = places.map((hub, index) => ({ hub, index })).sort((a, b) => first(a.hub) - first(b.hub) || a.index - b.index).map(({ hub }) => hub);
  return (
    <section className="r-section c-home-communes" aria-labelledby="home-communes" data-flip="">
      <SectionHead id="home-communes" title="Your communes" />
      <ul className="c-home-tiles">
        {ordered.map((hub) => <CommuneTile key={hub.id} hub={hub} now={now} current={places.length > 1 && hub.id === current.id} />)}
      </ul>
    </section>
  );
}

/** The newest things other people did. */
function Feed({ now }: { now: StandingNow }) {
  const { go } = useApp();
  const items = feed(now.snapshots, now.viewer);
  if (!items.length) return null;
  return (
    <section className="r-section c-home-feed" aria-labelledby="home-feed" data-flip="">
      <SectionHead id="home-feed" title="Since you last looked" link="All activity" onLink={() => go("home-activity")} />
      <RowList labelledBy="home-feed">
        {items.map((item) => <Row key={item.key} left={<Face userId={item.actorId} name={item.actorName} size={28} />}
          title={<><b>{firstName(item.actorName)}</b> {item.text}</>} right={<time>{feedTime(item.at, now.today)}</time>} />)}
      </RowList>
    </section>
  );
}

// Five is enough to see the fortnight; Operations has the rest.
const COMING_SHOWN = 5;

/** With nothing to do: turns and bills in the next fortnight. A chore nobody has can be taken here. */
function ComingUp({ now }: { now: StandingNow }) {
  const { go, places, snapshots } = useApp();
  const task = useTaskActions();
  const coming: Coming[] = places.flatMap((hub) => hub.coming.map((item) => ({ hub, item }))).sort((a, b) => a.item.dueOn.localeCompare(b.item.dueOn));
  if (!coming.length) return null;
  return (
    <section className="r-section c-home-coming" aria-labelledby="home-coming" data-flip="">
      <SectionHead id="home-coming" title="Coming up" count={coming.length} />
      <RowList labelledBy="home-coming">
        {coming.slice(0, COMING_SHOWN).map(({ hub, item }) => {
          const operation = item.open ? snapshots[hub.id]?.operations?.find((entry) => entry.id === item.operationId) : undefined;
          return <Row key={`${hub.id}-${item.operationId ?? item.billId}`} left={<CalendarDate date={item.dueOn} today={now.today} label={item.kind === "bill" ? "Due" : "On"} />}
            title={item.title} meta={<span>{places.length > 1 ? `${hub.name} · ${item.when}` : capital(item.when)}</span>}
            onOpen={() => item.kind === "task" ? go("operation", { hub: hub.id, operation: item.operationId })
              : go("recurring", { hub: hub.id, record: item.billId ? { kind: "recurring", id: item.billId } : undefined })}
            right={operation ? <RowButton disabled={task.busy} aria-label={`I’ll do ${item.title}`} onClick={() => void task.take(operation, hub.id)}>I’ll do it</RowButton> : null} />;
        })}
      </RowList>
      {task.error ? <p className="r-error" role="alert">{task.error}</p> : null}
    </section>
  );
}

/** All square and nothing to do: the current commune's photo, as a reward. */
function SquareBand({ hub, places, name, now, clearing }: { hub: LiveHub; places: LiveHub[]; name: string; now: StandingNow; clearing: boolean }) {
  const ref = useRef<HTMLElement>(null);
  // The clearing: the navy band fades over the long time as the photo comes
  // up through it, and the sentence arrives over the short time.
  useLayoutEffect(() => {
    const band = ref.current;
    if (!clearing || !band) return;
    const veil = document.createElement("i");
    veil.className = "c-home-clearing";
    veil.setAttribute("aria-hidden", "true");
    veil.setAttribute("data-motion-ghost", "");
    band.append(veil);
    const fade = animate(veil, [{ opacity: 1 }, { opacity: 0 }], "long", { fill: "forwards" });
    animate(band.querySelector(".c-cover-photo"), [{ opacity: 0 }, { opacity: 1 }], "long");
    animate(band.querySelector(".c-home-square-copy"), [{ opacity: 0 }, { opacity: 1 }], "short");
    if (fade) fade.finished.then(() => veil.remove(), () => veil.remove()); else veil.remove();
  }, [clearing]);
  const people = new Map<string, LiveHub["members"][number]>();
  for (const place of places) for (const member of place.members) if (!people.has(member.userId)) people.set(member.userId, member);
  const waitingOn = [...new Set(now.recorded.map((item) => firstName(item.payerName)))];
  const communes = places.length === 1 ? "commune" : `${word(places.length)} communes`;
  return (
    <section ref={ref} className={cx("c-home-square", coverToneClass(hub))} aria-labelledby="home-square">
      <CoverImage hub={hub} placement="hero" />
      <div className="c-home-square-copy">
        <p className="c-home-over">{longDate(now.today)}</p>
        <h2 id="home-square" className="c-home-display">You’re all square{name ? `, ${name}` : ""}.</h2>
        <p className="c-home-sub">{waitingOn.length ? `Nothing left to pay. ${joinAnd(waitingOn)} ${waitingOn.length === 1 ? "has" : "have"} still to confirm what you sent.`
          : `Nothing owed and nothing waiting in your ${communes}.`}</p>
        <FaceStack people={[...people.values()]} size={28} max={5} />
      </div>
    </section>
  );
}

const CLEARED_KEY = "commune.cleared";

/**
 * Whether the all-square clearing plays: when the last thing owed or waiting
 * goes while Home is open, once per commune per day. The day is kept on this
 * device only, and anything the browser refuses just means it plays again.
 */
function useClearing(square: boolean, ready: boolean, communeId: string, today: string): boolean {
  const was = useRef<boolean | null>(null);
  const [clearing, setClearing] = useState(false);
  useLayoutEffect(() => {
    if (!ready) return;
    const before = was.current;
    was.current = square;
    if (!square) { setClearing(false); return; }
    if (before !== false) return;
    const key = `${CLEARED_KEY}.${communeId}`;
    let seen = false;
    try { seen = window.localStorage.getItem(key) === today; } catch { /* storage refused */ }
    if (seen) return;
    try { window.localStorage.setItem(key, today); } catch { /* storage refused */ }
    setClearing(true);
  }, [square, ready, communeId, today]);
  return clearing;
}

/** Fetches and decodes a commune's large photo ahead of the clearing. */
function usePreloadPhoto(hub: LiveHub | null) {
  const source = hub ? coverSource(hub, "hero") : null;
  const src = source?.src ?? "";
  const srcSet = source?.srcSet ?? "";
  const sizes = source?.sizes ?? "";
  useEffect(() => {
    if (!src || typeof Image === "undefined") return;
    const image = new Image();
    if (sizes) image.sizes = sizes;
    if (srcSet) image.srcset = srcSet;
    image.src = src;
    image.decode?.().catch(() => { /* the tone shows instead */ });
  }, [src, srcSet, sizes]);
}

// The sentence and the next step arrive over the short time on the first
// Home of a visit; after that, Home is simply there.
let homeArrived = false;
function useFirstArrival(ready: boolean) {
  useLayoutEffect(() => {
    if (!ready || homeArrived) return;
    homeArrived = true;
    for (const element of document.querySelectorAll(".c-home .c-home-display, .c-home .c-home-sub, .c-home .c-home-next")) {
      animate(element, [{ opacity: 0 }, { opacity: 1 }], "short");
    }
  }, [ready]);
}

/** Home's shape while its records load: the band, today's date, and where the sentence and next step will be. */
export function HomeSkeleton() {
  return (
    <div className="c-home c-home-skeleton" aria-hidden="true">
      <div className="c-home-col">
        <div className="c-home-top">
          <div className="c-home-standing">
            <p className="c-home-over">{longDate(todayIso())}</p>
            <span className="c-skel-line is-display" />
            <span className="c-skel-line" />
          </div>
          <div className="c-home-next c-skel-card" />
        </div>
      </div>
      <div className="c-home-col"><div className="c-skel-card is-tall" /></div>
    </div>
  );
}

export function HomeScreen() {
  const { places } = useApp();
  return places.length ? <HomeWithCommunes /> : <HomeEmptyScreen />;
}

function HomeWithCommunes() {
  const { places, hubId, you, go, emptyHub } = useApp();
  const now = useStanding();
  const act = useMoneyActions();
  const name = firstName(you.name);
  const current = places.find((place) => place.id === hubId) ?? places[0];
  const ready = places.every((hub) => hub.activityState === "ready");
  const square = ready && !now.needs.length && !hasAny(now.owed);
  const clearing = useClearing(square, ready, current.id, now.today);
  useFirstArrival(ready);
  // One thing left: have the photo decoded before it is needed.
  usePreloadPhoto(ready && now.needs.length + now.waiting.length === 1 ? current : null);
  // The next step has the first; a payment to confirm joins the rest of the list, so
  // Waiting on others keeps only what others still owe.
  const list = needsYou(now.needs.slice(1), now.waiting);
  const others = now.waiting.filter((entry) => !hasReport(entry));

  if (square) {
    return (
      <div className="c-home is-square">
        <SquareBand hub={current} places={places} name={name} now={now} clearing={clearing} />
        <div className="c-home-col is-main">
          <PausedCard communeId={current.id} />
          <HomeInviteNote />
          <FirstDayCard />
          {/* A commune with no bills yet: the bill from the opening story they saw. */}
          {emptyHub ? <FirstBillCard story={seenStory()} onAdd={() => go("add-expense")} /> : null}
          <ComingUp now={now} />
          <Feed now={now} />
        </div>
        <div className="c-home-col"><Communes now={now} current={current} /></div>
      </div>
    );
  }
  return (
    <div className="c-home">
      <div className="c-home-col is-main">
        <div className="c-home-top">
          <Standing now={now} places={places} />
          {now.needs.length ? <NextStep now={now} act={act} /> : ready ? <Calm now={now} act={act} /> : null}
          <PausedCard communeId={current.id} />
          <HomeInviteNote />
        </div>
        <FirstDayCard />
        {/* What was recorded is said in the toast; only what could not be done stays here. */}
        {act.error ? <p className="r-error c-home-message" role="alert">{act.error}</p> : null}
        {list.items.length ? <section className="r-section c-home-needs" aria-labelledby="home-needs" data-flip="">
          <SectionHead id="home-needs" title={now.needs.length ? "Also needs you" : "To confirm"} count={list.items.length} />
          <NeedsYouList items={list.items} undated={list.undated} act={act} labelledBy="home-needs" />
        </section> : null}
        {others.length ? <section className="r-section c-home-waiting" aria-labelledby="home-waiting" data-flip="">
          <SectionHead id="home-waiting" title="Waiting on others" count={others.length} />
          <RowList labelledBy="home-waiting">{others.map((entry) => <WaitingRow key={entry.key} entry={entry} act={act} />)}</RowList>
        </section> : null}
      </div>
      <div className="c-home-col">
        <Communes now={now} current={current} />
        <Feed now={now} />
      </div>
      {act.dialogs}
    </div>
  );
}

function PhotoFace({ hub, children }: { hub: LiveHub; children: ReactNode }) {
  return (
    <div className={cx("a-place-hero", coverToneClass(hub))}>
      <CoverImage hub={hub} placement="card" />
      {children}
    </div>
  );
}

function PlaceCard({ hub }: { hub: LiveHub }) {
  const { go } = useApp();
  const balance = hub.oweAmount.replace(/\.00\b/, "");
  const hasBalance = hub.moves.some((move) => !move.even);
  const ready = hub.activityState === "ready";
  const memberCount = ready ? hub.members.length : hub.memberCount;
  return (
    <button className="a-place" type="button" onClick={() => go("hub", { hub: hub.id })}>
      <PhotoFace hub={hub}>
        <span className="type">{hub.type}{memberCount == null ? "" : ` · ${memberCount} ${memberCount === 1 ? "person" : "people"}`}</span>
        {/* The cards sit straight under the page title, so each name is an h2. */}
        <h2>{hub.name}</h2>
        {(hub.type === "Trip" ? hub.destination : hub.address) ? <p className="a-place-location">{hub.type === "Trip" ? hub.destination : hub.address}</p> : null}
        <p>{hub.status}</p>
      </PhotoFace>
      <div className="a-place-foot">
        <span>{ready ? hasBalance ? hub.oweLabel : "Even" : hub.activityState === "error" ? "Balance unavailable" : "Loading balance…"}</span>
        <span className={cx("amt", hub.credit && "credit", !hasBalance && "even")}>{ready ? balance : "-"}</span>
      </div>
    </button>
  );
}

export function PlacesScreen() {
  const { go, places } = useApp();
  const now = useStanding();
  const wide = useWide();
  if (!places.length) return <HomeEmptyScreen />;
  if (wide) return <div className="c-home wide-places">
    <PageAction label="New commune" onAdd={() => go("commune-new")} />
    <Lead tone="house" over="Your communes" head={places.length === 1 ? `Just ${places[0]!.name} so far.` : `You share ${word(places.length)} places.`} sub="Open one, or start another." />
    <ul className="c-home-tiles">{places.map((hub) => <CommuneTile key={hub.id} hub={hub} now={now} current={false} people />)}</ul>
  </div>;
  return (
    <>
      <div className="a-toolbar"><button className="a-btn" type="button" onClick={() => go("commune-new")}>New commune</button></div>
      <div className="a-place-grid">{places.map((hub) => <PlaceCard key={hub.id} hub={hub} />)}</div>
    </>
  );
}

export function HomeEmptyScreen() {
  const { go } = useApp();
  return (<>
    <HomeInviteNote />
    <div className="a-empty">
      <h2>No communes yet.</h2>
      <p>Create a household, workspace or trip, or open an invitation link from someone else.</p>
      <div className="a-field-row">
        <button className="a-btn" type="button" onClick={() => go("onboard")}>Create a commune</button>
      </div>
    </div>
  </>);
}
