/**
 * How a payment was made travels in its reference, as the phone app writes it
 * (apps/native/src/lib/reference.ts): "Bank transfer · Rent Oct", "Cash", or
 * just what was typed. The database keeps 80 characters.
 */
export type How = "bank" | "cash" | "other";
export const HOW_LABEL: Record<Exclude<How, "other">, string> = { bank: "Bank transfer", cash: "Cash" };
const LIMIT = 80;
const SEPARATOR = " · ";

const prefixOf = (how: How) => how === "other" ? "" : HOW_LABEL[how];

/** Room left for a typed note once how it was paid is in front. */
export function noteRoom(how: How): number {
  const prefix = prefixOf(how);
  return LIMIT - (prefix ? prefix.length + SEPARATOR.length : 0);
}

export function joinReference(how: How, note: string): string {
  return [prefixOf(how), note.trim().slice(0, noteRoom(how)).trim()].filter(Boolean).join(SEPARATOR);
}
