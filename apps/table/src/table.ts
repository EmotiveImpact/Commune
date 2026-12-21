import { itemSplit, shareOut, type Claims, type ExtrasBy } from "../../native/src/lib/itemSplit";
import { payLinkHref, type PayLink } from "../../native/src/lib/payLinks";
import type { ItemLine, ReceiptExtra, ReceiptItems } from "../../native/src/lib/receiptText";
import type { CurrencyCode } from "../../native/src/lib/types";
import { firstName } from "../../native/src/lib/format";

/**
 * What a table holds, and the rules for changing it. Kept apart from the
 * Worker so it can be tested without one. A table is one receipt's lines and
 * the people ticking them: first names only, no account, no photo.
 */

/** `seat` is the secret a phone keeps to come back as the same person; it is never shown to anyone else. */
export type Person = {
  name: string; member: string | null; paid: boolean; seat: string;
  /** Put at the table by whoever paid. A housemate put there takes the place over when they open the table themselves. */
  added?: boolean;
  /** A guest's email, only if they asked for their share by email. Never shown to anyone, gone when the table is. */
  email?: string;
  /** How many times they have set an address, so the box can't be used to email strangers again and again. */
  emailSets?: number;
  /** When their share went out, and to which address. */
  mailedAt?: number; mailedTo?: string;
  /** True once the one reminder has gone. */
  reminded?: boolean;
};
export type TableData = {
  title: string; day: string; currency: CurrencyCode;
  host: { name: string; member: string };
  /** The host's id at this table. Ids at a table are random, so a housemate's Commune id is never shown on the page. */
  hostId: string;
  pay: PayLink | null;
  items: ReceiptItems; totalMinor: number; extrasBy: ExtrasBy;
  claims: Claims;
  /** Everyone who has joined, by their id at this table, in the order they joined. */
  people: Record<string, Person>;
  order: string[];
  closed: boolean;
  createdAt: number;
  /** When the one reminder goes, and when everything is wiped. Tables made before reminders have neither and are just wiped. */
  remindAt?: number; wipeAt?: number;
  /** The table's own address, for the emails. */
  url?: string;
};

export const LIMITS = { lines: 150, extras: 12, people: 30, name: 30, title: 80, message: 8_000, emailSets: 3, emailsPerTable: 40 };
const CURRENCIES: CurrencyCode[] = ["GBP", "EUR", "USD"];

const text = (value: unknown, max: number): string | null => typeof value === "string" && value.trim() && value.trim().length <= max ? value.trim() : null;
const minor = (value: unknown, below = false): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 99_999_999 && (below || value >= 0) ? value : null;

/** A first name as typed: its first word (or "Jean Phil", as the app reads names), at most 30 letters. */
export function firstNameOf(value: unknown): string | null {
  const name = typeof value === "string" && value.trim() ? firstName(value).slice(0, LIMITS.name) : "";
  return name && !/[<>]/.test(name) ? name : null;
}

function itemsOf(value: unknown): ReceiptItems | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { lines?: unknown; extras?: unknown };
  if (!Array.isArray(raw.lines) || !Array.isArray(raw.extras) || !raw.lines.length || raw.lines.length > LIMITS.lines || raw.extras.length > LIMITS.extras) return null;
  const lines: ItemLine[] = [];
  for (const line of raw.lines as Array<Record<string, unknown>>) {
    const name = typeof line?.name === "string" ? line.name.trim().slice(0, 60) : null;
    const price = minor(line?.minor);
    const group = minor(line?.group), unit = minor(line?.unit), units = minor(line?.units);
    if (name === null || price === null || group === null || unit === null || !units || unit >= units) return null;
    lines.push({ name, minor: price, group, unit, units });
  }
  const extras: ReceiptExtra[] = [];
  for (const extra of raw.extras as Array<Record<string, unknown>>) {
    const name = text(extra?.name, 60), price = minor(extra?.minor, true);
    const kind = extra?.kind === "service" || extra?.kind === "fee" || extra?.kind === "discount" ? extra.kind : null;
    if (!name || price === null || !kind) return null;
    extras.push({ kind, name, minor: price });
  }
  return { lines, extras };
}

