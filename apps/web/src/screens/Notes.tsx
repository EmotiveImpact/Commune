import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  Copy,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Wifi,
  X,
} from "lucide-react";
import type { NoteCard } from "../data/household";
import { LIMITS } from "../data/limits";
import { useApp, type AppState } from "../state";
import { NoteHistory } from "../ui/NoteHistory";
import {
  isNotePinned,
  isSecretFact,
  matchesNoteSearch,
  noteCategory,
  ruleLines,
  setNotePinned,
  bodyRepeatsFacts,
  shownBody,
  shownFacts,
} from "../data/notePresentation";
import { Lead } from "../ui/Lead";
import { PageAction } from "../ui/PageAction";
import { useWide } from "../ui/useWide";
import { NoteFacts } from "../ui/NoteFacts";
import { RowButton } from "../ui/rows";
import { cx } from "../ui/cx";
import "./Notes.css";

const TYPE_ICONS = {
  "Wi-Fi": Wifi,
  Bins: Trash2,
  "Keys / door": KeyRound,
  Contacts: Users,
  Emergency: ShieldCheck,
  "House rules": FileText,
};
export function NoteIcon({ type, size = 19 }: { type: string; size?: number }) {
  const Mark = TYPE_ICONS[type as keyof typeof TYPE_ICONS] ?? FileText;
  return <Mark size={size} strokeWidth={1.8} aria-hidden="true" />;
}

