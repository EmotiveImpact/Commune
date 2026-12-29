import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open, running } from "../data/figures";
import { count, day, number, today } from "../data/format";
import { sees } from "../data/roles";
import { findSignals, LOCAL_READY, median } from "../data/signals";
import type { LocalArea, Overview, Town } from "../data/types";
import { around, districts, places } from "../map/places";
import { UK, WORLD, type Dot, type Level, type MapEngine, type Place } from "../map/types";
import { WorldMap } from "../map/WorldMap";
import { useBoard, useLocal, useOverview, useSession, useWatch } from "../session";
import { Spark } from "../ui/charts";
import { Button, Choices, Facts, Icon, Link, Meter, State, Waiting } from "../ui/kit";
import { WorkRow } from "../ui/work";
import { LocalWindow } from "./Local";

type Lens = "communes" | "new" | "homes" | "trips" | "local" | "work";
const LENSES: Record<Lens, { name: string; unit: string; colour: string }> = {
  communes: { name: "Communes", unit: "communes", colour: "#2d6a4f" }, new: { name: "New", unit: "new that week", colour: "#2d6a4f" }, homes: { name: "Let homes", unit: "let homes", colour: "#b8752a" },
  trips: { name: "Trips", unit: "trips", colour: "#b8752a" }, local: { name: "Local", unit: "communes in use", colour: "#7d6aa8" }, work: { name: "Needs you", unit: "", colour: "#a5641c" },
};
const LAST = 52;
/** Where the map goes when a place is chosen. */
const boxOf = (name: string) => (districts[name] ? around(districts[name], 0.022) : name.startsWith("c:") ? null : places[name] ? around(places[name], 0.085) : null);
const localColour = (area: LocalArea) => (area.state === "next" ? "#2d6a4f" : area.state === "paused" ? "#9aa59c" : area.active >= LOCAL_READY ? "#7d6aa8" : "#b9aed1");

