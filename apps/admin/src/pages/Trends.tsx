import { useMemo, useState } from "react";
import { running } from "../data/figures";
import { count, day, month, number, percent } from "../data/format";
import { ahead, findSignals, habitName, settledWeeks, unusual, type Signal } from "../data/signals";
import type { Overview, WatchWeek } from "../data/types";
import { useLocal, useOverview, useSession, useWatch } from "../session";
import { Ahead, Hours, Kept, Pairs, Spark, WeekChart } from "../ui/charts";
import { Choices, Facts, Link, List, Row, Section, State, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";
import { SignalCard } from "../ui/SignalCard";

const share = (weeks: WatchWeek[], top: keyof WatchWeek, under: keyof WatchWeek) => weeks.map((week) => (Number(week[under]) >= 10 ? Number(week[top]) / Number(week[under]) : null));
const FILTERS: Record<"all" | Signal["tone"], string> = { all: "Everything", bad: "Going wrong", look: "Worth a look", good: "Going well" };

/** Owners only: what is changing, worked out from totals, before anybody would notice it by looking. */
export function Trends() {
  const { go } = useSession(), overview = useOverview(), watched = useWatch(), { data: local } = useLocal(), [filter, setFilter] = useState<keyof typeof FILTERS>("all"), [weeks, setWeeks] = useState(12);
  const all = overview.data, watch = watched.data, signals = useMemo(() => (all && watch ? findSignals(all, watch, local) : []), [all, watch, local]);
  if (!all || !watch) return <Page of="trends"><Waiting error={overview.error ?? watched.error} again={() => { overview.again(); watched.again(); }} /></Page>;
  if (!all.communes) return <Page of="trends"><section className="lead one"><div><h2>Trends begin with the first communes.</h2><p className="sub">After nine weeks there is enough to know what a normal week looks like, and this page starts saying what isn’t.</p></div></section></Page>;
  const bill = settledWeeks(watch.weeks, all.today, 3), joined = settledWeeks(watch.weeks, all.today, 7), names = (list: WatchWeek[]) => list.map((week) => `Week of ${day(week.start)}`), next = ahead(all, weeks), past = running(all.before, all.weeks.map((week) => week.communes)).slice(-27);
  const shown = signals.filter((signal) => filter === "all" || signal.tone === filter);
  return (
    <Page of="trends">
      <Section className="wide t0" title="What stands out this week" count={signals.length || ""}>
        <Choices label="Which signals" value={filter} onPick={setFilter} of={(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((id): [typeof id, string, number | string] => [id, FILTERS[id], id === "all" ? "" : signals.filter((signal) => signal.tone === id).length])} />
        {shown.length ? <div className="sigs">{shown.map((signal) => <SignalCard key={signal.id} signal={signal} here />)}</div> : <div className="card emp">{signals.length ? "Nothing like that." : "Every number is inside its normal range."}</div>}
        <p className="s ft0">Each town and each number is held to its own last eight weeks. The shaded band below is where it normally stays.</p>
      </Section>
      <Section className="wide" title="How the weeks are going"><div className="wks">
        <WeekChart title="Communes started" label="Communes started each week" line={watch.weeks.map((week) => week.started)} weeks={names(watch.weeks)} write={number} worse="down" />
        <WeekChart title="Added a bill in three days" label="Share of new communes that added a bill within three days" line={share(bill, "billed", "started")} weeks={names(bill)} write={percent} worse="down" />
        <WeekChart title="Invitations accepted" label="Share of invitations accepted within a week" line={share(joined, "accepted", "invited")} weeks={names(joined)} write={percent} worse="down" />
        <WeekChart title="Days to settle up" label="Days it takes half of debts to be paid" line={watch.weeks.map((week) => week.settleDays)} weeks={names(watch.weeks)} write={(value) => value.toFixed(1)} worse="up" />
        <WeekChart title="Communes in use" label="Communes used each week" line={watch.weeks.map((week) => week.used)} weeks={names(watch.weeks)} write={number} worse="down" />
        <WeekChart title="Reminders people sent" label="Reminders sent each week" line={watch.weeks.map((week) => week.chased)} weeks={names(watch.weeks)} write={number} worse="up" />
      </div></Section>
      {next && <Section className="wide" title="Where this is heading"><div className="card hd2"><div><p className="big">{number(next.likely)}</p><p className="s">communes in {weeks} weeks if they keep starting as they have for the last eight. Between {number(next.low)} and {number(next.high)}.</p><Choices round label="How far ahead" value={String(weeks)} onPick={(value) => setWeeks(Number(value))} of={[["4", "4 weeks"], ["12", "12 weeks"], ["26", "Half a year"]]} /></div><Ahead past={past} {...next} weeks={weeks} write={number} /></div></Section>}
      <section className="cols half">
        <Section title="What goes with staying"><Pairs of={watch.habits.map((item) => ({ id: item.habit, name: habitName(item.habit), did: item.withStayed / Math.max(1, item.with), not: item.withoutStayed / Math.max(1, item.without) })).sort((a, b) => (b.did - b.not) - (a.did - a.not))} /><p className="s ft0">Communes still going a month later. These go together; one may not cause the other.</p></Section>
        <Section title="When people use Commune"><Hours hours={watch.hours} write={(value) => `${number(value)} things done`} /><p className="s ft0">The last eight weeks, in UK time. Good for choosing when to change something.</p></Section>
      </section>
      <section className="cols two">
        <Section title="Who stays"><Kept kept={watch.kept} month={(iso) => month(iso)} /></Section>
        <Section title="At risk"><div className="card"><Facts of={[["Went quiet", count(watch.quiet.communes, "commune")], ["Of those, paying", number(watch.quiet.paying)], ["One person does the work", `${number(watch.carry.oneCarries)} of ${number(watch.carry.communes)}`]]} /></div>{watch.quiet.towns.length > 0 && <div className="mt1"><List>{watch.quiet.towns.map((town) => <Row key={town.town} short title={town.town} onOpen={() => go("map", town.town)} after={<span className="s">{town.communes} quiet</span>} />)}</List></div>}</Section>
      </section>
      <Section className="wide" title="Towns against their own normal" side={<Link onClick={() => go("map")}>Open the map</Link>}><TownMoves overview={all} /></Section>
    </Page>
  );
}

function TownMoves({ overview }: { overview: Overview }) {
  const { go } = useSession(), moves = overview.towns.map((town) => ({ town, ...unusual(town.weeks.slice(0, -1)) })).filter((item) => item.now + item.normal >= 6).sort((a, b) => Math.abs(b.steps) - Math.abs(a.steps)).slice(0, 10);
  return (
    <div className="card tw"><table className="tb"><thead><tr><th>Town</th><th>The last 13 weeks</th><th className="num">Last week</th><th className="num">Normally</th><th>How unusual</th></tr></thead>
      <tbody>{moves.map(({ town, now, normal, steps }) => <tr key={town.town} className="press" onClick={() => go("map", town.town)}><th scope="row"><button type="button">{town.town}</button></th><td className="sp"><Spark line={town.weeks.slice(-14, -1)} /></td><td className="num">{number(now)}</td><td className="num">{number(normal)}</td><td>{Math.abs(steps) < 1.5 ? <State>Normal</State> : <State tone={steps > 0 ? "ok" : "am"}>{Math.abs(steps) >= 3 ? (steps > 0 ? "Very high" : "Very low") : steps > 0 ? "High" : "Low"}</State>}</td></tr>)}
        {!moves.length && <tr><td colSpan={5} className="emp">Towns appear here once they have a few communes a week.</td></tr>}</tbody></table></div>
  );
}
