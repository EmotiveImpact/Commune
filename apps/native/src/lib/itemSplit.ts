import type { ItemLine, ReceiptExtra, ReceiptItems } from "./receiptText";

/**
 * Splitting a bill by what each person had, from the lines read off its
 * receipt. Who had a line is a list of people; a line two people shared is
 * split between them. What the receipt adds or takes off as a whole (service,
 * a tip, a fee, a discount) is shared by what each person had, or equally
 * between everyone who had something. Every share is in whole pence and the
 * shares always come to the total exactly.
 */

/** Who had each line, by the line's place in the list. A line nobody has taken is missing or empty. */
export type Claims = Record<number, string[]>;
export type ExtrasBy = "what-they-had" | "equally";
export type ItemSplit = {
  /** Set only when every line is taken and the lines and extras come to the total. */
  shares: Array<{ userId: string; amountMinor: number }> | null;
  /** Lines nobody has taken yet. */
  untaken: number;
  /** What the lines and extras come to, less the total: 0 when it adds up. */
  offByMinor: number;
  /** Each person's part, things and extras apart, for anyone who had something. */
  parts: Record<string, { itemsMinor: number; extrasMinor: number }>;
};

/**
 * Shares `amount` (whole pence, may be below zero) out by `weights`, largest
 * remainder first, so the parts always come to `amount` exactly. Ties go to
 * whoever comes first.
 */
export function shareOut(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((total, weight) => total + weight, 0);
  if (!weights.length) return [];
  if (sum <= 0) return shareOut(amount, weights.map(() => 1));
  const sign = amount < 0 ? -1 : 1, whole = Math.abs(amount);
  const exact = weights.map((weight) => (whole * weight) / sum);
  const parts = exact.map(Math.floor);
  let left = whole - parts.reduce((total, part) => total + part, 0);
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) { if (left <= 0) break; parts[index] += 1; left -= 1; }
  return parts.map((part) => part * sign);
}

/**
 * Each person's share of the bill. `order` is everyone who could be on it, in
 * the order the slip shows them; shares come back in that order and only for
 * people who had something.
 */