function payOf(value: unknown): PayLink | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  // A link only: bank details are never put on a table that strangers can open.
  if (raw.provider !== "monzo" && raw.provider !== "paypal" && raw.provider !== "revolut") return null;
  const handle = text(raw.handle, 60);
  return handle && /^[A-Za-z0-9._-]+$/.test(handle) ? { provider: raw.provider, handle, accountName: null, sortCode: null, accountNumber: null } : null;
}

/** A new table from what the app sends, or why it can't be one. */
export function newTable(body: unknown, now: number, hostSeat: string, newId: () => string): TableData | string {
  if (!body || typeof body !== "object") return "Send the table as JSON.";
  const raw = body as Record<string, unknown>;
  const title = text(raw.title, LIMITS.title);
  const day = typeof raw.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? raw.day : null;
  const currency = CURRENCIES.includes(raw.currency as CurrencyCode) ? raw.currency as CurrencyCode : null;
  const host = raw.host as Record<string, unknown> | undefined;
  const hostName = firstNameOf(host?.name), hostMember = text(host?.member, 80);
  const items = itemsOf(raw.items);
  const total = minor(raw.totalMinor);
  if (!title || !day || !currency || !hostName || !hostMember || !items || !total) return "That isn’t a table: something is missing or too long.";
  const hostId = `m:${newId()}`;
  return {
    title, day, currency, host: { name: hostName, member: hostMember }, hostId, pay: payOf(raw.pay),
    items, totalMinor: total, extrasBy: raw.extrasBy === "equally" ? "equally" : "what-they-had",
    claims: {}, people: { [hostId]: { name: hostName, member: hostMember, paid: false, seat: hostSeat } }, order: [hostId], closed: false, createdAt: now,
  };
}

/**
 * Someone joining: a housemate by their Commune id, anyone else by first
 * name. A phone that has joined before comes back with its seat. Gives their
 * id at the table and the seat to keep.
 */
export function join(table: TableData, who: { name: unknown; member?: unknown; seat?: unknown }, newId: () => string): { id: string; seat: string } | string {
  if (typeof who.seat === "string" && who.seat) {
    const id = table.order.find((key) => table.people[key].seat === who.seat);
    if (id) return { id, seat: who.seat };
  }
  const name = firstNameOf(who.name);
  if (!name) return "Type your first name.";
  const member = text(who.member, 80);
  const there = member ? table.order.find((key) => table.people[key].member === member) : undefined;
  if (there) {
    const person = table.people[there];
    if (!person.added) return "You’ve already joined this table on another phone.";
    delete person.added;
    person.name = name;
    return { id: there, seat: person.seat };
  }
  const id = `${member ? "m" : "g"}:${newId()}`;
  if (table.closed) return "This table has closed.";
  if (table.order.length >= LIMITS.people) return "This table is full.";
  const seat = newId() + newId();
  table.people[id] = { name, member, paid: false, seat };
  table.order.push(id);
  return { id, seat };
}

/** Ticks or unticks a line for one person. False when nothing changed. */
export function tick(table: TableData, id: string, line: unknown, on: unknown): boolean {
  if (table.closed || !table.people[id] || typeof line !== "number" || !Number.isInteger(line) || line < 0 || line >= table.items.lines.length) return false;
  const who = table.claims[line] ?? [];
  const has = who.includes(id);
  const want = typeof on === "boolean" ? on : !has;
  if (want === has) return false;
  const next = want ? [...who, id] : who.filter((value) => value !== id);
  if (next.length) table.claims[line] = next; else delete table.claims[line];
  return true;
}

