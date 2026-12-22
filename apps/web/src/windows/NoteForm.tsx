import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { commandFailure, UNCERTAIN_RETRY_SAFE } from "../data/commands";
import type { NoteCard } from "../data/household";
import { LIMITS } from "../data/limits";
import { kindInfo, NOTE_KINDS, readNote, writeNote, type NoteDraft, type NoteKind } from "../data/noteKinds";
import { newRequestId } from "../data/requestId";
import { useApp } from "../state";
import { useFormError } from "../ui/components";
import { PillChoice } from "../ui/PillChoice";
import { SheetField, SheetFoot } from "../ui/SheetForm";
import "./NoteEditor.css";

/**
 * Add a note, or edit one (apps/native/app/add-note.tsx). What kind it is
 * comes first, and each kind asks only for its own details.
 */
export function NoteForm({ onSave, initial }: {
  onSave: (card: NoteCard & { id: string; expectedVersion?: number }, requestId: string) => Promise<string>;
  initial?: NoteCard & { id: string; version?: number };
}) {
  const { go, closeWindow, notes, personName } = useApp();
  // The version this edit started from. A save replaces only that version.
  const baseVersion = useRef(initial?.version);
  // One id for this form: an add retried after an unconfirmed save returns
  // the note it already added rather than a second copy.
  const requestId = useRef(newRequestId());
  const [conflict, setConflict] = useState(false);
  const latest = initial ? notes[initial.id] : undefined;
  const [draft, setDraft] = useState<NoteDraft>(() => readNote(initial));
  const [saving, setSaving] = useState(false);
  const { error, setError, invalid, message } = useFormError();
  const info = kindInfo(draft.kind);

  const change = (patch: Partial<NoteDraft>) => { setDraft((now) => ({ ...now, ...patch })); if (error) setError(""); };
  const setValue = (label: string, value: string) => change({ values: { ...draft.values, [label]: value } });
  // "Other" is nothing but free details, so it opens with one empty line to fill in.
  const lines: Array<[string, string]> = draft.kind === "other" && !draft.extra.length ? [["", ""]] : draft.extra;
  const setLine = (index: number, part: 0 | 1, value: string) => change({ extra: lines.map((line, at) => at !== index ? line : part === 0 ? [value, line[1]] : [line[0], value]) });

  function pickKind(kind: NoteKind) {
    // A title still as the last kind suggested it follows the new kind.
    const suggested = !draft.title.trim() || draft.title === info.title;
    change({ kind, title: suggested ? kindInfo(kind).title : draft.title });
  }

  async function save() {
    const card = writeNote(draft);
    if ("problem" in card) { setError(card.problem, card.field); return; }
    setSaving(true);
    setError("");
    try {
      const id = await onSave({ ...card, id: initial?.id ?? `draft-${Date.now()}`, expectedVersion: baseVersion.current }, requestId.current);
      go("note", { note: id });
    } catch (cause) {
      const failure = commandFailure(cause, "Could not save the note.");
      // A 409 on an edit means someone saved first; their version is loaded.
      setConflict(failure.conflict);
      setError(!failure.rejected ? UNCERTAIN_RETRY_SAFE
        : /already used for a different/i.test(failure.message)
          ? "An earlier attempt may already have been saved. Close this and check the notes before trying again."
          : failure.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="c-sheet-form note-editor" noValidate onSubmit={(event) => { event.preventDefault(); if (!saving) void save(); }}>
      <PillChoice label="What kind" options={NOTE_KINDS.map((item) => [item.kind, item.pill] as const)} value={draft.kind} onChange={pickKind} />
      <SheetField id="note-title" label="Title" problem={message("note-title")}>
        <input id="note-title" type="text" maxLength={LIMITS.noteTitle} value={draft.title} onChange={(event) => change({ title: event.target.value })} placeholder={info.titleHint} {...invalid("note-title")} />
      </SheetField>
      {info.fields.map((field) => {
        const id = `note-${field.label.toLowerCase().replace(/\W+/g, "-")}`;
        return <SheetField key={field.label} id={id} label={field.name}>
          <input id={id} type={field.type ?? "text"} maxLength={LIMITS.noteDetail} value={draft.values[field.label] ?? ""} placeholder={field.placeholder}
            {...(field.plain ? { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } : {})}
            onChange={(event) => setValue(field.label, event.target.value)} />
          {field.picks ? <PillChoice label={`Common choices for ${field.name.toLowerCase()}`} hideLabel options={field.picks.map((pick) => [pick, pick] as const)}
            value={draft.values[field.label] ?? null} onChange={(pick) => setValue(field.label, pick)} /> : null}
        </SheetField>;
      })}
      <SheetField id="note-body" label={draft.kind === "rules" ? "The rules" : "A note"} optional={draft.kind !== "rules"} problem={message("note-body")}>
        <textarea id="note-body" rows={3} value={draft.body} maxLength={LIMITS.noteBody} onChange={(event) => change({ body: event.target.value })} placeholder={info.bodyHint} {...invalid("note-body")} />
      </SheetField>
      <div className="c-note-details">
        {lines.length ? <div className="c-note-details-lines" role="group" aria-label="More details">
          {lines.map(([label, value], index) => <div className="c-sheet-field" key={index}>
            {index ? null : <span className="c-note-details-label" aria-hidden="true">{draft.kind === "other" ? "Details" : "More details"}</span>}
            <input id={index ? undefined : "note-extra"} aria-label={`Detail ${index + 1}, what it is`} maxLength={LIMITS.noteDetail} value={label} placeholder="Meter" onChange={(event) => setLine(index, 0, event.target.value)} />
            <input aria-label={`Detail ${index + 1}, what it says`} maxLength={LIMITS.noteDetail} value={value} placeholder="Under the stairs" onChange={(event) => setLine(index, 1, event.target.value)} />
          </div>)}
        </div> : null}
        {message("note-extra")}
        {lines.length < 8 ? <button className="r-link c-note-add-detail" type="button" onClick={() => change({ extra: [...lines, ["", ""]] })}>
          <Plus size={15} aria-hidden="true" /> {lines.length ? "Add another detail" : "Add a detail"}</button> : null}
      </div>
      <label className="note-editor-pin">
        <input type="checkbox" checked={draft.pinned} onChange={(event) => change({ pinned: event.target.checked })} />
        <span>Keep it at the top of Notes</span>
      </label>
      {conflict && latest ? (
        <div className="c-note-conflict" role="alert">
          <p>
            {personName(latest.updatedBy, "Someone")} saved a newer version
            {latest.updatedAt ? ` at ${new Date(latest.updatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}:
            “{latest.title}”. Your text is still in this form, unsaved.
          </p>
          <div className="a-field-row">
            <button className="r-btn is-secondary" type="button" disabled={saving} onClick={() => go("note", { note: latest.id })}>Discard mine, see theirs</button>
            <button className="r-btn is-primary" type="button" disabled={saving} onClick={() => {
              // Their version stays in the note's history; this saves yours on top.
              baseVersion.current = latest.version;
              setConflict(false);
              setError("");
              void save();
            }}>Save mine over theirs</button>
          </div>
        </div>
      ) : message()}
      <SheetFoot label={initial ? "Save note" : "Add note"} busy={saving} onCancel={() => initial ? go("note", { note: initial.id }) : closeWindow()} />
    </form>
  );
}
