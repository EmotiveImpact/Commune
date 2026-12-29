import { useEffect, useMemo, useRef, useState } from "react";
import { hostMonth, landlordMonth, open, thisWeek } from "../data/figures";
import { count, number, pounds } from "../data/format";
import { PAGES, sees, type Page } from "../data/roles";
import { findSignals } from "../data/signals";
import { useCall } from "../data/source";
import type { Board, Found, Health, Money, Overview } from "../data/types";
import { openingOf, useBoard, useLocal, useOverview, useSession, useWatch } from "../session";
import { Icon, type IconName } from "./kit";

type Hit = { group: string; name: string; small: string; icon: IconName; run: () => void };

/** A plain answer to a plain question, from what is already on this person's screens. */
export function answerTo(asked: string, known: { overview?: Overview; money?: Money; board?: Board; health?: Health; signals: string[] }): string {
  const words = asked.toLowerCase(), { overview, money, board, health } = known;
  if (words.length < 4 || !overview) return "";
  const town = overview.towns.find((item) => words.includes(item.town.toLowerCase()));
  if (/how much|money|revenue|earn|making/.test(words)) return money ? `${pounds(hostMonth(money) + landlordMonth(money))} a month: ${pounds(hostMonth(money))} from hosts and ${pounds(landlordMonth(money))} from landlords.` : "";
  if (/how many|number of/.test(words)) {
    if (/landlord/.test(words)) return `${count(overview.landlords, "landlord")}, with ${count(overview.homes, "home")}.`;
    if (/trip/.test(words)) return `${count(overview.kinds.trip ?? 0, "trip")} being planned.`;
    if (/people|member/.test(words)) return `${number(town ? town.people : overview.people)} people${town ? ` in ${town.town}` : ""}.`;
    return town ? `${count(town.communes, "commune")} in ${town.town}, ${number(town.weeks[52] ?? 0)} new this week.` : `${count(overview.communes, "commune")}, ${number(thisWeek(overview))} new this week.`;
  }
  if (/who.?s (on|here|online|work)/.test(words) && board) { const here = board.people.filter((person) => person.here); return here.length ? `${here.map((person) => person.name.split(" ")[0]).join(", ")} ${here.length === 1 ? "is" : "are"} here now.` : "Nobody else is here now."; }
  if (/what.?s (new|chang|happen|going)|notic|trend/.test(words) && known.signals.length) return `${known.signals.slice(0, 3).join(". ")}.`;
  if (/wrong|broken|status|down|error/.test(words) && health) return health.errors.length ? `${count(health.errors.length, "different error")} this week. The most common is “${health.errors[0].message}”.` : "Nobody has hit an error this week.";
  return "";
}

export function Palette({ onClose }: { onClose: () => void }) {
  const { me, go, show } = useSession(), box = useRef<HTMLDialogElement>(null), [query, setQuery] = useState(""), [at, setAt] = useState(0), [later, setLater] = useState("");
  const { data: overview } = useOverview(), { data: board } = useBoard(), { data: watch } = useWatch(), { data: local } = useLocal(), { data: money } = useCall<Money>(sees(me.role, "money") ? "admin_money" : null), { data: health } = useCall<Health>(sees(me.role, "systems") ? "admin_health" : null);
  useEffect(() => { const timer = setTimeout(() => setLater(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  const { data: found } = useCall<Found[]>(sees(me.role, "people") && later.length >= 3 && !/\s(is|are|much|many)\s|^(how|what|who)/i.test(later) ? "admin_find_people" : null, { p_query: later });
  useEffect(() => { const dialog = box.current!; if (!dialog.open) dialog.showModal(); return () => dialog.close(); }, []);
  const signals = useMemo(() => (overview && watch ? findSignals(overview, watch, local) : []), [overview, watch, local]), answer = answerTo(query, { overview, money, board, health, signals: signals.map((signal) => signal.title) });
  const hits = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean), has = (text: string) => words.every((word) => text.toLowerCase().includes(word)), all: Hit[] = [];
    if (words.length) {
      for (const work of open(board).filter((item) => has(`${item.title} ${item.detail} ${item.town ?? ""}`)).slice(0, 4)) all.push({ group: "To do", name: work.title, small: work.town ?? "", icon: "work", run: () => { onClose(); show(openingOf(work)); } });
      if (later === query.trim()) for (const person of (found ?? []).slice(0, 5)) all.push({ group: "People", name: person.name, small: person.email, icon: "people", run: () => { onClose(); show({ kind: "person", id: person.id }); } });
      for (const town of (overview?.towns ?? []).filter((item) => has(`${item.town} ${item.country}`)).slice(0, 4)) all.push({ group: "Places", name: town.town, small: count(town.communes, "commune"), icon: "map", run: () => go("map", town.town) });
      for (const area of (overview?.districts ?? []).filter((item) => words.length === 1 && item.district.toLowerCase().startsWith(words[0])).slice(0, 4)) all.push({ group: "Places", name: area.district, small: `${area.town}, ${count(area.communes, "commune")}`, icon: "map", run: () => go("map", area.district) });
      for (const signal of signals.filter((item) => has(`${item.title} ${item.why}`)).slice(0, 3)) all.push({ group: "Noticed early", name: signal.title, small: "", icon: "trends", run: () => go(signal.open?.page ?? "trends", signal.open?.place) });
    }
    for (const page of Object.keys(PAGES) as Page[]) if (sees(me.role, page) && has(`${PAGES[page].name} ${PAGES[page].about}`)) all.push({ group: "Go to", name: PAGES[page].name, small: "", icon: PAGES[page].icon, run: () => go(page) });
    return all.slice(0, 16);
  }, [query, later, found, board, overview, signals, me.role, go, show, onClose]);
  const chosen = Math.min(at, Math.max(0, hits.length - 1));
  return (
    <dialog ref={box} className="k" aria-label="Search" onCancel={(event) => { event.preventDefault(); onClose(); }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="pal"><label className="find bigf"><Icon name="search" /><input autoFocus value={query} autoComplete="off" spellCheck={false} role="combobox" aria-expanded aria-controls="hits" aria-activedescendant={hits.length ? `hit-${chosen}` : undefined} aria-label="Find anyone, go anywhere, ask anything" placeholder={me.role === "owner" ? "Try “Leeds”, “Priya” or “how much are we making”" : "Try “Leeds” or “how many communes”"} onChange={(event) => { setQuery(event.target.value); setAt(0); }}
        onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setAt((chosen + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % Math.max(1, hits.length)); } else if (event.key === "Enter" && hits[chosen]) { event.preventDefault(); hits[chosen].run(); } }} /></label>
        <div aria-live="polite">{answer && <p className="ans">{answer}</p>}</div>
        <ul id="hits" role="listbox">{hits.map((hit, index) => [hit.group !== hits[index - 1]?.group && <li key={`${hit.group}-group`} className="gh" role="presentation">{hit.group}</li>, <li key={`${hit.group} ${hit.name} ${index}`} id={`hit-${index}`} role="option" aria-selected={index === chosen}><button type="button" tabIndex={-1} onClick={hit.run}><Icon name={hit.icon} /><span className="t">{hit.name}</span><span className="s">{hit.small}</span></button></li>])}{!hits.length && !answer && <li className="emp">Nothing matches that.</li>}</ul></div>
    </dialog>
  );
}
