import type { Claims, ExtrasBy } from "./itemSplit";
import type { PayLink } from "./payLinks";
import type { ItemLine, ReceiptExtra, ReceiptItems } from "./receiptText";
import type { CurrencyCode } from "./types";
import { firstName } from "./format";
import { GUEST } from "./billItems";

/**
 * The table, from the app's side: one receipt's lines that everyone at the
 * meal ticks from their own phone (apps/table). Whoever paid opens it from
 * "Who had what"; friends without Commune scan the code and use a web page;
 * housemates open it in the app. Off unless EXPO_PUBLIC_TABLE_URL names the
 * table service.
 */
export function tableServer(): string | null {
  const base = process.env.EXPO_PUBLIC_TABLE_URL?.trim().replace(/\/+$/, "");
  return base && /^https?:\/\//.test(base) ? base : null;
}

/** What the table service sends everyone. `members` comes to the host's phone only. */
export type TableState = {
  title: string; day: string; currency: CurrencyCode; host: string; hostId: string;
  payWith: string | null; pay: Record<string, string>;
  lines: ItemLine[]; extras: ReceiptExtra[]; totalMinor: number; extrasBy: ExtrasBy;
  claims: Record<string, string[]>;
  /** `added`: put at the table by whoever paid, and not opened it themselves (yet). */
  people: Array<{ id: string; name: string; member: boolean; paid: boolean; added?: boolean }>;
  lineShares: Array<Record<string, number>>;
  parts: Record<string, { itemsMinor: number; extrasMinor: number }>;
  untaken: number; offByMinor: number; ready: boolean; closed: boolean;
  members?: Record<string, string>;
};
export type Opened = { id: string; seat: string; url: string };

/** The page friends open, and the link that opens the same table in Commune. */
export const appLink = (id: string) => `commune://table/${id}`;
export const liveUrl = (server: string, id: string) => `${server.replace(/^http/, "ws")}/t/${id}/live`;

/**
 * What the app sends to open a table. Only a Monzo, PayPal or Revolut link
 * goes with it (the preferred one first), never bank details: anyone with the
 * link can see the table.
 */
export function tableBody(input: {
  title: string; day: string; currency: CurrencyCode; hostName: string; hostId: string;
  payLinks: PayLink[] | null; items: ReceiptItems; totalMinor: number; extrasBy: ExtrasBy;
}) {
  const links = (input.payLinks ?? []).filter((link) => link.provider !== "bank" && link.handle);
  const pay = links.find((link) => link.preferred) ?? links[0] ?? null;
  return {
    title: input.title.trim().slice(0, 80) || "The bill", day: input.day, currency: input.currency,
    host: { name: firstName(input.hostName) || "Me", member: input.hostId },
    pay: pay ? { provider: pay.provider, handle: pay.handle } : null,
    items: input.items, totalMinor: input.totalMinor, extrasBy: input.extrasBy,
  };
}

/**
 * Who each person at the table is in the app: a housemate by their Commune
 * id, anyone the host added by the id they had on the phone (`added`), and
 * everyone else as a guest by first name, with a number when two share one.
 */
export function appIds(state: TableState, added: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const taken = new Set<string>();
  for (const person of state.people) {
    const known = state.members?.[person.id] ?? added[person.id];
    if (known) { out[person.id] = known; taken.add(known); }
  }
  for (const person of state.people) {
    if (out[person.id]) continue;
    let id = `${GUEST}${person.name}`, n = 2;
    while (taken.has(id)) id = `${GUEST}${person.name} ${n++}`;
    out[person.id] = id; taken.add(id);
  }
  return out;
}

/** The table's ticks as the app's claims. */
export function claimsFrom(state: TableState, ids: Record<string, string>): Claims {
  const claims: Claims = {};
  for (const [line, who] of Object.entries(state.claims)) {
    const mapped = who.map((id) => ids[id]).filter(Boolean);
    if (mapped.length) claims[Number(line)] = mapped;
  }
  return claims;
}

/**
 * What the host changed on the phone, as messages for the table: one `set`
 * per line whose people changed. Anyone on the phone the table doesn't know
 * yet comes back in `missing`, to be added first.
 */
export function changesFor(before: Claims, after: Claims, lineCount: number, ids: Record<string, string>): { sets: Array<{ line: number; who: string[] }>; missing: string[] } {
  const back = Object.fromEntries(Object.entries(ids).map(([tableId, appId]) => [appId, tableId]));
  const sets: Array<{ line: number; who: string[] }> = [];
  const missing = new Set<string>();
  for (let line = 0; line < lineCount; line += 1) {
    const was = before[line] ?? [], now = after[line] ?? [];
    if (was.length === now.length && was.every((id, at) => now[at] === id)) continue;
    const who: string[] = [];
    for (const id of now) { if (back[id]) who.push(back[id]); else missing.add(id); }
    sets.push({ line, who });
  }
  return { sets, missing: [...missing] };
}

/** The same, for a whole list sent again (after a line was split, taken off or added). */
export function claimsFor(claims: Claims, ids: Record<string, string>): Record<number, string[]> {
  const back = Object.fromEntries(Object.entries(ids).map(([tableId, appId]) => [appId, tableId]));
  const out: Record<number, string[]> = {};
  for (const [line, who] of Object.entries(claims)) {
    const mapped = who.map((id) => back[id]).filter(Boolean);
    if (mapped.length) out[Number(line)] = mapped;
  }
  return out;
}

/** Who has joined and how far the table has got, in words for the host. */
export function tableWords(state: TableState): { joined: string; togo: string } {
  const friends = state.people.filter((person) => person.id !== state.hostId && !person.added).map((person) => person.name);
  const joined = !friends.length ? "Nobody has joined yet"
    : friends.length === 1 ? `${friends[0]} has joined`
      : friends.length <= 3 ? `${friends.slice(0, -1).join(", ")} and ${friends[friends.length - 1]} have joined`
        : `${friends.length} people have joined`;
  const togo = state.untaken ? `${state.untaken} ${state.untaken === 1 ? "item" : "items"} to go` : state.offByMinor ? "The items don’t add up to the total yet" : "Everything’s picked";
  return { joined, togo };
}
