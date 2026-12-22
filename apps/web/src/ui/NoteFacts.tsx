import { useState } from "react";
import type { NoteCard } from "../data/household";
import { isHiddenFact, shownFacts, shownLabel } from "../data/notePresentation";
import { cx } from "./cx";
import { showToast } from "./Toast";
import "./NoteFacts.css";

const PHONE = /^\+?[\d ()-]{7,}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A note's details in a label column, as the phone app lists them. Passwords
 * and codes stay hidden until asked for, and copy without being shown; a phone
 * number can be called and an email written to.
 */
export function NoteFacts({ note, limit = Infinity }: { note: NoteCard; limit?: number }) {
  const [shown, setShown] = useState<number[]>([]);
  const facts = shownFacts(note).slice(0, limit);
  if (!facts.length) return null;
  async function copy(index: number, label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast({ text: `Copied ${label.toLowerCase()}.` });
    } catch {
      setShown((now) => [...now, index]);
      showToast({ text: "Select it to copy." });
    }
  }
  return <dl className="c-facts">{facts.map(([label, value], index) => {
    const secret = isHiddenFact(label);
    const open = secret && shown.includes(index);
    const said = `${note.title} ${shownLabel(label).toLowerCase()}`;
    return <div key={`${label}:${index}`}>
      <dt>{shownLabel(label)}</dt>
      <dd className={cx(open && "is-shown")}>{secret && !open ? <span role="img" aria-label="Hidden">••••••••</span> : value}</dd>
      {secret ? <dd className="c-facts-acts">
        <button className="r-link" type="button" aria-pressed={open} aria-label={`${open ? "Hide" : "Show"} ${said}`}
          onClick={() => setShown(open ? shown.filter((item) => item !== index) : [...shown, index])}>{open ? "Hide" : "Show"}</button>
        <button className="r-link" type="button" aria-label={`Copy ${said}`} onClick={() => void copy(index, shownLabel(label), value)}>Copy</button>
      </dd> : PHONE.test(value.trim()) ? <dd className="c-facts-acts"><a className="r-link" href={`tel:${value.replace(/[^\d+]/g, "")}`} aria-label={`Call ${said}`}>Call</a></dd>
        : EMAIL.test(value.trim()) ? <dd className="c-facts-acts"><a className="r-link" href={`mailto:${value.trim()}`} aria-label={`Email ${said}`}>Email</a></dd> : null}
    </div>;
  })}</dl>;
}