export function NotesScreen() {
  const {
    go,
    notes,
    noteKey,
    window: win,
    hubId,
    hub,
  } = useApp();
  const [filter, setFilter] = useState("All notes");
  // The screen's own search text: a note opened over the screen keeps it,
  // and typing re-renders only this screen.
  const [noteSearchQuery, setNoteSearchQuery] = useState("");
  const selected = win === "note" ? notes[noteKey] : undefined;
  const entries = Object.entries(notes).filter(
    ([, note]) =>
      (filter === "All notes" ||
        (filter === "Pinned" ? isNotePinned(note) : noteCategory(note) === filter)) &&
      matchesNoteSearch(note, noteSearchQuery),
  );
  // Pinned notes come first; the rest keep the order they were added in.
  const ordered = [...entries].sort(([, a], [, b]) => Number(isNotePinned(b)) - Number(isNotePinned(a)));
  const filtered = filter !== "All notes" || Boolean(noteSearchQuery.trim());
  const clear = () => {
    setFilter("All notes");
    setNoteSearchQuery("");
  };
  const add = useCallback(() => go("note-new"), [go]);
  const wide = useWide();
  // On a computer the filters are the kinds this commune has, not every kind there is.
  const all = Object.values(notes);
  const kinds = ["All notes", ...(all.some(isNotePinned) ? ["Pinned"] : []), ...new Set([...all.map(noteCategory), ...(["All notes", "Pinned"].includes(filter) ? [] : [filter])])];
  return (
    <div className={`notes-layout${selected ? " is-reading" : ""}`}>
      <div className="notes-board">
        <PageAction label="Add a note" onAdd={add} />
        {wide && !all.length ? <Lead tone="house" over={hub.name} head="Nothing written down yet." sub="Wi-Fi, keys, bin days: write it once and everyone here can find it." />
        : wide ? <Lead tone="house" over={hub.name} head="What are you looking for?"
          sub={<label className="wide-find"><Search size={19} aria-hidden="true" /><input type="search" aria-label="Search notes in this commune"
            placeholder="Wi-Fi, bin days, the boiler…" maxLength={LIMITS.search} value={noteSearchQuery} onChange={(event) => setNoteSearchQuery(event.target.value)} /></label>}>
          <div className="wide-chips" role="group" aria-label="Filter notes">{kinds.map((label) => <button key={label} className={cx("c-pill", filter === label && "is-on")}
            type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
        </Lead> : <div className="notes-toolbar">
          <select
            aria-label="Filter notes"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            {[
              "All notes",
              "Pinned",
              "Wi-Fi",
              "Bins",
              "Keys / door",
              "Contacts",
              "Emergency",
              "House rules",
              "Other",
            ].map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
          <label className="notes-search c-record-filter">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            aria-label="Search notes in this commune"
            placeholder="Filter notes…"
            maxLength={LIMITS.search}
            value={noteSearchQuery}
            onChange={(event) => setNoteSearchQuery(event.target.value)}
          />
          </label>
          <RowButton variant="primary" size="md" onClick={add}><Plus size={16} aria-hidden="true" />Add a note</RowButton>
        </div>}
        {ordered.length ? (
          <ul className="notes-grid" aria-label="Notes">
            {ordered.map(([id, note]) => (
              <NoteTile key={id} id={id} note={note} wide={wide} selected={Boolean(selected && noteKey === id)} go={go} />
            ))}
          </ul>
        ) : wide && !all.length ? null : (
          <div className="r-panel notes-empty">
            {filtered ? <h2>
              {noteSearchQuery.trim()
                ? "No matching notes."
                : filter === "Pinned"
                  ? "No pinned notes."
                  : "No notes of this type."}
            </h2> : null}
            <p>
              {filtered
                ? "Try another filter or search. Your other notes are still here."
                : `Nothing written down in ${hub.name} yet.`}
            </p>
            {filtered ? <RowButton onClick={clear}>Show all notes</RowButton> : null}
          </div>
        )}
        <RowButton size="md" block className="notes-add" onClick={add}><Plus size={16} aria-hidden="true" />Add a note</RowButton>
      </div>
      {selected ? (
        <NoteReader key={`${hubId}:${noteKey}`} note={selected} id={noteKey} />
      ) : null}
    </div>
  );
}

// One note in full, as the phone app shows it. It re-renders when its note
// does, not as someone types in the search above it.
const NoteTile = memo(function NoteTile({ id, note, selected, wide, go }: {
  wide: boolean;
  id: string; note: NoteCard; selected: boolean; go: AppState["go"];
}) {
  const kind = noteCategory(note);
  // On a computer a tile says its details once.
  const body = wide && bodyRepeatsFacts(note) ? "" : shownBody(note);
  const rules = kind === "House rules" ? ruleLines(body) : [];
  return (
    <li className={cx("note-tile", selected && "is-selected")}>
      <div className="note-tile-head">
        {wide ? <i className="wide-note-icon" data-kind={kind}><NoteIcon type={kind} /></i> : null}
        <span>
          {kind !== note.title || isNotePinned(note) ? <small>{kind !== note.title ? kind : ""}
            {isNotePinned(note) ? <Pin size={13} role="img" aria-label="Pinned" /> : null}</small> : null}
          <button className="r-plain" type="button" data-note-id={id} aria-pressed={selected} onClick={() => go("note", { note: id })}>{note.title}</button>
        </span>
        <RowButton aria-label={`Edit ${note.title}`} onClick={() => go("note-edit", { note: id })}><Pencil size={13} aria-hidden="true" />Edit</RowButton>
      </div>
      <NoteFacts note={note} />
      {rules.length > 1 ? <ol>{rules.map((rule, index) => <li key={index}>{rule}</li>)}</ol>
        : body ? <p className={cx(shownFacts(note).length > 0 && "is-muted")}>{body}</p> : null}
    </li>
  );
});

function NoteReader({ note, id }: { note: NoteCard; id: string }) {
  const { closeWindow, go, updateNote } = useApp();
  const panel = useRef<HTMLElement>(null);
  const close = useRef(closeWindow);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pinned = isNotePinned(note);
  useEffect(() => {
    close.current = closeWindow;
  }, [closeWindow]);
  useEffect(() => {
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    panel.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
      }
      // On mobile the reader replaces the screen. Keep keyboard focus there.
      if (
        event.key === "Tab" &&
        globalThis.matchMedia?.("(max-width: 1000px)").matches
      ) {
        const controls = Array.from(
          panel.current?.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ) ?? [],
        ).filter((el) => getComputedStyle(el).display !== "none");
        const first = controls[0],
          last = controls.at(-1);
        if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === panel.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last ||
            document.activeElement === panel.current)
        ) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const card = Array.from(
        document.querySelectorAll<HTMLElement>("[data-note-id]"),
      ).find((element) => element.dataset.noteId === id);
      (opener?.isConnected ? opener : card)?.focus({ preventScroll: true });
    };
  }, [id]);
  async function togglePin() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await updateNote({ ...setNotePinned(note, !pinned), id });
      setNotice(pinned ? "Note unpinned." : "Note pinned on This Hub.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not update the note. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }
  const safeBody = shownBody(note);
  return (
    <aside
      className="note-reader"
      ref={panel}
      tabIndex={-1}
      aria-labelledby="note-reader-title"
    >
      <button className="note-back" onClick={closeWindow}>
        <ChevronLeft size={24} aria-hidden="true" />
        Notes
      </button>
      <div className="note-reader-content">
        <div className="note-reader-top">
          <span>
            <NoteIcon type={noteCategory(note)} />
            <span>{noteCategory(note)}</span>
          </span>
          <button
            className="note-close note-icon-button"
            aria-label="Close note"
            onClick={closeWindow}
          >
            <X size={22} />
          </button>
        </div>
        <h2 id="note-reader-title">{note.title}</h2>
        {pinned ? (
          <p className="note-pin-status">
            <Pin size={18} aria-hidden="true" />
            Pinned on the notes board
          </p>
        ) : null}
        <dl className="note-details">
          {note.facts
            .filter(
              ([label, value]) =>
                value && !["Who can see", "This Hub"].includes(label),
            )
            .map(([label, value], index) => (
              <NoteFact
                key={`${label}:${index}:${value}`}
                label={label}
                value={value}
              />
            ))}
        </dl>
        {safeBody ? (
          <div className="note-body">
            <h3>{note.pill === "Wi-Fi" ? "Connection notes" : "Notes"}</h3>
            <p>{safeBody}</p>
          </div>
        ) : null}
        <div className="note-reader-actions">
          <button
            className="a-btn"
            disabled={saving}
            onClick={() => go("note-edit", { note: id })}
          >
            Edit note
          </button>
          <button
            className="note-text-button"
            disabled={saving}
            onClick={() => void togglePin()}
          >
            {saving ? "Saving…" : pinned ? "Unpin" : "Pin note"}
          </button>
        </div>
        {error ? (
          <p className="a-form-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="note-feedback" role="status">
          {notice}
        </p>
        <NoteHistory noteId={id} />
        <p className="note-visibility">
          <Users size={20} aria-hidden="true" />
          Visible to commune members
        </p>
      </div>
    </aside>
  );
}

function NoteFact({ label, value }: { label: string; value: string }) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const secret = isSecretFact(label);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    setError("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError("Could not copy. Select and copy the text instead.");
    }
  }
  // A list group holds only its term and descriptions, so the buttons and
  // the notes under them sit in descriptions of their own.
  return (
    <div className="note-fact">
      <dt>{label}</dt>
      <dd className="note-fact-value">{secret && !revealed ? "••••••••••" : value}</dd>
      <dd className="note-fact-actions">
        {secret ? (
          <button
            className="note-icon-button"
            aria-label={`${revealed ? "Hide" : "Reveal"} ${label.toLowerCase()}`}
            aria-pressed={revealed}
            onClick={() => setRevealed(!revealed)}
          >
            {revealed ? <EyeOff size={19} /> : <Eye size={19} />}
          </button>
        ) : null}
        <button
          className="note-icon-button"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => void copy()}
        >
          <Copy size={19} />
        </button>
      </dd>
      {secret || copied || error ? (
        <dd className="note-fact-note">
          {secret ? <small>Only reveal when you need it.</small> : null}
          {copied ? <small role="status">{label} copied.</small> : null}
          {error ? <small role="alert">{error}</small> : null}
        </dd>
      ) : null}
    </div>
  );
}