/** Whoever paid changes the list: lines fixed, a line handed out, the split of the service. Ids not at the table are dropped. */
export function hostSync(table: TableData, body: { items?: unknown; claims?: unknown; totalMinor?: unknown; extrasBy?: unknown }): boolean {
  const items = body.items === undefined ? table.items : itemsOf(body.items);
  const total = body.totalMinor === undefined ? table.totalMinor : minor(body.totalMinor);
  if (!items || !total) return false;
  let claims = table.claims;
  if (body.claims !== undefined) {
    if (!body.claims || typeof body.claims !== "object") return false;
    claims = {};
    for (const [key, value] of Object.entries(body.claims as Record<string, unknown>)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0 || index >= items.lines.length || !Array.isArray(value)) continue;
      const who = [...new Set(value.filter((id): id is string => typeof id === "string" && !!table.people[id]))];
      if (who.length) claims[index] = who;
    }
  }
  table.items = items; table.totalMinor = total; table.claims = claims;
  if (body.extrasBy === "equally" || body.extrasBy === "what-they-had") table.extrasBy = body.extrasBy;
  return true;
}

/** Whoever paid says who had one line, leaving every other line as the table has it. */
export function hostSet(table: TableData, line: unknown, who: unknown): boolean {
  if (typeof line !== "number" || !Number.isInteger(line) || line < 0 || line >= table.items.lines.length || !Array.isArray(who)) return false;
  const next = [...new Set(who.filter((id): id is string => typeof id === "string" && !!table.people[id]))];
  const before = table.claims[line] ?? [];
  if (next.length === before.length && next.every((id, at) => before[at] === id)) return false;
  if (next.length) table.claims[line] = next; else delete table.claims[line];
  return true;
}

/** Adds someone at the table who has no phone with them (or hasn't opened it yet), as the host types their name; a housemate by their Commune id too. */
export function hostAddGuest(table: TableData, name: unknown, newId: () => string, member?: unknown): string | null {
  const result = join(table, { name, member, seat: null }, newId);
  if (typeof result === "string") return null;
  table.people[result.id].added = true;
  return result.id;
}

/** "I've paid": a guest says they've paid whoever paid. */
export function markPaid(table: TableData, id: string, paid: unknown): boolean {
  const person = table.people[id];
  if (!person || id === table.hostId || typeof paid !== "boolean" || person.paid === paid) return false;
  person.paid = paid;
  return true;
}

/** For the host's phone only: which ids at the table are which housemates, so ticks become shares in Commune. */
export function members(table: TableData): Record<string, string> {
  return Object.fromEntries(table.order.filter((id) => table.people[id].member).map((id) => [id, table.people[id].member as string]));
}

/** What everyone at the table sees: the list, who has what, each person's part, and how each guest can pay. */
export function view(table: TableData) {
  const split = itemSplit(table.items, table.claims, table.totalMinor, table.order, table.extrasBy);
  const pay: Record<string, string> = {};
  // A link only once everything is picked: until then a part can still go down, and nobody should pay too much.
  if (table.pay && split.shares) {
    for (const id of table.order) {
      const part = split.parts[id];
      const link = part && !table.people[id].member ? payLinkHref(table.pay, part.itemsMinor + part.extrasMinor, table.currency, table.title) : null;
      if (link) pay[id] = link.href;
    }
  }
  return {
    title: table.title, day: table.day, currency: table.currency, host: table.host.name, hostId: table.hostId,
    payWith: table.pay?.provider ?? null, pay,
    lines: table.items.lines, extras: table.items.extras, totalMinor: table.totalMinor, extrasBy: table.extrasBy,
    claims: table.claims,
    people: table.order.map((id) => ({ id, name: table.people[id].name, member: !!table.people[id].member, paid: table.people[id].paid, added: !!table.people[id].added })),
    // Each person's part of each line, to the penny, as the split shares it.
    lineShares: table.items.lines.map((line, index) => {
      const who = [...new Set(table.claims[index] ?? [])].filter((id) => table.order.includes(id)).sort((a, b) => table.order.indexOf(a) - table.order.indexOf(b));
      const parts = shareOut(line.minor, who.map(() => 1));
      return Object.fromEntries(who.map((id, at) => [id, parts[at]]));
    }),
    parts: split.parts, untaken: split.untaken, offByMinor: split.offByMinor, ready: !!split.shares,
    closed: table.closed,
  };
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[A-Za-z]{2,}$/;

/** An address as typed, tidied, or null when it can't be one. */
export function emailOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/** "kofi@gmail.com" as "k•••@gmail.com", so the page can say where it went without showing it to whoever holds the phone next. */
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
}

