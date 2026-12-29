import { useEffect, useState, type DragEvent, type FormEvent } from "react";
import { byNeed, isLate, open } from "../data/figures";
import { count } from "../data/format";
import { KINDS } from "../data/roles";
import { call } from "../data/source";
import { STAGES } from "../data/stages";
import type { Board, Stage, Work, WorkKind } from "../data/types";
import { places } from "../map/places";
import { moveWork, openingOf, useBoard, useSession } from "../session";
import { Avatar, Button, Choices, Icon, say, useDoing, Waiting, Window, Wrong } from "../ui/kit";
import { Page } from "../ui/Page";
import { nameOf, When } from "../ui/work";

/** B at full strength: every piece of work, by stage and by person, to drag, press or drive from the keyboard. */
export function WorkPage() {
  const { me, show } = useSession(), { data: board, error, again } = useBoard();
  const [kind, setKind] = useState<WorkKind | "all">("all"), [who, setWho] = useState("all"), [list, setList] = useState(false), [adding, setAdding] = useState(false), [current, setCurrent] = useState<string | null>(null), [picked, setPicked] = useState<string[]>([]), [over, setOver] = useState("");
  const kinds = (Object.keys(KINDS) as WorkKind[]).filter((item) => KINDS[item].roles.includes(me.role)), waiting = open(board), late = waiting.filter(isLate).length, nobody = waiting.filter((item) => !item.holder).length;
  const shown = (board?.work ?? []).filter((item) => (kind === "all" || item.kind === kind) && (who === "all" || (item.holder ?? "") === who)).sort(byNeed);
  const ordered = list ? shown : STAGES.flatMap(([stage]) => shown.filter((item) => item.state === stage)), items = picked.map((id) => shown.find((item) => item.id === id)).filter((item) => item !== undefined);
  const finish = (item: Work) => void moveWork(item, "done", item.holder ?? me.id, "Done"), take = (item: Work) => void moveWork(item, item.state === "new" ? "doing" : item.state, me.id, "It’s yours");

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || (event.target as HTMLElement).closest?.("input,select,textarea,dialog") || document.querySelector("dialog[open]") || !ordered.length) return;
      const key = event.key.toLowerCase(), at = ordered.findIndex((item) => item.id === current), item = ordered[at];
      if (key === "j" || key === "k") { const next = ordered[Math.max(0, Math.min(ordered.length - 1, at < 0 ? 0 : at + (key === "j" ? 1 : -1)))]; setCurrent(next.id); document.querySelector(`[data-work="${next.id}"]`)?.scrollIntoView({ block: "nearest" }); }
      else if (!item) return;
      else if (key === "enter" && !(event.target as HTMLElement).closest("button,a")) show(openingOf(item));
      else if (key === "m") take(item);
      else if (key === "e" && item.state !== "done") finish(item);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });

  const drop = (event: DragEvent, to: { stage?: Stage; person?: string }) => {
    event.preventDefault();
    setOver("");
    const item = board?.work.find((one) => one.id === event.dataTransfer.getData("text/plain"));
    if (!item) return;
    if (to.stage && to.stage !== item.state) void moveWork(item, to.stage, to.stage === "new" ? null : item.holder ?? me.id);
    if (to.person !== undefined && to.person !== (item.holder ?? "")) void moveWork(item, to.person ? (item.state === "new" ? "doing" : item.state) : "new", to.person || null, to.person ? `${nameOf(board, to.person)} has it` : "Nobody has it");
  };
  const target = (id: string, to: { stage?: Stage; person?: string }) => ({ onDragOver: (event: DragEvent) => { event.preventDefault(); if (over !== id) setOver(id); }, onDragLeave: () => setOver(""), onDrop: (event: DragEvent) => drop(event, to) });
  const together = async (what: (item: Work) => Promise<unknown>, words: string) => { let done = 0; for (const item of items) try { await what(item); done += 1; } catch (problem) { say((problem as Error).message); } setPicked([]); again(); if (done) say(`${count(done, "thing")} ${words}`); };
  const move = (item: Work, state: Stage, holder: string | null) => call("move_admin_work", { p_work_id: item.id, p_state: state, p_holder: holder, p_expected_version: item.version });

  return (
    <Page of="work" about={`${count(waiting.length, "thing")} open, ${late} late, ${nobody} with nobody.`} buttons={(me.role === "owner" || me.role === "support") && <Button onClick={() => setAdding(true)}><Icon name="plus" />Add something</Button>}>
      {!board ? <Waiting error={error} again={again} /> : <>
        <div className="tools"><Choices label="Which work" value={kind} onPick={setKind} of={[["all", "Everything"], ...kinds.map((item): [WorkKind, string, number] => [item, KINDS[item].name, waiting.filter((work) => work.kind === item).length])]} />
          <div className="seg two-way" role="group" aria-label="How to see it"><button type="button" aria-pressed={!list} onClick={() => setList(false)}>Board</button><button type="button" aria-pressed={list} onClick={() => setList(true)}>List</button></div></div>
        <div className="crew"><button type="button" className="pp" aria-pressed={who === "all"} onClick={() => setWho("all")}>Everyone</button><button type="button" className={`pp${over === "nobody" ? " ov" : ""}`} aria-pressed={who === ""} onClick={() => setWho(who === "" ? "all" : "")} {...target("nobody", { person: "" })}>Nobody <b>{nobody || ""}</b></button>
          {board.people.filter((person) => person.role !== "viewer").map((person) => <button type="button" key={person.id} className={`pp${over === person.id ? " ov" : ""}`} aria-pressed={who === person.id} onClick={() => setWho(who === person.id ? "all" : person.id)} {...target(person.id, { person: person.id })}><Avatar name={person.name} small here={!!person.here} /><span>{person.name.split(" ")[0]}</span><b>{waiting.filter((item) => item.holder === person.id).length || ""}</b></button>)}</div>
        {list ? <WorkList work={shown} board={board} current={current} picked={picked} onPick={setPicked} /> : <section className="board">{STAGES.map(([stage, name]) => { const here = shown.filter((item) => item.state === stage); return (
          <div key={stage} className={`col${over === stage ? " ov" : ""}`} {...target(stage, { stage })}><div className="sec"><h2>{name}</h2><span className="n">{here.length || ""}</span></div><div className="cs">{here.map((item) => <Card key={item.id} work={item} board={board} current={item.id === current} onTake={() => take(item)} />)}{!here.length && <p className="cE">{stage === "new" ? "All taken" : "Empty"}</p>}</div></div>); })}</section>}
        {items.length > 0 && <div className="bulk" role="region" aria-label="What to do with the ones you ticked"><b>{count(items.length, "thing")} ticked</b><Button onClick={() => void together((item) => move(item, item.state === "new" ? "doing" : item.state, me.id), "are yours")}>Take them</Button><Button onClick={() => void together((item) => move(item, "waiting", item.holder ?? me.id), "waiting on them")}>Waiting on them</Button><Button main onClick={() => void together((item) => move(item, "done", item.holder ?? me.id), "done")}>Done</Button></div>}
        <p className="s keys">{list ? "" : "Drag a card to a column or a person, or use the keyboard: "}<kbd>J</kbd> and <kbd>K</kbd> to go up and down, <kbd>Enter</kbd> to open, <kbd>M</kbd> to take it yourself, <kbd>E</kbd> when it’s done.</p>
      </>}
      {adding && board && <Add board={board} onClose={() => setAdding(false)} />}
    </Page>
  );
}

