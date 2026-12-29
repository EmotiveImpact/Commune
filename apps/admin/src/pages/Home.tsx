import { useMemo, useState } from "react";
import { hostMonth, inState, inWords, isLate, landlordMonth, needs, paying, running, thisWeek } from "../data/figures";
import { count, number, pounds, today } from "../data/format";
import { KINDS, sees, type Page as PageName } from "../data/roles";
import { findSignals } from "../data/signals";
import { useCall } from "../data/source";
import type { Check, Health, Money, Overview, Switches, Team } from "../data/types";
import { places } from "../map/places";
import type { Dot } from "../map/types";
import { WorldMap } from "../map/WorldMap";
import { openingOf, useBoard, useLocal, useOverview, useSession, useWatch } from "../session";
import { Spark } from "../ui/charts";
import { Avatar, Button, Facts, Icon, Link, List, Row, Section, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";
import { SignalCard } from "../ui/SignalCard";
import { nameOf, When, WorkRow } from "../ui/work";

type Tile = { name: string; value: string; small: string; line?: number[]; to: PageName };
type Step = { title: string; small: string; button: string; to: PageName };

export function Home() {
  const { me, go } = useSession(), { role } = me;
  const overview = useOverview(), { data: board } = useBoard(), { data: watch } = useWatch(), { data: local } = useLocal();
  const { data: money } = useCall<Money>(sees(role, "money") ? "admin_money" : null), { data: health } = useCall<Health>(sees(role, "systems") ? "admin_health" : null, undefined, 60_000);
  const { data: checks } = useCall<Check[]>(role === "checks" ? "operator_checks" : null), { data: switches } = useCall<Switches>(role === "owner" ? "admin_switches" : null), { data: team } = useCall<Team>(role === "owner" ? "admin_people" : null);
  const all = overview.data, signals = useMemo(() => (all && watch ? findSignals(all, watch, local) : []), [all, watch, local]);
  if (!all) return <Page of="home"><Waiting error={overview.error} again={overview.again} /></Page>;

  const mine = needs(board, me.id), late = mine.filter(isLate).length, fresh = thisWeek(all), month = money ? hostMonth(money) + landlordMonth(money) : 0;
  const steps: Step[] = role !== "owner" || all.communes ? [] : [
    ...(team && team.team.length + team.invites.length < 2 ? [{ title: "Add your first team member", small: "They get their own sign-in, and only what their job needs.", button: "Open Team", to: "team" as const }] : []),
    ...(switches && !switches.remind ? [{ title: "Turn on the two-day reminder", small: "It has to be on before payments open.", button: "Open Switches", to: "switches" as const }] : []),
  ];
  const tiles = ([
    { name: "Communes", value: number(all.communes), small: fresh ? `+${number(fresh)} this week` : "None yet this week", line: running(all.before, all.weeks.map((item) => item.communes)), to: "map" },
    ...(role === "checks" ? [] : [{ name: "People", value: number(all.people), small: "in those communes", line: running(0, all.weeks.map((item) => item.people)), to: "map" as const }]),
    ...(money ? [{ name: "A month", value: pounds(month), small: `${number(paying(money))} hosts and ${count(all.landlords, "landlord")}`, line: money.landlordMonths.map((item) => item.totalMinor), to: "money" as const }] : []),
    ...(role === "money" && money ? [{ name: "Payments that failed", value: number(money.hostsFailed + (money.landlords?.filter((item) => item.failedAt).length ?? 0)), small: `${number(inState(money, "ending"))} more hosts have cancelled`, to: "money" as const }] : []),
    ...(role === "checks" ? [{ name: "Landlords", value: number(all.landlords), small: "approved", to: "landlords" as const }, { name: "To check", value: number(checks?.filter((item) => item.status === "checking").length ?? 0), small: "waiting for an answer", to: "landlords" as const }] : []),
    ...(role === "support" && health ? [{ name: "Emails this week", value: number(health.mail.sentWeek), small: `${number(health.mail.failedWeek)} didn’t arrive`, to: "systems" as const }, { name: "Errors people hit", value: number(health.errors.length), small: "different ones this week", line: health.days.map((item) => item.errors), to: "systems" as const }] : []),
    ...(role === "support" || role === "money" ? [] : [{ name: "Let homes", value: number(all.homes), small: count(all.landlords, "landlord"), line: money?.landlordMonths.map((item) => item.homes), to: role === "checks" ? "landlords" as const : "map" as const }]),
  ] as Tile[]).slice(0, 4);
  const headline = !all.communes ? "Commune is ready for its first people." : role === "viewer" ? `Commune is in ${number(all.communes)} communes.` : mine.length ? `${inWords(mine.length)} ${mine.length === 1 ? "thing needs" : "things need"} you${late ? `, ${inWords(late).toLowerCase()} ${late === 1 ? "is" : "are"} late` : ""}.` : "Nothing needs you.";
  const growing = [...all.towns].map((town) => ({ town, now: town.weeks[51] ?? 0 })).sort((a, b) => b.now - a.now).slice(0, 5);
  const systems = health && <Section title="Systems" side={<Link onClick={() => go("systems")}>Open</Link>}><SystemsShort health={health} /></Section>;
  return (
    <Page of="home">
      <section className={`lead${mine.length || steps.length ? "" : " one"}`}>
        <div><p className="over">{today()}</p><h2>{headline}</h2><p className="sub">{!all.communes ? "Everything is running. Nobody has joined yet." : <>{count(fresh, "commune")} started this week{money ? <>, and Commune now earns <b>{pounds(month)}</b> a month before fees</> : ""}.</>}</p></div>
        <Next work={mine} steps={steps} />
      </section>
      <section className="tiles">{tiles.map((tile) => <button type="button" key={tile.name} className="card tile" onClick={() => go(tile.to)}><span className="s">{tile.name}</span><strong>{tile.value}</strong><span className="s">{tile.small}</span>{tile.line && <Spark line={tile.line} />}</button>)}</section>
      {signals.length > 0 && <Section className="wide" title="Noticed early" count={signals.length} side={<Link onClick={() => go("trends")}>See all of them</Link>}><div className="sigs">{signals.slice(0, 3).map((signal) => <SignalCard key={signal.id} signal={signal} />)}</div></Section>}
      <section className="cols">
        <div className="stack">
          {role !== "viewer" && <Section title="Also needs you" count={mine.length > 1 ? mine.length - 1 : ""} side={<Link onClick={() => go("work")}>See the board</Link>}><List empty="Nothing else.">{mine.slice(1, 6).map((work) => <WorkRow key={work.id} work={work} board={board} />)}</List></Section>}
          {role === "viewer" && <Biggest overview={all} />}
          {role !== "viewer" && systems}
        </div>
        <div className="stack">
          <Section title="Where people are" side={<Link onClick={() => go("map")}>Open the map</Link>}><MiniGlobe overview={all} /></Section>
          <Section title="Busiest last week"><List empty="The first towns show up here.">{growing.map(({ town, now }) => <Row key={town.town} short title={town.town} onOpen={() => go("map", town.town)} after={<span className="s">+{number(now)}</span>} />)}</List></Section>
        </div>
        <div className="stack">
          {board && role !== "checks" && <Section title="The team" count={`${board.people.filter((person) => person.here).length} here now`} side={sees(role, "team") && <Link onClick={() => go("team")}>Open</Link>}><List>{board.people.map((person) => { const holds = board.work.filter((work) => work.holder === person.id && work.state !== "done").length; return <Row key={person.id} short before={<Avatar name={person.name} small here={!!person.here} />} title={person.name} after={<span className="s">{holds ? count(holds, "thing") : person.here ? "Here" : ""}</span>} />; })}</List></Section>}
          {role === "viewer" && systems}
          {role === "checks" && <Biggest overview={all} homes />}
        </div>
      </section>
    </Page>
  );
}

function Next({ work, steps }: { work: ReturnType<typeof needs>; steps: Step[] }) {
  const { show, go } = useSession(), { data: board } = useBoard(), [chosen, setAt] = useState(0), total = work.length || steps.length, at = Math.min(chosen, Math.max(0, total - 1)), item = work[at], step = steps[at];
  if (!total) return null;
  const holder = item && nameOf(board, item.holder);
  return (
    <div className="nx"><div className="hd"><span>{item ? "Next for you" : "Start here"}</span><button type="button" aria-label="Before" disabled={!at} onClick={() => setAt(at - 1)}><Icon name="left" /></button><span>{at + 1} of {total}</span><button type="button" aria-label="Next" disabled={at >= total - 1} onClick={() => setAt(at + 1)}><Icon name="right" /></button></div>
      {item ? <><div className="mid"><span className="kc"><Icon name={KINDS[item.kind].icon} /></span><div className="g"><h3>{item.title}</h3><p className="s clip">{item.detail}</p><p><When work={item} />{item.town && <span className="s"> · {item.town}</span>}</p></div></div><Button main onClick={() => show(openingOf(item))}>{item.kind === "landlord" ? "Check them" : item.kind === "payment" ? "Sort it" : "Take a look"}</Button><p className="alt">{holder ? <span className="s">You have this one</span> : <span className="s">Nobody has it yet</span>}</p></>
        : <><div className="mid"><div><h3>{step.title}</h3><p className="s">{step.small}</p></div></div><Button main onClick={() => go(step.to)}>{step.button}</Button></>}</div>
  );
}

function Biggest({ overview, homes }: { overview: Overview; homes?: boolean }) {
  const { go } = useSession(), towns = [...overview.towns].sort((a, b) => (homes ? b.homes - a.homes : b.communes - a.communes)).filter((town) => !homes || town.homes).slice(0, 7);
  return <Section title={homes ? "Most let homes" : "Biggest towns"}><List empty="Nowhere yet.">{towns.map((town) => <Row key={town.town} short title={town.town} onOpen={() => go("map", town.town)} after={<span className="s">{number(homes ? town.homes : town.communes)}</span>} />)}</List></Section>;
}
function SystemsShort({ health }: { health: Health }) {
  const stuck = health.mail.oldest !== null && Date.now() - Date.parse(health.mail.oldest) > 900_000, last = health.days[health.days.length - 1], many = last && last.errors > 10;
  return <div className="card"><Facts of={[["Emails", <State key="mail" tone={stuck ? "am" : "ok"}>{stuck ? "Slow" : "Going out"}</State>], ["Errors today", <State key="errors" tone={many ? "am" : "ok"}>{number(last?.errors ?? 0)}</State>], ["The app opens in", last?.openMs ? `${(last.openMs / 1000).toFixed(1)} seconds` : "No visits yet"]]} /></div>;
}

function MiniGlobe({ overview }: { overview: Overview }) {
  const { go } = useSession();
  const dots = useMemo(() => () => overview.towns.flatMap((town): Dot[] => (places[town.town] ? [{ id: town.town, name: town.town, at: places[town.town], value: town.communes, label: number(town.communes) }] : [])), [overview]);
  const trips = useMemo(() => overview.routes.filter((route) => places[route.from] && places[route.to]).slice(0, 8).map((route) => ({ id: `${route.from} ${route.to}`, from: places[route.from], to: places[route.to], weight: route.communes / Math.max(1, overview.routes[0].communes) })), [overview]);
  return <WorldMap className="mini" label="A globe with a circle for each town, sized by its communes" dots={dots} colour="#2d6a4f" trips={trips} globe fixed turns bare spin biggest={20} start={[-179, -56, 179, 78]} unit="communes" onPick={(dot) => go("map", dot.id)} />;
}
