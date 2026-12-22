import { isNotePinned } from "./notePresentation";
import type { NoteCard } from "./household";

/**
 * The kinds of note and their own fields, the same as the phone app's
 * (apps/native/src/lib/noteKinds.ts). Every field is saved as a labelled
 * fact, so a note written on either reads the same on the other.
 */
export type NoteKind = "wifi" | "bins" | "keys" | "contacts" | "emergency" | "rules" | "other";

export type NoteField = {
  /** The fact's label, as it is saved. */
  label: string;
  /** What the field is called on the form. */
  name: string;
  placeholder?: string;
  type?: "tel" | "email";
  /** Typed exactly: no capital letter, no autocorrect (passwords, codes). */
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
      { label: "Phone", name: "Phone", placeholder: "020 7946 0182", type: "tel" },
      { label: "Email", name: "Email", placeholder: "alex@example.com", type: "email" }] },
  { kind: "emergency", pill: "Emergency", title: "", titleHint: "Boiler breaks down", bodyHint: "What to do first, where the stopcock is.",
    fields: [{ label: "Who to call", name: "Who to call", placeholder: "British Gas HomeCare" },
      { label: "Phone", name: "Phone", placeholder: "0333 202 9802", type: "tel" },
      { label: "Email", name: "Email", placeholder: "Optional", type: "email" }] },
  { kind: "rules", pill: "House rules", title: "House rules", titleHint: "House rules", bodyHint: "One rule a line: quiet after 11, shoes off, guests.", fields: [] },
  { kind: "other", pill: "Other", title: "", titleHint: "Spare keys and the meter", bodyHint: "Anything this commune needs to remember.", fields: [] },
];

/** Kept by the app itself and never shown as details. */
const HIDDEN_FACTS = ["Who can see", "This Hub"];
/** Every label a kind writes for itself; anything else is an extra detail. */
const MANAGED = new Set(NOTE_KINDS.flatMap((item) => item.fields.map((field) => field.label)));

export function kindInfo(kind: NoteKind) {
  return NOTE_KINDS.find((item) => item.kind === kind)!;
}

export function noteKind(pill?: string | null): NoteKind {
  if (pill === "Landlord") return "contacts";
  // The phone's first version called door codes "Codes".
  if (pill === "Codes") return "keys";
  return NOTE_KINDS.find((item) => item.pill === pill)?.kind ?? "other";
}

export type NoteDraft = {
  kind: NoteKind;
  title: string;
  /** Field values by label, kept for every kind so switching back loses nothing. */
  values: Record<string, string>;
  /** Labelled details that aren't one of the kind's own fields. */
  extra: Array<[string, string]>;
  body: string;
  pinned: boolean;
};

/** A note as the form edits it. A new one starts as Wi-Fi, the one people look up most. */
export function readNote(note?: NoteCard): NoteDraft {
  if (!note) return { kind: "wifi", title: kindInfo("wifi").title, values: {}, extra: [], body: "", pinned: false };
  const values: Record<string, string> = {};
  const extra: Array<[string, string]> = [];
  for (const [label, value] of note.facts) {
    if (HIDDEN_FACTS.includes(label)) continue;
    if (MANAGED.has(label) && values[label] === undefined) values[label] = value;
    else extra.push([label, value]);
  }
  if (note.pill === "Landlord" && !values.Role) values.Role = "Landlord";
  return { kind: noteKind(note.pill), title: note.title, values, extra, body: note.body ?? "", pinned: isNotePinned(note) };
}

/** What to save, or what is missing and the field it is about. Only the chosen kind's fields are written. */
export function writeNote(draft: NoteDraft): NoteCard | { problem: string; field: "note-title" | "note-body" | "note-extra" } {
  const title = draft.title.trim();
  if (!title) return { problem: "Give the note a title.", field: "note-title" };
  const info = kindInfo(draft.kind);
  const facts: Array<[string, string]> = [];
  for (const field of info.fields) {
    const value = (draft.values[field.label] ?? "").trim();
    if (value) facts.push([field.label, value]);
  }
  const extra = draft.extra.map(([label, value]) => [label.trim(), value.trim()] as [string, string]).filter(([label, value]) => label || value);
  if (extra.some(([label, value]) => !label || !value)) return { problem: "Each extra detail needs a label and what it says.", field: "note-extra" };
  facts.push(...extra);
  const body = draft.body.trim();
  if (!body && !facts.length) return { problem: draft.kind === "rules" ? "Write down at least one rule." : "Fill in a detail or write a note.", field: "note-body" };
  facts.push(["Who can see", "Everyone in this commune"]);
  if (draft.pinned) facts.push(["This Hub", "Pinned"]);
  return { title, pill: info.pill, kicker: draft.pinned ? "Pinned · everyone" : "Everyone", lede: body.slice(0, 200), body, facts };
}