export function MapPage({ place }: { place: string | null }) {
  const { me, go } = useSession(), overview = useOverview(), { data: board } = useBoard(), { data: watch } = useWatch(), { data: local } = useLocal(), engine = useRef<MapEngine | null>(null);
  const [lens, setLens] = useState<Lens>("communes"), [globe, setGlobe] = useState(true), [list, setList] = useState(false), [week, setWeek] = useState(LAST), [playing, setPlaying] = useState(false), [level, setLevel] = useState<Level>("country"), [choosing, setChoosing] = useState<LocalArea | null>(null);
  const all = overview.data, now = week === LAST;
  const lenses = (Object.keys(LENSES) as Lens[]).filter((id) => (id === "work" ? !!board : id === "local" ? sees(me.role, "local") : true));

  const dots = useCallback((at: Level): Dot[] => {
    if (!all) return [];
    const dot = (name: string, where: Place | undefined, value: number, colour?: string): Dot[] => (where && value > 0 ? [{ id: name, name, at: where, value, label: number(value), colour }] : []);
    if (lens === "work") {
      const waiting = new Map<string, number>();
      for (const work of open(board)) if (work.town) waiting.set(work.town, (waiting.get(work.town) ?? 0) + 1);
      return [...waiting].flatMap(([town, value]) => dot(town, places[town], value).map((item) => ({ ...item, label: count(value, "thing") })));
    }
    if (lens === "local" && at !== "country") return at === "district" ? (local ?? []).flatMap((area) => dot(area.district, districts[area.district], area.active, localColour(area))) : byTown(local ?? []).flatMap(([town, value]) => dot(town, places[town], value));
    if (lens === "trips") return all.trips.flatMap((trip) => dot(trip.to, places[trip.to], trip.communes));
    const value = (town: Town) => (lens === "homes" ? town.homes : lens === "local" ? (local ?? []).filter((area) => area.town === town.town).reduce((sum, area) => sum + area.active, 0) : lens === "new" ? town.weeks[week] ?? 0 : town.before + town.weeks.slice(0, week + 1).reduce((a, b) => a + b, 0));
    if (at === "district" && lens === "communes" && now) {
      const split = new Set(all.districts.map((area) => area.town));
      return [...all.districts.flatMap((area) => dot(area.district, districts[area.district], area.communes)), ...all.towns.filter((town) => !split.has(town.town)).flatMap((town) => dot(town.town, places[town.town], value(town)))];
    }
    if (at !== "country") return all.towns.flatMap((town) => dot(town.town, places[town.town], value(town)));
    const countries = new Map<string, { value: number; lon: number; lat: number }>();
    for (const town of all.towns) { const much = value(town), where = places[town.town]; if (!much || !where) continue; const sum = countries.get(town.country) ?? { value: 0, lon: 0, lat: 0 }; countries.set(town.country, { value: sum.value + much, lon: sum.lon + where[0] * much, lat: sum.lat + where[1] * much }); }
    return [...countries].map(([name, sum]) => ({ id: `c:${name}`, name, at: [sum.lon / sum.value, sum.lat / sum.value], value: sum.value, label: number(sum.value) }));
  }, [all, board, lens, local, week, now]);
  const trips = useMemo(() => (lens !== "trips" || !all ? [] : all.routes.filter((route) => places[route.from] && places[route.to]).map((route) => ({ id: `${route.from} ${route.to}`, from: places[route.from], to: places[route.to], weight: route.communes / all.routes[0].communes }))), [all, lens]);

  // The address in the bar says which place is open, so a link or Back comes to the same one.
  const flown = useRef<string | null>(null);
  const fly = useCallback((name: string | null) => {
    if (!engine.current || flown.current === (name ?? "")) return;
    flown.current = name ?? "";
    if (!name) return;
    const country = name.startsWith("c:") && all?.towns.filter((town) => town.country === name.slice(2) && places[town.town]).map((town) => places[town.town]);
    if (name === "c:United Kingdom") engine.current.go(UK);
    else if (country && country.length) { const lons = country.map((at) => at[0]), lats = country.map((at) => at[1]), room = country.length > 1 ? 2 : 3; engine.current.go([Math.min(...lons) - room, Math.min(...lats) - room, Math.max(...lons) + room, Math.max(...lats) + room]); }
    else { const box = boxOf(name); if (box) engine.current.go(box); }
  }, [all]);
  useEffect(() => fly(place), [fly, place]);

  // Watching the year go by: a town rings in the weeks it does better than its own middle week.
  useEffect(() => {
    if (!playing || !all) return undefined;
    const timer = setInterval(() => setWeek((at) => { if (at >= LAST) { setPlaying(false); return LAST; } return at + 1; }), 170);
    return () => clearInterval(timer);
  }, [playing, all]);
  useEffect(() => {
    if (!playing || !all) return;
    for (const town of all.towns.filter((item) => places[item.town] && (item.weeks[week] ?? 0) > Math.max(2, median(item.weeks) * 1.7)).slice(0, 3)) engine.current?.ring(places[town.town]);
  }, [playing, week, all]);

  if (!all) return <main className="mapmain"><Waiting error={overview.error} again={overview.again} /></main>;
  const small = innerWidth <= 1000, step = all.weeks.map((item) => item.communes), top = Math.max(1, ...step);
  const jump = (name: string | null, box = name && boxOf(name)) => { flown.current = name ?? ""; if (box) engine.current?.go(box); go("map", name ?? undefined); };
  if (list) return <main className="mapmain aslist"><div className="tools"><div><h1>Map</h1><p className="s">The same numbers as a list.</p></div><Button onClick={() => { flown.current = null; setList(false); }}><Icon name="map" />See the map</Button></div><Towns overview={all} onOpen={(town) => { flown.current = null; setList(false); go("map", town); }} /></main>;
  return (
    <main className="mapmain">
      <h1 className="sr">Map</h1>
      <WorldMap className="bigmap" label="Map of communes. Use “As a list” for the same numbers in a table." dots={dots} colour={LENSES[lens].colour} trips={trips} selected={place} globe={globe} start={place && !place.startsWith("c:") ? boxOf(place) ?? WORLD : WORLD} unit={LENSES[lens].unit}
        inset={small ? { top: 56, bottom: 10 } : { left: 306, right: 352, top: 70, bottom: 96 }} onReady={(made) => { engine.current = made; setLevel(made.level()); if (place?.startsWith("c:")) fly(place); else flown.current = place ?? ""; }} onMove={setLevel} onPick={(dot) => { if (lens === "local" && districts[dot.id]) setChoosing(local?.find((area) => area.district === dot.id) ?? null); jump(dot.id, dot.id.startsWith("c:") ? null : boxOf(dot.id)); if (dot.id.startsWith("c:")) { flown.current = null; fly(dot.id); } }} />
      <div className="mp l"><Left overview={all} local={local} place={place} week={week} onAll={() => { jump(null); engine.current?.go(UK); }} /></div>
      <div className="mpc"><Choices round label="What the circles count" value={lens} onPick={(next) => { setLens(next); if (next === "trips") { engine.current?.go(WORLD); setWeek(LAST); } }} of={lenses.map((id): [Lens, string] => [id, LENSES[id].name])} /></div>
      <div className="mp rr"><Right overview={all} lens={lens} place={place} level={level} local={local} watch={watch} onPlace={(name) => jump(name)} onChoose={setChoosing} /></div>
      <div className="mpt"><div className="mt"><button type="button" aria-label="Closer" onClick={() => engine.current?.zoom(1)}><Icon name="plus" /></button><button type="button" aria-label="Further away" onClick={() => engine.current?.zoom(-1)}><Icon name="minus" /></button></div></div>
      <div className="mpb">
        <div className="jump"><span className="gf" role="group" aria-label="Shape of the map"><button type="button" aria-pressed={globe} onClick={() => setGlobe(true)}>Globe</button><button type="button" aria-pressed={!globe} onClick={() => setGlobe(false)}>Flat</button></span><button type="button" onClick={() => { jump(null); engine.current?.go(WORLD); }}>World</button><button type="button" onClick={() => { jump(null); engine.current?.go(UK); }}>UK</button><button type="button" onClick={() => setList(true)}>As a list</button></div>
        {(lens === "communes" || lens === "new") && all.communes > 0 && <div className="wkb"><button type="button" className="btn ic" aria-label={playing ? "Stop" : "Watch Commune grow"} title={playing ? "Stop" : "Watch Commune grow"} onClick={() => { if (!playing && week >= LAST) setWeek(0); setPlaying(!playing); }}><Icon name={playing ? "pause" : "play"} /></button>
          <div className="tl"><div className="bs" aria-hidden="true">{step.map((value, index) => <i key={index} className={index <= week ? "on" : ""} style={{ height: `${8 + value / top * 92}%` }} />)}</div><input type="range" min={0} max={LAST} value={week} aria-label="Week" aria-valuetext={now ? "Now" : day(all.weeks[week].start)} onChange={(event) => { setPlaying(false); setWeek(Number(event.target.value)); }} /></div><span className="s wkl">{now ? "Now" : day(all.weeks[week].start)}</span></div>}
      </div>
      <p className="cr">Natural Earth. OpenFreeMap © OpenMapTiles, data from OpenStreetMap. Contains OS data © Crown copyright and database right 2026, and Royal Mail data.</p>
      {choosing && <LocalWindow area={choosing} onClose={() => setChoosing(null)} />}
    </main>
  );
}

