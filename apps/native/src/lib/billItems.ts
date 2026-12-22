import { itemSplit, type Claims, type ExtrasBy } from "./itemSplit";
import type { ReceiptItems } from "./receiptText";

/**
 * What a bill split by item was made of, kept with the bill on this phone so
 * its page can show who had what: each line with the names of whoever had
 * it, and what the receipt added or took off. Names, not ids, so a guest who
 * isn't on Commune reads the same as a housemate.
 */
export type BillItems = {
  lines: Array<{ name: string; minor: number; who: string[] }>;
  extras: Array<{ name: string; minor: number }>;
  extrasBy: ExtrasBy;
};

export const BILL_ITEMS_STORE = "commune.billItems.v1";

/** Someone at the table who isn't in the commune: kept by first name, and their part sits with whoever paid. */
export const GUEST = "guest:";
export const isGuest = (id: string) => id.startsWith(GUEST);
export const guestId = (name: string) => `${GUEST}${name.trim()}`;
export const guestName = (id: string) => id.slice(GUEST.length);

/** The record to keep, from the list as it was split. `nameOf` gives each person's name. */
export function billItems(items: ReceiptItems, claims: Claims, extrasBy: ExtrasBy, nameOf: (id: string) => string): BillItems {
  return {
    lines: items.lines.map((line, index) => ({ name: line.name, minor: line.minor, who: (claims[index] ?? []).map(nameOf) })),
    extras: items.extras.map((extra) => ({ name: extra.name, minor: extra.minor })),
    extrasBy,
  };
}

/**
 * The shares to record: each person's things and extras, with any guest's
 * part added to whoever paid, since only people in the commune can be on a
 * bill. Null while the split isn't complete.
 */
export function itemShares(items: ReceiptItems, claims: Claims, totalMinor: number, members: string[], guests: string[], payer: string, extrasBy: ExtrasBy) {
  const split = itemSplit(items, claims, totalMinor, [...members, ...guests], extrasBy);
  if (!split.shares) return { split, shares: null };
  const guestsMinor = split.shares.filter((share) => isGuest(share.userId)).reduce((sum, share) => sum + share.amountMinor, 0);
  const own = split.shares.filter((share) => !isGuest(share.userId));
  if (guestsMinor) {
    const payerShare = own.find((share) => share.userId === payer);
    if (payerShare) payerShare.amountMinor += guestsMinor;
    else own.splice(Math.max(0, members.indexOf(payer)), 0, { userId: payer, amountMinor: guestsMinor });
  }
  return { split, shares: own };
}

export type BillItemsList = Record<string, BillItems>;

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const isMinor = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 99_999_999;

/** Reads one record back, or null when it isn't one. */
export function parseBillItems(value: unknown): BillItems | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.lines) || !Array.isArray(record.extras) || record.lines.length > 200 || record.extras.length > 20) return null;
  const lines: BillItems["lines"] = [];
  for (const line of record.lines as Array<Record<string, unknown>>) {
    if (!line || !isText(line.name, 120) || !isMinor(line.minor) || !Array.isArray(line.who) || !line.who.every((name) => isText(name, 80))) return null;
    lines.push({ name: line.name, minor: line.minor, who: line.who as string[] });
  }
  const extras: BillItems["extras"] = [];
  for (const extra of record.extras as Array<Record<string, unknown>>) {
    if (!extra || !isText(extra.name, 120) || !isMinor(extra.minor)) return null;
    extras.push({ name: extra.name, minor: extra.minor });
  }
  return { lines, extras, extrasBy: record.extrasBy === "equally" ? "equally" : "what-they-had" };
}

/** Reads the stored list, keeping only what looks like a record. */
export function parseBillItemsList(raw: string | null): BillItemsList {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return {};
    const out: BillItemsList = {};
    for (const [id, record] of Object.entries(value as Record<string, unknown>)) {
      const parsed = id ? parseBillItems(record) : null;
      if (parsed) out[id] = parsed;
    }
    return out;
  } catch { return {}; }
}
