import type { NoteCard } from "./household";

export function noteCategory(note: NoteCard): string {
  return note.pill === "Landlord" ? "Contacts" : note.pill;
}

export function isNotePinned(note: NoteCard): boolean {
  return (
    /\bpinned\b/i.test(note.kicker) ||
    note.facts.some(([key, value]) => key === "This Hub" && value === "Pinned")
  );
}

export function setNotePinned(note: NoteCard, pinned: boolean): NoteCard {
  const facts = note.facts.filter(([key]) => key !== "This Hub");
  if (pinned) facts.push(["This Hub", "Pinned"]);
  return { ...note, kicker: pinned ? "Pinned · everyone" : "Everyone", facts };
}

export function isSecretFact(label: string): boolean {
  return /password|passcode|door code|access code|pin code/i.test(label);
}

export function notePreview(note: NoteCard): string {
  if (note.pill === "Wi-Fi")
    return "Network and password. Open to view connection details.";
  if (note.pill === "Keys / door") return "Access details. Open to view.";
  if (noteCategory(note) === "Contacts" || note.pill === "Emergency")
    return "Contact details. Open to view.";
  // A custom/legacy note can also contain access credentials.
  if (note.facts.some(([key]) => isSecretFact(key)))
    return "Shared details. Open to view.";
  return (note.body || note.lede).slice(0, 160);
}

export function matchesNoteSearch(note: NoteCard, query: string): boolean {
  // Never index private facts or a private note's free text into board search.
  return `${note.title} ${noteCategory(note)} ${notePreview(note)}`
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
}

/** Facts Commune keeps for itself, never shown as details. */
const OWN_FACTS = ["Who can see", "This Hub"];
/** Shorter names for a few stored labels, so they fit the label column. */
const SHOWN_LABEL: Record<string, string> = { "Contact name": "Name", Role: "Does", Collection: "Collected", Where: "Goes", "Who to call": "Call" };
export const shownLabel = (label: string) => SHOWN_LABEL[label] ?? label;

/** A note's details as people read them, with Commune's own bookkeeping left out. */
export function shownFacts(note: NoteCard): Array<[string, string]> {
  return note.facts.filter(([label, value]) => value && !OWN_FACTS.includes(label));
}

/** A code of any sort stays hidden until it is asked for. */
export const isHiddenFact = (label: string) => isSecretFact(label) || /\bcode\b/i.test(label);

/** The note's own words, with any password or code repeated in them masked. */
export function shownBody(note: NoteCard): string {
  return note.facts
    .filter(([label, value]) => isHiddenFact(label) && value)
    .reduce((body, [, value]) => body.split(value).join("••••••••"), note.body || note.lede);
}

const wordsIn = (text: string) => text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether the note's words only say again what its title and details already show. */
export function bodyRepeatsFacts(note: NoteCard): boolean {
  const facts = shownFacts(note).filter(([label]) => !isHiddenFact(label));
  if (!facts.length) return false;
  const shown = new Set(wordsIn([note.title, ...facts.flat()].join(" ")));
  return wordsIn(shownBody(note)).every((word) => shown.has(word));
}

/** House rules written one a line. */
export function ruleLines(text: string): string[] {
  return text.split(/\n+/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim()).filter(Boolean);
}
