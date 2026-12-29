import { useState } from "react";
import { count, number } from "../data/format";
import { LOCAL_READY } from "../data/signals";
import { call } from "../data/source";
import type { AreaState, LocalArea } from "../data/types";
import { useLocal, useSession } from "../session";
import { Button, Choices, Facts, Icon, Meter, Search, Section, State, useDoing, Waiting, Window, Wrong, type Tone } from "../ui/kit";
import { Page } from "../ui/Page";

const STATES: Record<AreaState, [name: string, what: string]> = { watching: ["Watching", "Keep an eye on it"], next: ["Next", "Open Local here first"], paused: ["Not now", "Leave it out for the moment"] };
export const localState = (area: LocalArea): [Tone, string] => (area.state === "next" ? ["ok", "Next"] : area.state === "paused" ? ["", "Not now"] : area.active >= LOCAL_READY ? ["ok", "Enough people"] : area.active >= LOCAL_READY * 0.6 ? ["am", "Getting close"] : ["", "Too few yet"]);
// From the review of Local's own branch (pull request 77): what it is still missing.
const BEFORE = ["Plans kept in the database, not on one phone", "Rules in the database for who sees a plan", "A way to report a plan or a person, and somebody to read it", "Checks on every place that offers something", "A real map in the app, with no exact address before a yes", "An age rule and safety advice for meeting people"];
type Tab = "all" | "ready" | "close" | "chosen";

export function Local() {
  const { me, go } = useSession(), { data: areas, error, again } = useLocal(), [tab, setTab] = useState<Tab>("all"), [query, setQuery] = useState(""), [open, setOpen] = useState<LocalArea | null>(null);
  if (!areas) return <Page of="local"><Waiting error={error} again={again} /></Page>;
  const ready = areas.filter((area) => area.active >= LOCAL_READY), close = areas.filter((area) => area.active < LOCAL_READY && area.active >= LOCAL_READY * 0.6), chosen = areas.filter((area) => area.state), next = chosen.filter((area) => area.state === "next"), words = query.trim().toLowerCase();
  const shown = ({ all: areas, ready, close, chosen }[tab]).filter((area) => !words || `${area.district} ${area.town}`.toLowerCase().includes(words)).sort((a, b) => b.active - a.active);
  return (
    <Page of="local" buttons={<Button onClick={() => go("map")}><Icon name="map" />See the map</Button>}>
      <section className="lead one"><div><p className="over">Off for everyone</p><h2>{!areas.length ? "Nowhere is close enough together yet." : next.length ? `${next.slice(0, 2).map((area) => area.district).join(" and ")} ${next.length === 1 ? "is" : "are"} chosen to open first.` : `${count(ready.length, "area")} could fill a plan today.`}</h2><p className="sub">A plan needs people close by. An area counts as ready with {LOCAL_READY} communes in use in the last month, which is a starting guess until Local has run somewhere.</p></div></section>
      <section className="cols two">
        <Section title="Areas" count={areas.length || ""}><div className="tools"><Choices label="Which areas" value={tab} onPick={setTab} of={[["all", "All"], ["ready", "Enough people", ready.length], ["close", "Getting close", close.length], ["chosen", "Decided", chosen.length]]} /><Search value={query} onChange={setQuery} label="District or town" /></div>
          <div className="card tw"><table className="tb"><thead><tr><th>Area</th><th className="num">Communes</th><th className="num">In use</th><th>Enough people?</th><th>State</th></tr></thead><tbody>{shown.slice(0, 20).map((area) => { const [tone, word] = localState(area); return <tr key={area.district} className="press" onClick={() => setOpen(area)}><th scope="row"><button type="button">{area.district}</button><span className="s">{area.town}</span></th><td className="num">{number(area.communes)}</td><td className="num">{number(area.active)}</td><td className="mt2"><Meter part={area.active / LOCAL_READY} wide /></td><td><State tone={tone}>{word}</State></td></tr>; })}{!shown.length && <tr><td colSpan={5} className="emp">{areas.length ? "No area like that." : "An area appears here once five communes are in the same postcode district."}</td></tr>}</tbody></table></div>{shown.length > 20 && <p className="s ft0">The first 20 of {number(shown.length)}. Search finds the rest.</p>}</Section>
        <div className="stack"><Section title="Before it can open"><div className="card"><ul className="steps">{BEFORE.map((item) => <li key={item}>{item}</li>)}</ul><p className="s mt1">None of these are done. Choosing an area here changes nothing for anybody until they are.</p></div></Section>
          <Section title="In reach today"><div className="card"><Facts of={[["Areas with enough people", number(ready.length)], ["Communes in them", number(ready.reduce((sum, area) => sum + area.communes, 0))], ["People in them", number(ready.reduce((sum, area) => sum + area.people, 0))]]} /></div></Section></div>
      </section>
      {open && <LocalWindow area={open} onClose={() => setOpen(null)} />}
      {me.role !== "owner" && <p className="s ft0">Only an owner can choose areas.</p>}
    </Page>
  );
}

export function LocalWindow({ area, onClose }: { area: LocalArea; onClose: () => void }) {
  const { me } = useSession(), [state, setState] = useState<AreaState>(area.state ?? "watching"), [note, setNote] = useState(area.note ?? ""), { busy, error, run } = useDoing(), short = LOCAL_READY - area.active;
  return (
    <Window title={`Local in ${area.district}`} small={area.town} onClose={onClose}>
      <div className="box"><Facts of={[["Communes", number(area.communes)], ["In use in the last month", number(area.active)], ["People", number(area.people)]]} /><Meter part={area.active / LOCAL_READY} wide /><p className="s">{short > 0 ? `${count(short, "more commune")} in use before a plan is likely to fill.` : "Enough people near each other for a plan to fill."}</p></div>
      {me.role === "owner" ? <><Choices round label="What to do about it" value={state} onPick={setState} of={(Object.keys(STATES) as AreaState[]).map((id): [AreaState, string] => [id, STATES[id][0]])} /><p className="s mt1">{STATES[state][1]}.</p><label className="f">A note for the team<textarea value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></label>{error && <Wrong>{error}</Wrong>}
        <div className="act"><Button main disabled={busy} onClick={() => void run(() => call("set_local_area", { p_district: area.district, p_state: state, p_note: note.trim() }), `${area.district} saved`, onClose)}>Save</Button></div></> : area.note && <p className="mt1">{area.note}</p>}
    </Window>
  );
}