export function itemSplit(items: ReceiptItems, claims: Claims, totalMinor: number, order: string[], extrasBy: ExtrasBy = "what-they-had"): ItemSplit {
  const had = new Map<string, number>();
  let untaken = 0;
  items.lines.forEach((line, index) => {
    const who = [...new Set(claims[index] ?? [])].filter((userId) => order.includes(userId)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (!who.length) { untaken += 1; return; }
    shareOut(line.minor, who.map(() => 1)).forEach((part, at) => had.set(who[at], (had.get(who[at]) ?? 0) + part));
  });
  const itemsMinor = items.lines.reduce((sum, line) => sum + line.minor, 0);
  const extrasMinor = items.extras.reduce((sum, extra) => sum + extra.minor, 0);
  const offByMinor = itemsMinor + extrasMinor - totalMinor;
  const people = order.filter((userId) => had.has(userId));
  const extraParts = shareOut(extrasMinor, people.map((userId) => extrasBy === "equally" ? 1 : had.get(userId)!));
  const parts: ItemSplit["parts"] = {};
  people.forEach((userId, index) => { parts[userId] = { itemsMinor: had.get(userId)!, extrasMinor: extraParts[index] }; });
  const shares = people.map((userId) => ({ userId, amountMinor: parts[userId].itemsMinor + parts[userId].extrasMinor }));
  const ok = untaken === 0 && offByMinor === 0 && shares.length > 0 && shares.every((share) => share.amountMinor > 0);
  return { shares: ok ? shares : null, untaken, offByMinor, parts };
}

/** Puts groups back in order after a change, so "1 of 2" always reads right. */
function regroup(lines: ItemLine[]): ItemLine[] {
  const out: ItemLine[] = [];
  let group = -1, last: number | null = null;
  for (const line of lines) {
    if (line.group !== last) { group += 1; last = line.group; }
    out.push({ ...line, group });
  }
  const sizes = new Map<number, number>();
  for (const line of out) sizes.set(line.group, (sizes.get(line.group) ?? 0) + 1);
  const seen = new Map<number, number>();
  return out.map((line) => {
    const unit = seen.get(line.group) ?? 0;
    seen.set(line.group, unit + 1);
    return { ...line, unit, units: sizes.get(line.group)! };
  });
}

/**
 * Claims follow their lines when lines move: `from` gives, for each new line,
 * the old line it came from (or null for a new one).
 */
function carry(claims: Claims, from: Array<number | null>): Claims {
  const next: Claims = {};
  from.forEach((old, index) => { if (old !== null && claims[old]?.length) next[index] = [...claims[old]]; });
  return next;
}

/** Changes one line's name or price. Every line of its group takes the name; the price is that line's alone. */
export function editLine(items: ReceiptItems, index: number, change: { name?: string; minor?: number }): ReceiptItems {
  const target = items.lines[index];
  if (!target) return items;
  const lines = items.lines.map((line, at) => ({
    ...line,
    name: change.name !== undefined && line.group === target.group ? change.name : line.name,
    minor: change.minor !== undefined && at === index ? change.minor : line.minor,
  }));
  return { ...items, lines };
}

/** Splits one line into `count` equal lines of one group (the pennies left over go to the first), keeping who had it on the first. */
export function splitLine(items: ReceiptItems, claims: Claims, index: number, count: number): { items: ReceiptItems; claims: Claims } {
  const target = items.lines[index];
  if (!target || count < 2 || count > 20 || target.minor < count) return { items, claims };
  const parts = shareOut(target.minor, Array.from({ length: count }, () => 1));
  const lines: ItemLine[] = [], from: Array<number | null> = [];
  items.lines.forEach((line, at) => {
    if (at !== index) { lines.push(line); from.push(at); return; }
    // A new group of its own, apart from any lines it was already grouped with.
    parts.forEach((minor, unit) => { lines.push({ ...line, minor, group: -1 - index, unit, units: count }); from.push(unit === 0 ? at : null); });
  });
  return { items: { ...items, lines: regroup(lines) }, claims: carry(claims, from) };
}

/** Takes a line off the list (a misread, or something nobody had). */
export function removeLine(items: ReceiptItems, claims: Claims, index: number): { items: ReceiptItems; claims: Claims } {
  if (!items.lines[index]) return { items, claims };
  const from = items.lines.map((_, at) => at).filter((at) => at !== index);
  return { items: { ...items, lines: regroup(items.lines.filter((_, at) => at !== index)) }, claims: carry(claims, from) };
}

/** Adds a line the reader missed, at the end of the things bought. */
export function addLine(items: ReceiptItems, name: string, minor: number): ReceiptItems {
  const group = items.lines.length ? items.lines[items.lines.length - 1].group + 1 : 0;
  return { ...items, lines: [...items.lines, { name, minor, group, unit: 0, units: 1 }] };
}

/** Changes what an extra adds or takes off, or removes it with `minor` null. */
export function editExtra(items: ReceiptItems, index: number, minor: number | null): ReceiptItems {
  const extras: ReceiptExtra[] = minor === null ? items.extras.filter((_, at) => at !== index) : items.extras.map((extra, at) => at === index ? { ...extra, minor } : extra);
  return { ...items, extras };
}

/** Gives a line to these people (an empty list takes everyone off it). */
export function claim(claims: Claims, index: number, userIds: string[]): Claims {
  const next = { ...claims };
  if (userIds.length) next[index] = [...new Set(userIds)]; else delete next[index];
  return next;
}

/** Ticks or unticks one person on a line, as a person picking for themselves does. */
export function toggleClaim(claims: Claims, index: number, userId: string): Claims {
  const who = claims[index] ?? [];
  return claim(claims, index, who.includes(userId) ? who.filter((value) => value !== userId) : [...who, userId]);
}
