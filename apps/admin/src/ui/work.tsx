import { useState, type FormEvent } from "react";
import { due } from "../data/format";
import { KINDS } from "../data/roles";
import { call, changed } from "../data/source";
import { STAGES } from "../data/stages";
import type { Board, Stage, Work } from "../data/types";
import { moveWork, openingOf, useSession } from "../session";
import { Avatar, Button, State, say, type Tone } from "./kit";
import { ago } from "../data/format";

export function When({ work }: { work: Work }) {
  if (work.state === "done") return <State tone="ok">{ago(work.doneAt ?? work.createdAt)}</State>;
  const left = due(work.dueAt), tone: Tone = left?.late ? "re" : left?.soon ? "am" : "";
  return <State tone={tone}>{left ? left.words : ago(work.createdAt)}</State>;
}
export const nameOf = (board: Board | undefined, id: string | null) => board?.people.find((person) => person.id === id)?.name ?? "";

export function WorkRow({ work, board }: { work: Work; board: Board | undefined }) {
  const { show } = useSession(), holder = nameOf(board, work.holder), open = () => show(openingOf(work));
  return <li className="r wk"><button type="button" className="g" onClick={open}><span className="t">{work.title}</span><span className="s"><When work={work} />{work.town && ` · ${work.town}`}</span></button>{holder && <Avatar name={holder} small />}<Button onClick={open} label={`${KINDS[work.kind].does}: ${work.title}`}>{KINDS[work.kind].does}</Button></li>;
}

/** Who has it, where it is, and the team's own notes. The same in every window that belongs to a piece of work. */
export function Holding({ work, board }: { work: Work; board: Board }) {
  const { me } = useSession(), [note, setNote] = useState("");
  // The database finishes these two when the landlord is decided or pays.
  const finishesItself = (work.kind === "landlord" || work.kind === "payment") && work.subject;
  const add = (event: FormEvent) => { event.preventDefault(); if (!note.trim()) return; void call("note_admin_work", { p_work_id: work.id, p_body: note.trim() }).then(() => { setNote(""); changed(); }, (error: Error) => say(error.message)); };
  return (
    <>
      <div className="hold">
        <label>Who has it<select value={work.holder ?? ""} onChange={(event) => { const who = event.target.value || null; void moveWork(work, who ? (work.state === "new" ? "doing" : work.state) : "new", who, who ? `${nameOf(board, who)} has it` : "Nobody has it"); }}>
          <option value="">Nobody yet</option>{board.people.filter((person) => KINDS[work.kind].roles.includes(person.role)).map((person) => <option key={person.id} value={person.id}>{person.name}{person.id === me.id ? " (you)" : ""}</option>)}
        </select></label>
        <label>Where it is<select value={work.state} onChange={(event) => void moveWork(work, event.target.value as Stage, work.holder)}>{STAGES.filter(([id]) => id !== "done" || !finishesItself || work.state === "done").map(([id, name]) => <option key={id} value={id}>{id === "new" ? "Not started" : name}</option>)}</select></label>
      </div>
      <div className="box nt"><h3>Notes for the team</h3>{work.notes.map((item, index) => <p key={index}><b>{item.by.split(" ")[0]}</b> {item.body} <span className="s">{ago(item.at)}</span></p>)}
        <form className="ro" onSubmit={add}><input value={note} maxLength={500} aria-label="Add a note" placeholder="Only the team sees this" onChange={(event) => setNote(event.target.value)} /><Button submit>Add</Button></form></div>
    </>
  );
}