function byTown(areas: LocalArea[]): [string, number][] {
  const sums = new Map<string, number>();
  for (const area of areas) sums.set(area.town, (sums.get(area.town) ?? 0) + area.active);
  return [...sums];
}

/** Everything Commune may know about where the map is looking. */
function Left({ overview, local, place, week, onAll }: { overview: Overview; local: LocalArea[] | undefined; place: string | null; week: number; onAll: () => void }) {
  const area = overview.districts.find((item) => item.district === place), town = overview.towns.find((item) => item.town === place), country = place?.startsWith("c:") ? overview.towns.filter((item) => item.country === place.slice(2)) : [], trip = overview.trips.find((item) => item.to === place);
  const back = <Link onClick={onAll}>Everywhere</Link>, share = (value: number) => `${(value / Math.max(1, overview.communes) * 100).toFixed(1)}%`;
  if (area) {
    const plans = local?.find((item) => item.district === place);
    return <>{back}<p className="over">Part of {area.town}</p><h2>{area.district}</h2><p className="s">{count(area.communes, "commune")}</p><Facts of={[["People", number(area.people)], ["Share of its town", `${Math.round(area.communes / Math.max(1, overview.towns.find((item) => item.town === area.town)?.communes ?? 1) * 100)}%`], ...(plans ? [["In use this month", number(plans.active)] as [string, string], ["Local", plans.active >= LOCAL_READY ? "Enough people" : `${LOCAL_READY - plans.active} more needed`] as [string, string]] : [])]} /></>;
  }
  if (town || country.length) {
    const of = town ? [town] : country, line = overview.weeks.map((_, index) => of.reduce((sum, item) => sum + (item.weeks[index] ?? 0), 0)), communes = of.reduce((sum, item) => sum + item.before, 0) + line.slice(0, week + 1).reduce((a, b) => a + b, 0), normal = Math.round(median(line.slice(-10, -2))), last = line[51] ?? 0;
    const from = town && overview.routes.filter((route) => route.from === town.town).slice(0, 2).map((route) => route.to).join(", ");
    return <>{back}<p className="over">{town ? town.country : count(country.length, "town")}</p><h2>{town ? town.town : place!.slice(2)}</h2><p className="s">{count(communes, "commune")}{week < 52 ? ` by ${day(overview.weeks[week].start)}` : ""}</p><Spark line={running(0, line)} />
      <Facts of={[["Last week", <>{number(last)} <span className="s">normally {number(normal)}</span></>], ["People", number(of.reduce((sum, item) => sum + item.people, 0))], ["Let homes", number(of.reduce((sum, item) => sum + item.homes, 0))], ["Share of Commune", share(of.reduce((sum, item) => sum + item.communes, 0))], ...(from ? [["Trips to", from] as [string, string]] : [])]} /></>;
  }
  if (trip) return <>{back}<p className="over">{trip.country}</p><h2>{trip.to}</h2><p className="s">{count(trip.communes, "trip")} planned</p><Facts of={overview.routes.filter((route) => route.to === trip.to).map((route) => [`From ${route.from}`, number(route.communes)])} /></>;
  const line = running(overview.before, overview.weeks.map((item) => item.communes)), at = overview.weeks[week];
  return <><p className="over">{week < 52 ? `The week of ${day(at.start)}` : today()}</p><h2>{number(line[week] ?? overview.communes)}</h2><p className="s">communes, {number(at?.communes ?? 0)} new {week < 52 ? "that" : "this"} week</p><Spark line={line} />
    <Facts of={[["People", number(overview.people)], ["Let homes", number(overview.homes)], ["Trips", number(overview.kinds.trip ?? 0)], ["No address given", number(overview.noPlace)], ["In places too small to name", number(overview.smallPlaces)]]} /></>;
}

