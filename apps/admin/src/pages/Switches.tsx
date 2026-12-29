import { useState } from "react";
import { day, number } from "../data/format";
import { call, useCall } from "../data/source";
import type { SwitchName, Switches as Found } from "../data/types";
import { Section, Sure, Waiting } from "../ui/kit";
import { Page } from "../ui/Page";

const ALL: { id: SwitchName; name: string; what: string; on: string; off: string; needs?: string }[] = [
  { id: "remind", name: "Remind hosts before their free week ends", what: "An email two days before.", on: "Hosts start getting the reminder two days before their free week ends.", off: "Hosts stop being told their free week is ending." },
  { id: "limits", name: "Hold plans to their limits", what: "How many communes and people each plan covers.", on: "A host who has reached their plan’s limit can’t add more until they change plan. Nobody already in a commune is removed.", off: "Every host can add as many people and communes as they like." },
  { id: "pause", name: "Pause communes that aren’t paid for", what: "Everybody can still look and take their records away.", on: "Communes without a paid plan pause a week from today. The reminder and the limits have to be on first.", off: "Paused communes work again straight away.", needs: "Needs the two above." },
];
export function Switches() {
  const { data: found, error, again } = useCall<Found>("admin_switches"), [asking, setAsking] = useState<SwitchName | null>(null);
  if (!found) return <Page of="switches"><Waiting error={error} again={again} /></Page>;
  const isOn = (id: SwitchName) => (id === "pause" ? found.pauseFrom !== null : found[id]), item = ALL.find((one) => one.id === asking), on = item && isOn(item.id);
  return (
    <Page of="switches">
      <section className="cols two">
        <Section title="Payments"><ul className="card list">{ALL.map((one) => <li className="r" key={one.id}><div className="g"><span className="t" id={`switch-${one.id}`}>{one.name}</span><span className="s">{one.what}{one.id === "pause" && found.pauseFrom ? ` ${Date.parse(found.pauseFrom) > Date.now() ? "Starts" : "Since"} ${day(found.pauseFrom)}.` : one.needs && !(found.remind && found.limits) ? ` ${one.needs}` : ""}</span></div><button type="button" className="sw" role="switch" aria-checked={isOn(one.id)} aria-labelledby={`switch-${one.id}`} onClick={() => setAsking(one.id)} /></li>)}</ul></Section>
        <Section title="Before you press one"><div className="card"><p>Each switch reaches <b>{number(found.hosts)}</b> {found.hosts === 1 ? "host" : "hosts"} today.</p><p className="s mt1">You’re asked why, and that goes in the log with your name.</p></div></Section>
      </section>
      {item && <Sure danger={on} title={`${on ? "Turn off" : "Turn on"} “${item.name}”?`} small={on ? item.off : item.on} ask="Why?" button={on ? "Turn off" : "Turn on"} onClose={() => setAsking(null)} onYes={(why) => call("set_admin_switch", { p_switch: item.id, p_on: !on, p_reason: why })} done={`${on ? "Off" : "On"} for everyone`} />}
    </Page>
  );
}