/**
 * A guest asks for their share by email (or, with an empty value, changes
 * their mind). Only guests: whoever paid and housemates have Commune. Says why
 * not, or gives the masked address.
 */
export function setEmail(table: TableData, id: string, value: unknown): { to: string | null } | string {
  const person = table.people[id];
  if (!person || id === table.hostId || person.member) return "Only guests can get their share by email.";
  if (value === "" || value === null) { delete person.email; return { to: null }; }
  const email = emailOf(value);
  if (!email) return "That doesn’t look like an email address.";
  if (email === person.email) return { to: maskEmail(email) };
  if ((person.emailSets ?? 0) >= LIMITS.emailSets) return "You’ve changed your email too many times for this table.";
  const mailed = table.order.filter((key) => table.people[key].mailedTo).length;
  if (mailed >= LIMITS.emailsPerTable) return "This table can’t send any more emails.";
  person.email = email;
  person.emailSets = (person.emailSets ?? 0) + 1;
  return { to: maskEmail(email) };
}

export type Mail = { id: string; kind: "share" | "reminder"; to: string; name: string; amountMinor: number; payHref: string | null; lines: Array<{ name: string; minor: number; shared: boolean }>; extrasMinor: number };

function mailFor(table: TableData, state: ReturnType<typeof view>, id: string, kind: Mail["kind"]): Mail | null {
  const person = table.people[id];
  const part = state.parts[id];
  const amount = part ? part.itemsMinor + part.extrasMinor : 0;
  if (!person.email || amount <= 0) return null;
  const lines = state.lines.flatMap((line, index) => {
    const who = state.claims[index] ?? [];
    return who.includes(id) ? [{ name: line.name || "Something else", minor: state.lineShares[index][id] ?? 0, shared: who.length > 1 }] : [];
  });
  return { id, kind, to: person.email, name: person.name, amountMinor: amount, payHref: state.pay[id] ?? null, lines, extrasMinor: part?.extrasMinor ?? 0 };
}

/**
 * Shares to email now: guests who gave an address, once everything is picked
 * and they owe something, and haven't said they've paid. A new address after
 * the share went gets it again.
 */
export function sharesDue(table: TableData): Mail[] {
  const state = view(table);
  if (!state.ready) return [];
  return table.order.flatMap((id) => {
    const person = table.people[id];
    if (!person.email || person.paid || person.mailedTo === person.email) return [];
    const mail = mailFor(table, state, id, "share");
    return mail ? [mail] : [];
  });
}

/** The one reminder: guests whose share went out a while ago and who still haven't said they've paid. */
export function remindersDue(table: TableData, now: number, gapMs: number): Mail[] {
  const state = view(table);
  if (!state.ready) return [];
  return table.order.flatMap((id) => {
    const person = table.people[id];
    if (!person.email || person.paid || person.reminded || person.mailedTo !== person.email || !person.mailedAt || now - person.mailedAt < gapMs) return [];
    const mail = mailFor(table, state, id, "reminder");
    return mail ? [mail] : [];
  });
}

/** Notes a mail as sent. */
export function mailed(table: TableData, mail: Mail, now: number) {
  const person = table.people[mail.id];
  if (!person) return;
  if (mail.kind === "share") { person.mailedAt = now; person.mailedTo = mail.to; }
  else person.reminded = true;
}