function Card({ work, board, current, onTake }: { work: Work; board: Board; current: boolean; onTake: () => void }) {
  const { show } = useSession(), [moving, setMoving] = useState(false), holder = nameOf(board, work.holder);
  return (
    <article className={`wc${current ? " cur" : ""}${moving ? " dg0" : ""}`} data-work={work.id} draggable onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", work.id); requestAnimationFrame(() => setMoving(true)); }} onDragEnd={() => setMoving(false)}>
      <button type="button" className="wt" onClick={() => show(openingOf(work))}><span className="s kd"><Icon name={KINDS[work.kind].icon} />{KINDS[work.kind].name}{work.town && `, ${work.town}`}</span><span className="t">{work.title}</span><span className="s clip">{work.detail}</span></button>
      <div className="wf"><When work={work} />{holder ? <Avatar name={holder} small /> : work.state !== "done" && <Button small onClick={onTake}>Take it</Button>}</div>
    </article>
  );
}
function WorkList({ work, board, current, picked, onPick }: { work: Work[]; board: Board; current: string | null; picked: string[]; onPick: (ids: string[]) => void }) {
  const { show } = useSession(), can = work.filter((item) => item.state !== "done");
  return (
    <div className="card tw"><table className="tb"><thead><tr><th><input type="checkbox" aria-label="Tick all of them" checked={can.length > 0 && picked.length === can.length} onChange={(event) => onPick(event.target.checked ? can.map((item) => item.id) : [])} /></th><th>What</th><th>Kind</th><th>Where</th><th>Who has it</th><th>Stage</th><th>When</th></tr></thead>
      <tbody>{work.map((item) => <tr key={item.id} data-work={item.id} className={item.id === current ? "cur" : ""}><td><input type="checkbox" disabled={item.state === "done"} aria-label={`Tick ${item.title}`} checked={picked.includes(item.id)} onChange={(event) => onPick(event.target.checked ? [...picked, item.id] : picked.filter((id) => id !== item.id))} /></td><th scope="row"><button type="button" onClick={() => show(openingOf(item))}>{item.title}</button><span className="s clip">{item.detail}</span></th><td>{KINDS[item.kind].name}</td><td>{item.town ?? ""}</td><td>{nameOf(board, item.holder) || <span className="s">Nobody</span>}</td><td>{STAGES.find(([id]) => id === item.state)![1]}</td><td><When work={item} /></td></tr>)}
        {!work.length && <tr><td colSpan={7} className="emp">Nothing here.</td></tr>}</tbody></table></div>
  );
}
function Add({ board, onClose }: { board: Board; onClose: () => void }) {
  const [title, setTitle] = useState(""), [detail, setDetail] = useState(""), [town, setTown] = useState(""), [holder, setHolder] = useState(""), [request] = useState(() => crypto.randomUUID()), { busy, error, setError, run } = useDoing();
  const send = (event: FormEvent) => { event.preventDefault(); if (title.trim().length < 3) { setError("Say what needs doing."); return; } void run(() => call("add_admin_work", { p_title: title.trim(), p_detail: detail.trim(), p_town: town || null, p_holder: holder || null, p_request_id: request }), "Added", onClose); };
  return (
    <Window title="Add something to the board" small="For things that came by email, by phone or in person." onClose={onClose}><form onSubmit={send}>
      <label className="f">What needs doing?<input value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} /></label><label className="f">Anything else to know?<textarea value={detail} maxLength={500} onChange={(event) => setDetail(event.target.value)} /></label>
      <div className="two"><label className="f">Town<select value={town} onChange={(event) => setTown(event.target.value)}><option value="">None</option>{Object.keys(places).sort().map((name) => <option key={name}>{name}</option>)}</select></label><label className="f">Who has it<select value={holder} onChange={(event) => setHolder(event.target.value)}><option value="">Nobody yet</option>{board.people.filter((person) => KINDS.other.roles.includes(person.role)).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label></div>
      {error && <Wrong>{error}</Wrong>}<div className="act"><Button onClick={onClose}>Cancel</Button><Button main submit disabled={busy}>Add it</Button></div></form></Window>
  );
}
