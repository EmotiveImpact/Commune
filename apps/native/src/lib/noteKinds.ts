import type { Note } from "./types";

/**
 * The kinds of note, the same seven as the web app, each with its own fields.
 * Every field is stored as a labelled fact under the web app's label, so a
 * note written on the phone reads the same on the web, and the other way round.
 */
export type NoteKind = "wifi" | "bins" | "keys" | "contacts" | "emergency" | "rules" | "other";

export type NoteField = {
  /** The fact's label, as the web app writes it. */
  label: string;
  /** What the field is called on the phone. */
  name: string;
  placeholder?: string;
  keyboard?: "default" | "phone-pad" | "email-address";
  /** Typed exactly: no capital letter at the start, no autocorrect (passwords, codes, emails). */
  plain?: boolean;
  /** Short choices that fill the field with one tap. */
  picks?: string[];
};

export const NOTE_KINDS: Array<{ kind: NoteKind; pill: string; title: string; titleHint: string; bodyHint: string; fields: NoteField[] }> = [
  { kind: "wifi", pill: "Wi-Fi", title: "Wi-Fi", titleHint: "Wi-Fi", bodyHint: "Where the router is, or anything guests need to know.",
    fields: [{ label: "Network", name: "Network name", placeholder: "ParkStreet-5G", plain: true }, { label: "Password", name: "Password", placeholder: "On the back of the router", plain: true }] },
  { kind: "bins", pill: "Bins", title: "Bin days", titleHint: "Bin days", bodyHint: "Which bags, which day, where they go.",
    fields: [{ label: "Collection", name: "When they’re collected", placeholder: "Black bags Tuesday" }, { label: "Where", name: "Where they go", placeholder: "Alley behind the kitchen" }] },
  { kind: "keys", pill: "Keys / door", title: "Front door", titleHint: "Front door", bodyHint: "Who has the spare, the last one out locks up.",
    fields: [{ label: "Door code", name: "Door code", placeholder: "4821", plain: true }] },
  { kind: "contacts", pill: "Contacts", title: "", titleHint: "Landlord", bodyHint: "When to contact them, opening hours, anything helpful.",
    fields: [{ label: "Contact name", name: "Person or business", placeholder: "Alex at Riverside Repairs" },
      { label: "Role", name: "What they do", placeholder: "Plumber", picks: ["Landlord", "Letting agent", "Plumber", "Electrician", "Cleaner"] },
      { label: "Phone", name: "Phone", placeholder: "020 7946 0182", keyboard: "phone-pad" },
      { label: "Email", name: "Email", placeholder: "alex@example.com", keyboard: "email-address", plain: true }] },
  { kind: "emergency", pill: "Emergency", title: "", titleHint: "Boiler breaks down", bodyHint: "What to do first, where the stopcock is.",
    fields: [{ label: "Who to call", name: "Who to call", placeholder: "British Gas HomeCare" },
      { label: "Phone", name: "Phone", placeholder: "0333 202 9802", keyboard: "phone-pad" },
      { label: "Email", name: "Email", placeholder: "Optional", keyboard: "email-address", plain: true }] },
  { kind: "rules", pill: "House rules", title: "House rules", titleHint: "House rules", bodyHint: "One rule a line: quiet after 11, shoes off, guests.", fields: [] },
  { kind: "other", pill: "Other", title: "", titleHint: "Spare keys and the meter", bodyHint: "Anything this commune needs to remember.", fields: [] },
];

/** Facts the web app keeps for itself: carried through an edit untouched and never shown as details. */
export const HIDDEN_FACTS = ["Who can see", "This Hub"];

/** Every label a kind writes for itself; anything else on a note is an extra detail. */
const MANAGED = new Set(NOTE_KINDS.flatMap((item) => item.fields.map((field) => field.label)).concat("Detail"));

export function noteKind(pill?: string | null): NoteKind {
  if (!pill) return "other";
  if (pill === "Landlord") return "contacts";
  // The phone's first version called door codes "Codes".
  if (pill === "Codes") return "keys";
  return NOTE_KINDS.find((item) => item.pill === pill)?.kind ?? "other";
}

export function kindInfo(kind: NoteKind) {
  return NOTE_KINDS.find((item) => item.kind === kind)!;
}

export type NoteDraft = {
  kind: NoteKind;
  title: string;
  /** Field values by fact label, kept for every kind so switching back loses nothing. */
  values: Record<string, string>;
  /** Labelled details that aren't one of the kind's own fields. */
  extra: Array<[string, string]>;
  body: string;
};

/** A note as the form edits it. A new note starts as Wi-Fi, the one people look up most. */
export function readNote(note: Note | null): NoteDraft {
  if (!note) return { kind: "wifi", title: kindInfo("wifi").title, values: {}, extra: [], body: "" };
  const kind = noteKind(note.pill);
  const values: Record<string, string> = {};
  const extra: Array<[string, string]> = [];
  for (const [label, value] of note.facts ?? []) {
    if (HIDDEN_FACTS.includes(label)) continue;
    // A Detail line (the web's one free field) is an extra detail here.
    if (MANAGED.has(label) && label !== "Detail" && values[label] === undefined) values[label] = value;
    else extra.push([label, value]);
  }
  if (note.pill === "Landlord" && !values.Role) values.Role = "Landlord";
  return { kind, title: note.title, values, extra, body: note.body ?? note.lede ?? "" };
}

/**
 * What to save. Only the chosen kind's fields are written; the web's own
 * facts (who can see it, pinned) come back as they were.
 */
export function writeNote(draft: NoteDraft, original: Note | null): { title: string; pill: string | null; lede: string | null; body: string | null; facts: Array<[string, string]> } | { error: string } {
  const title = draft.title.trim();
  if (!title) return { error: "Give the note a title." };
  const info = kindInfo(draft.kind);
  const facts: Array<[string, string]> = [];
  for (const field of info.fields) {
    const value = (draft.values[field.label] ?? "").trim();
    if (value) facts.push([field.label, value]);
  }
  const extra = draft.extra.map(([label, value]) => [label.trim(), value.trim()] as [string, string]).filter(([label, value]) => label || value);
  if (extra.some(([label, value]) => !label || !value)) return { error: "Each extra detail needs a label and what it says." };
  facts.push(...extra);
  const body = draft.body.trim();
  if (!body && !facts.length) return { error: draft.kind === "rules" ? "Write down at least one rule." : "Fill in a detail or write a note." };
  facts.push(...(original?.facts ?? []).filter(([label]) => HIDDEN_FACTS.includes(label)));
  return { title, pill: info.pill, lede: body ? body.slice(0, 200) : null, body: body || null, facts };
}

/** Shorter names for a few stored labels, so they fit the label column. */
const SHOWN: Record<string, string> = { "Contact name": "Name", "Role": "Does", "Collection": "Collected", "Where": "Goes", "Who to call": "Call" };
export function shownLabel(label: string): string {
  return SHOWN[label] ?? label;
}

/** A note's details as people read them: the web's own bookkeeping left out. */
export function shownFacts(note: Note): Array<[string, string]> {
  return (note.facts ?? []).filter(([label, value]) => !HIDDEN_FACTS.includes(label) && value);
}

/** House rules written one a line. */
export function ruleLines(text: string): string[] {
  return text.split(/\n+/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim()).filter(Boolean);
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