/** What stands out where the map is looking, in the terms of what it is counting. */
function Right({ overview, lens, place, local, watch, onPlace, onChoose }: { overview: Overview; lens: Lens; place: string | null; level: Level; local: LocalArea[] | undefined; watch: ReturnType<typeof useWatch>["data"]; onPlace: (name: string) => void; onChoose: (area: LocalArea) => void }) {
  const { data: board } = useBoard(), { go } = useSession(), area = overview.districts.find((item) => item.district === place), town = area?.town ?? (overview.towns.some((item) => item.town === place) ? place : null);
  const signals = useMemo(() => (watch ? findSignals(overview, watch, local).filter((signal) => signal.open?.page === "map" && (!town || signal.open.place === town)) : []), [overview, watch, local, town]);
  const work = open(board).filter((item) => (town ? item.town === town : item.town));
  if (lens === "local") {
    const areas = (local ?? []).filter((item) => !town || item.town === town).sort((a, b) => b.active - a.active);
    return <Panel title={town ? `Local in ${town}` : "Closest to ready for Local"} count={areas.filter((item) => item.active >= LOCAL_READY).length || ""}><ul>{areas.slice(0, 7).map((item) => <li className="r sm" key={item.district}><button type="button" className="g" onClick={() => { onPlace(item.district); onChoose(item); }}><span className="t">{item.district} <span className="s">{item.town}</span></span><Meter part={item.active / LOCAL_READY} wide /></button><State tone={item.state === "next" ? "ok" : item.active >= LOCAL_READY ? "" : "am"}>{item.state === "next" ? "Next" : item.active >= LOCAL_READY ? "Enough people" : `${LOCAL_READY - item.active} short`}</State></li>)}</ul><p className="s">Dark circles have enough people. Green is chosen to open.</p>{!areas.length && <p className="emp">Nowhere has enough people near each other yet.</p>}<p className="s mo"><Link onClick={() => go("local")}>Open Local</Link></p></Panel>;
  }
  if (lens === "trips") return <Panel title="Where they’re going" count={overview.routes.length || ""}><ul>{overview.routes.slice(0, 8).map((route) => <li className="r sm" key={`${route.from}${route.to}`}><button type="button" className="g" onClick={() => onPlace(route.to)}><span className="t">{route.from} to {route.to}</span></button><span className="s">{route.communes}</span></li>)}</ul>{!overview.routes.length && <p className="emp">No two places have five trips between them yet.</p>}</Panel>;
  const inside = area || !town ? [] : overview.districts.filter((item) => item.town === town).slice(0, 6), biggest = [...overview.towns].sort((a, b) => (lens === "homes" ? b.homes - a.homes : lens === "new" ? (b.weeks[51] ?? 0) - (a.weeks[51] ?? 0) : b.communes - a.communes)).slice(0, 6);
  return (
    <>
      {signals.length > 0 && lens !== "work" && <Panel title={town ? `Noticed in ${town}` : "Noticed early"} count={signals.length}><ul>{signals.slice(0, town ? 3 : 4).map((signal) => <li className="r nt0" key={signal.id}><button type="button" className="g" onClick={() => signal.open?.place && onPlace(signal.open.place)}><span className="t"><State tone={signal.tone === "good" ? "ok" : signal.tone === "bad" ? "re" : "am"}>{signal.title}</State></span><span className="s">{signal.why}</span></button></li>)}</ul></Panel>}
      {work.length > 0 && (town || lens === "work" || !signals.length) && <Panel title={town ? `To do in ${town}` : "To do, by place"} count={work.length}><ul>{work.slice(0, 6).map((item) => <WorkRow key={item.id} work={item} board={board} />)}</ul></Panel>}
      {inside.length > 0 && <Panel title="Its districts" count={overview.districts.filter((item) => item.town === town).length}><ul>{inside.map((item) => <li className="r sm" key={item.district}><button type="button" className="g" onClick={() => onPlace(item.district)}><span className="t">{item.district}</span></button><span className="s">{number(item.communes)}</span></li>)}</ul></Panel>}
      {!town && lens !== "work" && (signals.length === 0 || lens !== "communes") && biggest.length > 0 && <Panel title={lens === "homes" ? "Most let homes" : lens === "new" ? "Busiest last week" : "Biggest towns"}><ul>{biggest.map((item) => <li className="r sm" key={item.town}><button type="button" className="g" onClick={() => onPlace(item.town)}><span className="t">{item.town}</span></button><span className="s">{number(lens === "homes" ? item.homes : lens === "new" ? item.weeks[51] ?? 0 : item.communes)}</span></li>)}</ul></Panel>}
      {!overview.towns.length && <Panel title="Nowhere yet"><p className="s mo">A town appears here once five communes are in it.</p></Panel>}
    </>
  );
}
const Panel = ({ title, count: much, children }: { title: string; count?: number | string; children: React.ReactNode }) => <section className="mpp"><div className="sec"><h2>{title}</h2>{much ? <span className="n">{much}</span> : null}</div>{children}</section>;

function Towns({ overview, onOpen }: { overview: Overview; onOpen: (town: string) => void }) {
  return <div className="card tw"><table className="tb"><thead><tr><th>Town</th><th className="num">Communes</th><th className="num">People</th><th className="num">Last week</th><th className="num">Normally</th><th className="num">Let homes</th></tr></thead><tbody>{overview.towns.map((town) => <tr key={town.town} className="press" onClick={() => onOpen(town.town)}><th scope="row"><button type="button">{town.town}</button><span className="s">{town.country}</span></th><td className="num">{number(town.communes)}</td><td className="num">{number(town.people)}</td><td className="num">{number(town.weeks[51] ?? 0)}</td><td className="num">{number(median(town.weeks.slice(43, 51)))}</td><td className="num">{number(town.homes)}</td></tr>)}{!overview.towns.length && <tr><td colSpan={6} className="emp">No towns yet.</td></tr>}</tbody></table></div>;
}
