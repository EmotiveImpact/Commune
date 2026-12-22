import { addDays } from "./format";
import type { CurrencyCode } from "./types";

/**
 * Finds the total, the shop and the date in the text read from a receipt
 * photo. The reading itself happens on the device (Apple's text reader on an
 * iPhone, Google's ML Kit on Android, PP-OCRv6 in a browser); this
 * file only makes sense of what it saw, so it runs anywhere and is tested
 * against whole receipts in tests/receipt.test.ts.
 */

/** One piece of text the reader found: its words, and the middle of its left and right edges on the photo, in pixels from the top left. */
export type SeenText = { text: string; left: [number, number]; right: [number, number]; height: number };
export type Seen = { width: number; height: number; lines: SeenText[] };

export type ReceiptReading = {
  amountMinor: number | null;
  /** False when no line said "total" and the amount is a best guess. */
  amountSure: boolean;
  title: string | null;
  date: string | null;
  category: string | null;
  /** The money the receipt is printed in, when its signs say so. The amount is never converted. */
  currency: CurrencyCode | null;
  /** Each thing bought, and what was added or taken off at the end, when at least one priced line was found. */
  items: ReceiptItems | null;
};

/**
 * One thing bought. "2 x Fish and chips 31.00" is two lines of 15.50 in one
 * group, so two people can each take one; `unit` counts from 0 within the group.
 */
export type ItemLine = { name: string; minor: number; group: number; unit: number; units: number };
/** Added to the bill or taken off it as a whole: service or a tip, a fee, or a discount (below zero). */
export type ReceiptExtra = { kind: "service" | "fee" | "discount"; name: string; minor: number };
export type ReceiptItems = { lines: ItemLine[]; extras: ReceiptExtra[] };

export const NOTHING_READ: ReceiptReading = { amountMinor: null, amountSure: false, title: null, date: null, category: null, currency: null, items: null };

/** A piece of text with its four corners (top left, top right, bottom right, bottom left), as the browser's reader gives it. */
export type CorneredText = { text: string; corners: [number, number][] };

/** The browser reader's pieces in the shape every reader hands over: the middle of each left and right edge, and the height. */
export function seenFromCorners(width: number, height: number, boxes: CorneredText[]): Seen {
  const middle = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const apart = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const lines = boxes.filter((box) => box.corners.length === 4).map(({ text, corners: [topLeft, topRight, bottomRight, bottomLeft] }) => ({
    text,
    left: middle(topLeft, bottomLeft),
    right: middle(topRight, bottomRight),
    height: (apart(topLeft, bottomLeft) + apart(topRight, bottomRight)) / 2,
  }));
  return { width, height, lines };
}

type Piece = { text: string; x0: number; x1: number; y: number; h: number };
export type Row = { pieces: Piece[]; text: string; y: number; h: number };

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Puts what was read back into the rows a person would see. A label and its
 * price are often read as two separate pieces, and a photo is rarely square
 * on, so the pieces are first turned level by the slope most of them share.
 */
export function rowsOf(seen: Seen): Row[] {
  const lines = seen.lines.filter((line) => line.text.trim() && line.height > 0);
  const slopes = lines.filter((line) => Math.hypot(line.right[0] - line.left[0], line.right[1] - line.left[1]) > line.height * 3)
    .map((line) => Math.atan2(line.right[1] - line.left[1], line.right[0] - line.left[0]));
  const tilt = median(slopes);
  // A reader sometimes boxes several lines as one tall piece; measured by its own height, it would swallow every row it overlaps.
  const most = median(lines.map((line) => line.height)) * 2;
  const tall = (h: number) => (most > 0 ? Math.min(h, most) : h);
  const cos = Math.cos(-tilt), sin = Math.sin(-tilt);
  const level = ([x, y]: [number, number]): [number, number] => [x * cos - y * sin, x * sin + y * cos];
  const pieces = lines.map((line): Piece => {
    const a = level(line.left), b = level(line.right);
    return { text: line.text.trim(), x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: (a[1] + b[1]) / 2, h: line.height };
  }).sort((a, b) => a.y - b.y);
  const rows: Row[] = [];
  for (const piece of pieces) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(piece.y - row.y) < Math.max(tall(piece.h), row.h) * 0.5) {
      row.pieces.push(piece);
      row.y = row.pieces.reduce((sum, item) => sum + item.y, 0) / row.pieces.length;
      row.h = Math.max(row.h, tall(piece.h));
    } else rows.push({ pieces: [piece], text: "", y: piece.y, h: tall(piece.h) });
  }
  for (const row of rows) {
    row.pieces.sort((a, b) => a.x0 - b.x0);
    row.text = row.pieces.map((piece) => piece.text).join(" ");
  }
  return rows;
}

// ---- Dates ----

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const DATE_SHAPES: Array<[RegExp, "dmy" | "ymd" | "dMy" | "Mdy"]> = [
  [/(?<!\d)(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/g, "ymd"],
  [/(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})(?!\d)/g, "dmy"],
  [new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-/]*${MONTH}[\\s\\-/,']*(\\d{4}|\\d{2})(?!\\d)`, "gi"), "dMy"],
  [new RegExp(`\\b${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})(?!\\d)`, "gi"), "Mdy"],
];
// 13:07, 1:07PM, and "07.22 PM" or "Time: 07.22" as some tills print it, which is never a price.
const TIME = /(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\b\.?)?|(?<![\d.,])\d{1,2}\.\d{2}\s?[ap]\.?m\b\.?|(?<=\btime\b\W{0,3})\d{1,2}[.:]\d{2}(?![\d.,])/gi;

function iso(year: number, month: number, day: number): string | null {
  const y = year < 100 ? 2000 + year : year;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(y, month - 1, day, 12);
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The dates a line could mean, likeliest first. 03/04 is the 3rd of April unless the commune counts in dollars. */
function datesIn(text: string, monthFirst: boolean): string[] {
  const found: string[] = [];
  for (const [shape, order] of DATE_SHAPES) {
    for (const match of text.matchAll(shape)) {
      const n = (index: number) => Number(match[index]);
      const named = (index: number) => MONTHS.indexOf(match[index].slice(0, 3).toLowerCase()) + 1;
      const tries = order === "ymd" ? [iso(n(1), n(2), n(3))]
        : order === "dMy" ? [iso(n(3), named(2), n(1))]
        : order === "Mdy" ? [iso(n(3), named(1), n(2))]
        : monthFirst ? [iso(n(3), n(1), n(2)), iso(n(3), n(2), n(1))] : [iso(n(3), n(2), n(1)), iso(n(3), n(1), n(2))];
      for (const value of tries) if (value) found.push(value);
    }
  }
  return found;
}

const withoutDates = (text: string) => DATE_SHAPES.reduce((left, [shape]) => left.replace(shape, " "), text).replace(TIME, " ");

// ---- Amounts ----

// 23.40, £23.40, 23,40, 1,234.50, and "23. 40" as a reader sometimes spaces it. Never part of a longer number, a weight or a percentage.
const AMOUNT = /(?<![\d.,])[£$€]?\s?(\d{1,3}(?:[.,]\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d])(?!\s?(?:%|kg|g|l|ml|lb|oz)\b)(?![.,/]\d)/gi;

export function amountsIn(text: string): number[] {
  const found: number[] = [];
  for (const match of withoutDates(text).matchAll(AMOUNT)) {
    const minor = Number(match[1].replace(/[.,]/g, "")) * 100 + Number(match[2]);
    if (minor > 0 && minor <= 99_999_999) found.push(minor);
  }
  return found;
}

// A reader sometimes sees TOTAL as T0TAL or TOTA1.
const letters = (text: string) => text.toLowerCase().replace(/0/g, "o").replace(/1/g, "l").replace(/\s+/g, " ");

const NOT_THE_TOTAL = /sub\s?-?\s?total|total\s+(savings?|saved|discounts?|items?|qty|quantity|units|points|vat|tax|net|promotions?|reductions?|offers?|number)|(vat|tax|net|savings?|discounts?|points|items?)\s+total|you\s+saved|total\s+excl/;
const STRONG_TOTAL = /total\s+to\s+pay|amount\s+(due|to\s+pay|payable|paid)|balance\s+(due|to\s+pay)|grand\s+total|total\s+(due|amount|payable|paid|charged?|gbp|eur|usd|inc)|\bto\s+pay\b/;
const TOTAL = /\btotal\b/;
const CARD = /\b(visa|mastercard|master\s?card|maestro|amex|american\s+express|debit|credit|card|contactless|apple\s+pay|google\s+pay)\b/;
const NOT_WHAT_WAS_SPENT = /\bchange\b|cash\s?back|\bcash\b|tendered|\brounding\b|\bvat\b|\btax\b|saving|discount|points|balance\s+(remaining|left)/;

type Rank = "strong" | "total" | "card" | "other" | "never";
function rankOf(row: Row): Rank {
  const text = letters(row.text);
  if (NOT_THE_TOTAL.test(text)) return "never";
  if (STRONG_TOTAL.test(text)) return "strong";
  if (TOTAL.test(text)) return "total";
  if (CARD.test(text)) return "card";
  return NOT_WHAT_WAS_SPENT.test(text) ? "never" : "other";
}

function totalOf(rows: Row[]): { amountMinor: number | null; sure: boolean } {
  const ranked = rows.map((row, index) => {
    const rank = rankOf(row);
    let amounts = amountsIn(row.text);
    // "TOTAL" on one line and its price on the next, as narrow receipts print it.
    const next = rows[index + 1];
    if (!amounts.length && (rank === "strong" || rank === "total") && next && next.y - row.y < row.h * 2.5 && rankOf(next) === "other" && !/[a-z]{3}/i.test(next.text)) amounts = amountsIn(next.text);
    // The price sits at the right-hand end of its row.
    return { rank, amount: amounts.length ? amounts[amounts.length - 1] : null };
  });
  const of = (rank: Rank) => ranked.filter((row) => row.rank === rank && row.amount).map((row) => row.amount!);
  const strong = of("strong");
  if (strong.length) return { amountMinor: strong[strong.length - 1], sure: true };
  const totals = of("total"), cards = of("card");
  if (totals.length) {
    // The card line repeats what was charged, so a total it agrees with wins; otherwise the last total printed.
    const charged = [...totals].reverse().find((amount) => cards.includes(amount));
    return { amountMinor: charged ?? totals[totals.length - 1], sure: true };
  }
  if (cards.length) return { amountMinor: Math.max(...cards), sure: true };
  const rest = of("other");
  return rest.length ? { amountMinor: Math.max(...rest), sure: false } : { amountMinor: null, sure: false };
}

// ---- The shop ----

type Known = [pattern: RegExp, name: string, category: string];
// Shops whose receipts are common in shared homes, so the bill gets a tidy name and a category even when the logo can't be read.
const KNOWN: Known[] = [
  [/\btesco\b/, "Tesco", "Groceries"], [/sainsbury/, "Sainsbury’s", "Groceries"], [/\basda\b/, "Asda", "Groceries"],
  [/morrisons/, "Morrisons", "Groceries"], [/\baldi\b/, "Aldi", "Groceries"], [/\blidl\b/, "Lidl", "Groceries"],
  [/waitrose/, "Waitrose", "Groceries"], [/co-?\s?operative|\bco-?op\b/, "Co-op", "Groceries"], [/marks\s*(&|and)\s*spencer|\bm\s?&\s?s\b/, "M&S", "Groceries"],
  [/\biceland\b/, "Iceland", "Groceries"], [/\bocado\b/, "Ocado", "Groceries"], [/\bspar\b/, "Spar", "Groceries"],
  [/\bcostco\b/, "Costco", "Groceries"], [/whole\s?foods/, "Whole Foods", "Groceries"], [/trader\s+joe/, "Trader Joe’s", "Groceries"],
  [/walmart/, "Walmart", "Groceries"], [/\bkroger\b/, "Kroger", "Groceries"], [/carrefour/, "Carrefour", "Groceries"],
  [/\blondis\b/, "Londis", "Groceries"], [/\bbudgens\b/, "Budgens", "Groceries"], [/farmfoods/, "Farmfoods", "Groceries"],
  [/\bikea\b/, "IKEA", "Household"], [/\bb\s?&\s?q\b/, "B&Q", "Household"], [/\bargos\b/, "Argos", "Household"],
  [/\bwilko\b/, "Wilko", "Household"], [/screwfix/, "Screwfix", "Household"], [/homebase/, "Homebase", "Household"],
  [/\bb\s?&\s?m\b/, "B&M", "Household"], [/home\s+bargains/, "Home Bargains", "Household"], [/poundland/, "Poundland", "Household"],
  [/\bdunelm\b/, "Dunelm", "Household"], [/\bwickes\b/, "Wickes", "Household"], [/\bcurrys\b/, "Currys", "Household"],
  [/john\s+lewis/, "John Lewis", "Household"], [/home\s+depot/, "Home Depot", "Household"], [/\bboots\b/, "Boots", "Household"],
  [/superdrug/, "Superdrug", "Household"], [/\bamazon\b/, "Amazon", "Household"], [/\btarget\b/, "Target", "Household"],
  [/nando/, "Nando’s", "Food"], [/mcdonald/, "McDonald’s", "Food"], [/\bkfc\b/, "KFC", "Food"], [/burger\s+king/, "Burger King", "Food"],
  [/domino/, "Domino’s", "Food"], [/pizza\s+hut/, "Pizza Hut", "Food"], [/pizza\s?express/, "PizzaExpress", "Food"], [/\bgreggs\b/, "Greggs", "Food"],
  [/pret\s+a\s+manger|\bpret\b/, "Pret", "Food"], [/\bcosta\b/, "Costa", "Food"], [/starbucks/, "Starbucks", "Food"], [/\bsubway\b/, "Subway", "Food"],
  [/wagamama/, "Wagamama", "Food"], [/deliveroo/, "Deliveroo", "Food"], [/uber\s+eats/, "Uber Eats", "Food"], [/just\s+eat/, "Just Eat", "Food"],
  [/five\s+guys/, "Five Guys", "Food"], [/papa\s+john/, "Papa Johns", "Food"], [/wetherspoon/, "Wetherspoon", "Food"], [/caff[eè]\s+nero/, "Caffè Nero", "Food"],
  [/\buber\b/, "Uber", "Travel"], [/trainline/, "Trainline", "Travel"], [/transport\s+for\s+london|\btfl\b/, "TfL", "Travel"],
  [/\bshell\b/, "Shell", "Travel"], [/\besso\b/, "Esso", "Travel"], [/\btexaco\b/, "Texaco", "Travel"], [/easyjet/, "easyJet", "Travel"],
  [/ryanair/, "Ryanair", "Travel"], [/british\s+airways/, "British Airways", "Travel"], [/airbnb/, "Airbnb", "Travel"], [/national\s+express/, "National Express", "Travel"],
  [/british\s+gas/, "British Gas", "Bills"], [/\bedf\b/, "EDF", "Bills"], [/octopus\s+energy/, "Octopus Energy", "Bills"], [/scottish\s?power/, "ScottishPower", "Bills"],
  [/thames\s+water/, "Thames Water", "Bills"], [/virgin\s+media/, "Virgin Media", "Bills"], [/tv\s+licen[sc]/, "TV Licence", "Bills"], [/council\s+tax/, "Council tax", "Bills"],
];
const KINDS: Array<[RegExp, string]> = [
  [/restaurant|caf[eé]\b|coffee|kitchen|grill|pizza|burger|sushi|\bbar\b|\bpub\b|bakery|boulangerie|patisserie|takeaway|diner|bistro|noodle|curry|kebab/, "Food"],
  [/supermarket|grocer|food\s?store|butcher|off\s?licen[cs]e|convenience/, "Groceries"],
  [/pharmacy|chemist|hardware|\bdiy\b|homeware|furniture/, "Household"],
  [/taxi|parking|petrol|fuel|railway|airlines?|hotel/, "Travel"],
  [/energy|electricity|broadband|water\s+services/, "Bills"],
];

const NOT_A_NAME = /\b(vat|tel|phone|fax|www|http|receipt|invoice|welcome|thank|customer|copy|order|table|served|cashier|till|store\s*(no|number|#)|opening|hours)\b|[@:]|\.co\b|\.com\b|\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b|\b(road|rd|street|st|lane|avenue|ave|drive|way|close|square|park|high\s+st)\b\.?$/i;
const COMPANY_ENDS = /[\s,]+(ltd|limited|plc|llp|inc|uk|stores|supermarkets|group|company|co)\.?$/i;
const SMALL_WORDS = new Set(["and", "of", "the", "at", "on", "in", "for", "to", "du", "de", "des", "la", "le", "del", "di", "da", "et", "y"]);

/** GREEN LANE HARDWARE LTD becomes Green Lane Hardware; initials such as KFC, B&Q and JD stay as printed. */
function tidyName(text: string): string {
  let name = text.replace(/\s+/g, " ").replace(/^[^\p{L}\d]+|[^\p{L}\d.’'!]+$/gu, "").replace(/'/g, "’");
  while (COMPANY_ENDS.test(name) && name.replace(COMPANY_ENDS, "").trim().length > 1) name = name.replace(COMPANY_ENDS, "").trim();
  if (name === name.toUpperCase()) {
    const words = name.split(" ");
    name = words.map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      const capitals = word.replace(/[^A-Z]/g, "").length;
      if (word.includes("&") || (capitals <= 2 && !SMALL_WORDS.has(lower)) || (words.length === 1 && capitals <= 4)) return word;
      return lower.replace(/(^|[-/])(\p{L})/gu, (_, lead: string, letter: string) => lead + letter.toUpperCase());
    }).join(" ");
  }
  return name.slice(0, 40).trim();
}

function shopOf(rows: Row[]): { title: string | null; category: string | null } {
  const whole = letters(rows.map((row) => row.text).join("\n"));
  // The head of the receipt: everything above the first price.
  const firstPrice = rows.findIndex((row) => amountsIn(row.text).length > 0);
  const head = rows.slice(0, firstPrice < 0 ? 6 : Math.min(firstPrice, 6));
  const headText = letters(head.map((row) => row.text).join("\n"));
  const known = KNOWN.find(([pattern]) => pattern.test(headText)) ?? KNOWN.find(([pattern]) => pattern.test(whole));
  if (known) return { title: known[1], category: known[2] };
  const names = head.filter((row) => {
    const text = row.text.trim();
    const wordy = (text.match(/\p{L}/gu) ?? []).length;
    return wordy >= 3 && wordy / text.replace(/\s/g, "").length > 0.6 && !NOT_A_NAME.test(text) && !datesIn(text, false).length;
  });
  if (!names.length) return { title: null, category: KINDS.find(([pattern]) => pattern.test(whole))?.[1] ?? null };
  // The shop's name is usually the biggest print at the top; failing that, the first line.
  const usual = median(names.map((row) => row.h));
  const name = names.find((row) => row.h >= usual * 1.3) ?? names[0];
  const title = tidyName(name.text) || null;
  return { title, category: KINDS.find(([pattern]) => pattern.test(whole))?.[1] ?? null };
}

/**
 * What a receipt says: its total in pence, the shop, the day and a likely
 * category. Anything it can't find is null, and the person types it.
 * A date is kept only when it is in the last year and not in the future.
 */
const MONEY_SIGNS: [CurrencyCode, RegExp][] = [
  ["GBP", /£|\bGBP\b/g], ["EUR", /€|\bEUR\b|\beuros?\b/gi], ["USD", /\$|\bUSD\b/g],
];

/** The money a receipt is printed in: whichever sign it shows most, and nothing when two tie or none shows. */
function currencyOf(rows: Row[]): ReceiptReading["currency"] {
  const text = rows.map((row) => row.text).join("\n");
  const counts = MONEY_SIGNS.map(([code, sign]) => [code, text.match(sign)?.length ?? 0] as const).sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 && counts[0][1] > counts[1][1] ? counts[0][0] : null;
}

type ReadOptions = { today: string; monthFirst?: boolean };

export function readReceiptText(seen: Seen, options: ReadOptions): ReceiptReading {
  return readRows(rowsOf(seen), options);
}

function readRows(read: Row[], options: ReadOptions): ReceiptReading {
  if (!read.length) return NOTHING_READ;
  const rows = tidyRows(read);
  const total = totalOf(rows);
  const shop = shopOf(rows);
  const currency = currencyOf(rows);
  // A receipt in dollars writes its dates month first, whatever the commune counts in.
  const monthFirst = !!options.monthFirst || currency === "USD";
  const earliest = addDays(options.today, -366);
  const date = rows.flatMap((row) => datesIn(row.text, monthFirst)).find((value) => value <= options.today && value >= earliest) ?? null;
  return { amountMinor: total.amountMinor, amountSure: total.sure, title: shop.title, date, category: shop.category, currency, items: itemsOf(rows, total.amountMinor) };
}

// "39.0": a price with one figure after the point, as some tills print every price.
const ONE_PLACE = /(?<![\d.,])(\d{1,6}[.,]\d)(?![\d.,%])(?!\s?(?:kg|g|l|ml|lb|oz|cl)\b)/gi;
const ENDS_ONE_PLACE = /(?<![\d.,])\d{1,6}[.,]\d\s*$/;
const ENDS_TWO_PLACES = /\d[.,]\s?\d{2}\s*$/;
// "39:0" at the end of a row: the point read as a colon. A time always has two figures after its colon.
const COLON_PLACE = /(?<![\d.,:])(\d{1,6}):(\d)\s*$/;
// A letter or two printed after a price: the tax code ("8.99 T", "2.50 A", "1.99 F"), never a unit. A reader can take a T for an arrow.
const CODE_AFTER_PRICE = /(\d[.,]\s?\d{1,2})\s?(?:(?!(?:kg|lb|oz|ml|cl|ea|pc|pk|ct|am|pm|g|l)\b)[a-z]{1,2}\b|\*{1,2}|[↑†])\s*$/i;

/**
 * The rows as the rest of the reading wants them: a code after a price
 * dropped, and a receipt that prints every price with one figure after the
 * point ("39.0") read in pence ("39.00"). One-place figures are only read as
 * prices when most priced rows end that way, so "2.5" elsewhere stays a
 * number.
 */
function tidyRows(rows: Row[]): Row[] {
  const coded = rows.map((row) => ({ ...row, text: row.text.replace(CODE_AFTER_PRICE, "$1") }));
  const onePlace = coded.filter((row) => ENDS_ONE_PLACE.test(row.text)).length;
  const twoPlaces = coded.filter((row) => ENDS_TWO_PLACES.test(row.text)).length;
  if (onePlace < 2 || onePlace <= twoPlaces) return coded;
  return coded.map((row) => ({ ...row, text: oneToTwo(row.text.replace(COLON_PLACE, "$1.$2")) }));
}

/** Two places for every one-place figure in a row, leaving its dates and times as they were. */
function oneToTwo(text: string): string {
  const kept: string[] = [];
  const hidden = DATE_SHAPES.reduce((left, [shape]) => left.replace(shape, (found) => `\u0000${kept.push(found) - 1}\u0000`), text)
    .replace(TIME, (found) => `\u0000${kept.push(found) - 1}\u0000`);
  return hidden.replace(ONE_PLACE, (figure) => `${figure}0`).replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]);
}

// ---- A long receipt in parts ----

/**
 * What a long receipt photographed in parts came to. `unjoined` counts the
 * places where two photos had no line in common, so nothing proves that
 * nothing fell between them; the adding-up check is what tells.
 */
export type PartsReading = { reading: ReceiptReading; parts: number; unjoined: number };

/**
 * Reads a receipt photographed in parts, top to bottom, each repeating a
 * line or two of the one before. Every photo is read on its own, at its own
 * size: stacked into one tall picture, the print shrinks below what a reader
 * can see. The parts are then joined where their lines repeat, so a line in
 * two photos counts once, whatever order the photos were taken in.
 */
export function readReceiptParts(parts: Seen[], options: ReadOptions): PartsReading {
  const joined = joinParts(parts.map(rowsOf));
  return { reading: readRows(joined.rows, options), parts: parts.length, unjoined: joined.unjoined };
}

// Enough letters and figures that two rows alike are the same printed line, and not two rules or two blank lines.
const inkOf = (text: string) => letters(text).replace(/[^a-z0-9£$€]/g, "");
const MIN_INK = 4;
// The most rows two photos are expected to share, and how many rows at a photo's edge may be cut in half.
const MOST_SHARED = 12;
const CUT_AT_EDGE = 2;

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(previous[j] + 1, next[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = next;
  }
  return previous[b.length];
}

/** The same printed line read twice: a reader may see a letter or a gap differently each time. */
function sameLine(a: string, b: string): boolean {
  if (a === b) return true;
  const longest = Math.max(a.length, b.length);
  return Math.min(a.length, b.length) >= longest * 0.8 && editDistance(a, b) <= Math.floor(longest * 0.15);
}

/** Where the top of photo b repeats the bottom of photo a: the last shared row in each. */
type Seam = { shared: number; aLast: number; bLast: number; pairs: Array<[Row, Row]> };

function seamOf(a: Row[], b: Row[]): Seam | null {
  const inked = (rows: Row[]) => rows.map((row, index) => ({ row, index, ink: inkOf(row.text) })).filter((entry) => entry.ink.length >= MIN_INK);
  const top = inked(a), bottom = inked(b);
  let best: (Seam & { skipped: number }) | null = null;
  for (let cutA = 0; cutA <= CUT_AT_EDGE; cutA += 1) {
    for (let cutB = 0; cutB <= CUT_AT_EDGE; cutB += 1) {
      for (let shared = Math.min(MOST_SHARED, top.length - cutA, bottom.length - cutB); shared >= 1; shared -= 1) {
        const from = top.length - cutA - shared;
        let alike = true;
        for (let k = 0; k < shared && alike; k += 1) alike = sameLine(top[from + k].ink, bottom[cutB + k].ink);
        if (!alike) continue;
        const skipped = cutA + cutB;
        if (!best || shared > best.shared || (shared === best.shared && skipped < best.skipped)) {
          const pairs: Array<[Row, Row]> = Array.from({ length: shared }, (_, k): [Row, Row] => [top[from + k].row, bottom[cutB + k].row]);
          best = { shared, aLast: top[from + shared - 1].index, bLast: bottom[cutB + shared - 1].index, pairs, skipped };
        }
        break;
      }
    }
  }
  // One shared row proves the join only when it is long enough not to be printed twice by chance.
  if (!best || (best.shared < 2 && inkOf(best.pairs[0][0].text).length < 12)) return null;
  return best;
}

/** Rows moved and scaled so photo after photo reads as one receipt, top to bottom. */
function placed(row: Row, scale: number, shift: number): Row {
  return {
    text: row.text, y: row.y * scale + shift, h: row.h * scale,
    pieces: row.pieces.map((piece) => ({ ...piece, x0: piece.x0 * scale, x1: piece.x1 * scale, y: piece.y * scale + shift, h: piece.h * scale })),
  };
}

/**
 * A photo of a part already photographed: every line of it is in the other
 * photo, but for a line cut in half by its top or bottom edge.
 */
function repeats(part: Row[], other: Row[]): boolean {
  const mine = part.map((row) => inkOf(row.text)).filter((ink) => ink.length >= MIN_INK);
  const theirs = other.map((row) => inkOf(row.text)).filter((ink) => ink.length >= MIN_INK);
  if (!mine.length) return true;
  const usual = [...mine].sort((a, b) => a.length - b.length)[Math.floor(mine.length / 2)].length;
  return mine.every((ink, index) => theirs.some((their) => sameLine(ink, their))
    || ((index === 0 || index === mine.length - 1) && ink.length < usual * 0.6));
}

function joinParts(all: Row[][]): { rows: Row[]; unjoined: number } {
  // The same part photographed twice counts once: the photo that saw more of it is kept.
  const parts: Row[][] = [];
  for (const part of all) {
    const twin = parts.findIndex((kept) => repeats(part, kept) || repeats(kept, part));
    if (twin < 0) parts.push(part);
    else if (part.length > parts[twin].length) parts[twin] = part;
  }
  if (parts.length <= 1) return { rows: parts[0] ?? [], unjoined: 0 };
  const seams = parts.map((a, i) => parts.map((b, j) => (i === j ? null : seamOf(a, b))));
  const left = new Set(parts.map((_, index) => index));
  // Start at a photo no other runs into: the top of the receipt, whichever photo it is.
  const start = () => [...left].find((i) => ![...left].some((j) => j !== i && seams[j][i])) ?? [...left][0];
  const rows: Row[] = [];
  let unjoined = 0;
  let current = start();
  let scale = 1, shift = 0, keptTo = parts[current].length - 1;
  const median = (values: number[]) => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];
  const heightOf = (part: Row[]) => median(part.map((row) => row.h)) || 1;
  for (const row of parts[current]) rows.push(placed(row, scale, shift));
  left.delete(current);
  while (left.size) {
    const next = [...left].filter((j) => seams[current][j]).sort((x, y) => seams[current][y]!.shared - seams[current][x]!.shared)[0];
    if (next !== undefined) {
      const seam = seams[current][next]!;
      // The rows below the seam in the photo before were cut by its edge; the next photo has them whole.
      rows.splice(rows.length - (keptTo - seam.aLast));
      const nextScale = scale * median(seam.pairs.map(([a, b]) => a.h / (b.h || 1)));
      const nextShift = median(seam.pairs.map(([a, b]) => a.y * scale + shift - b.y * nextScale));
      for (const row of parts[next].slice(seam.bLast + 1)) rows.push(placed(row, nextScale, nextShift));
      scale = nextScale; shift = nextShift; keptTo = parts[next].length - 1; current = next;
    } else {
      // Nothing in common: the next photo goes underneath as it is, and the gap is counted.
      unjoined += 1;
      const following = start();
      const last = rows[rows.length - 1];
      const nextScale = (rows.length ? median(rows.slice(-8).map((row) => row.h)) : 1) / heightOf(parts[following]);
      const firstY = parts[following][0]?.y ?? 0;
      const nextShift = (last ? last.y + last.h * 2 : 0) - firstY * nextScale;
      for (const row of parts[following]) rows.push(placed(row, nextScale, nextShift));
      scale = nextScale; shift = nextShift; keptTo = parts[following].length - 1; current = following;
    }
    left.delete(current);
  }
  return { rows, unjoined };
}

// ---- The things bought ----

// Where the list of things ends: the first line that sums them up.
const LIST_ENDS = /sub\s?-?\s?total|\btotal\b|\bbalance\b|amount\s+(due|to\s+pay|payable)|\bto\s+pay\b/;

/** A priced row that starts with "Subtotal" or "Total" as a reader misspells it: "Subtotw", "T0tai". */
function sumsUp(row: Row): boolean {
  const first = letters(row.text).match(/^[^a-z]*([a-z]+(?:\s?-?\s?[a-z]+)?)/)?.[1]?.replace(/[\s-]/g, "") ?? "";
  if (amountsIn(row.text).length === 0) return false;
  return (first.length >= 6 && editDistance(first.slice(0, 8), "subtotal") <= 2) || (first.length === 5 && editDistance(first, "total") <= 1);
}
const SERVICE = /\bservice\b|gratuity|\btips?\b/;
const FEE = /\bdelivery\b|\bfee\b|\bsurcharge\b|\bcarrier\s+bag|\bbag\s+charge|\bcorkage\b|\bcover\s+charge\b/;
// Tax added on top of the prices, as receipts in America, Canada and Australia print it before the total.
const TAX = /\btax\b|\b(gst|hst|pst|qst|vat)\b/;
const DISCOUNT = /discount|\bsavings?\b|\bsaved\b|\bpromo|\bvoucher|\bcoupon|\boffer\b|reduction|\bdeal\b|clubcard\s+price|nectar\s+price|member\s+price|\boff\b/;
// "2 x Fish and chips", "2x Fish", "2 Fish and chips" at the start; "Croissant x4" at the end; "2 @ 1.50" anywhere.
const LEADING_QTY = /^\s*(\d{1,2})\s*[x×*]\s+|^\s*([1-9])\s+(?!(?:pack|pk|pcs|pieces|rolls?|kg|g|l|ml|litres?|for)\b)(?=[a-z])/i;
const TRAILING_QTY = /\s+[x×*]\s?(\d{1,2})\s*$/i;
const AT_QTY = /(?<![\d.,])(\d{1,2})\s?@/;
// A weight and its price a kilo, printed under the thing weighed.
// The reader sometimes misses the @: "0.440 kg £2.10/kg" is the same note.
const WEIGHED = /\d\s?(kg|g|lb|oz)\s?(@|[£$€]?\s?\d{1,6}\s?[.,]\s?\d{2}\s?\/\s?(kg|g|lb|oz)\b)/i;
// A price taken off, printed with a minus before it or after it.
const MINUS = /-\s?[£$€]?\s?\d{1,6}\s?[.,]\s?\d{2}(?!\d)|\d[.,]\s?\d{2}\s?-(?!\d)/;

const hasWords = (text: string) => /[a-zà-ÿ]{2}/i.test(bare(text));

// A price for each kilo or each one, printed beside a weight or a count: never what the line cost.
const UNIT_PRICE = /@?\s?[£$€]?\s?\d{1,6}\s?[.,]\s?\d{2}\s?\/\s?(kg|g|lb|oz|each|ea)\b|@\s?[£$€]?\s?\d{1,6}\s?[.,]\s?\d{2}(?=\s+[£$€]?\s?\d{1,6}\s?[.,]\s?\d{2})/gi;

/** What a line cost: its last price, leaving out a price for each kilo or each one. */
const priceOf = (text: string): number | null => amountsIn(text.replace(UNIT_PRICE, "@ ")).at(-1) ?? null;

/** A line's words without its prices, dates or currency signs. */
const bare = (text: string) => withoutDates(text).replace(UNIT_PRICE, "@ ").replace(AMOUNT, " ").replace(/[£$€]/g, " ").replace(/\s-\s*$/, " ").replace(/\s+/g, " ").trim();

/** How many of the thing a line bought, when it says so plainly; a count at the end only when the price shares out evenly. */
function quantityOf(words: string, priceMinor: number): { qty: number; trailing: boolean } {
  const at = words.match(AT_QTY), lead = words.match(LEADING_QTY);
  const count = Number(at?.[1] ?? lead?.[1] ?? lead?.[2] ?? 0);
  if (count >= 2 && count <= 20) return { qty: count, trailing: false };
  // "Croissant x4" is four croissants, but "Tomatoes x6" may be one pack: only a few, and only when each costs the same.
  const end = Number(words.match(TRAILING_QTY)?.[1] ?? 0);
  if (end >= 2 && end <= 4 && priceMinor % end === 0) return { qty: end, trailing: true };
  return { qty: 1, trailing: false };
}

/**
 * The name of the thing: the words without the quantity, in sentence case when
 * printed in capitals, and always starting with a capital (some readers take
 * the C or S of a typewriter font for a small one).
 */
function itemName(words: string, trailing: boolean): string {
  let name = words.replace(AT_QTY, " ").replace(/@\s*$/, " ").replace(LEADING_QTY, "");
  if (trailing) name = name.replace(TRAILING_QTY, "");
  name = name.replace(/\s+/g, " ").replace(/^[\s\-–*.:]+|[\s\-–*.:@]+$/g, "");
  // "SALMON FILLETS x2" is still a name in capitals: the x of a count doesn't say otherwise.
  const capitals = name.replace(/\b[x×](?=\d)/gi, "").replace(/[^a-z]/gi, "");
  if (capitals.length > 2 && capitals === capitals.toUpperCase()) {
    name = name.split(" ").map((word) => /\d/.test(word) ? word : word.toLowerCase()).join(" ");
  }
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * The things bought, read from the rows above the first line that adds them
 * up, and what the end of the receipt adds or takes off (service, a tip, a
 * fee, a discount) before the total. A discount printed under a thing comes
 * off that thing. Whether it all adds up is for `addsUp` to say.
 *
 * Tax is kept only when the total shows it was added on top ("Subtotal
 * 44.33, State tax 1.26, Total 45.59"): where prices already include it, as
 * in Britain, the line only says how much of the total was tax.
 */
export function itemsOf(rows: Row[], totalMinor: number | null = null): ReceiptItems | null {
  const end = rows.findIndex((row) => (LIST_ENDS.test(letters(row.text)) || sumsUp(row)) && !SERVICE.test(letters(row.text)));
  const listEnd = end < 0 ? rows.length : end;
  type Found = { name: string; minor: number; qty: number };
  const found: Found[] = [];
  const extras: ReceiptExtra[] = [];
  const taxes: ReceiptExtra[] = [];
  const taxOf = (row: Row, minor: number) => {
    if (!TAX.test(letters(row.text)) || SERVICE.test(letters(row.text))) return;
    // "STATE TAX I $1.26" is "State tax".
    const name = itemName(bare(row.text), false).replace(/^(.*?\b(tax|gst|hst|pst|qst|vat))\b.*$/i, "$1");
    taxes.push({ kind: "fee", name: name || "Tax", minor });
  };
  const extraOf = (row: Row, minor: number): ReceiptExtra | null => {
    const text = letters(row.text);
    const name = itemName(bare(row.text), false) || "Extra";
    if (MINUS.test(row.text) || DISCOUNT.test(text)) return { kind: "discount", name, minor: -minor };
    if (SERVICE.test(text)) return { kind: "service", name, minor };
    if (FEE.test(text)) return { kind: "fee", name, minor };
    return null;
  };
  for (let index = 0; index < listEnd; index++) {
    const row = rows[index];
    const minor = priceOf(row.text);
    // A weight or a count with its price each, on the row under the thing: it belongs to that thing.
    if (WEIGHED.test(row.text) && minor === null) continue;
    if (minor === null) {
      // A name with what it cost on the row under it: "BANANAS LOOSE" then "0.415 kg @ £2.10/kg  £0.87", or a price alone.
      const next = rows[index + 1];
      const nextMinor = next && index + 1 < listEnd ? priceOf(next.text) : null;
      if (nextMinor !== null && hasWords(row.text) && rankOf(row) === "other" && (WEIGHED.test(next.text) || !hasWords(next.text) || AT_QTY.test(next.text))) {
        const counted = WEIGHED.test(next.text) ? { qty: 1, trailing: false } : quantityOf(bare(next.text), nextMinor);
        found.push({ name: itemName(bare(row.text), false), minor: nextMinor, qty: counted.qty });
        index++;
      }
      continue;
    }
    if (!hasWords(row.text) || WEIGHED.test(row.text)) continue;
    const extra = extraOf(row, minor);
    if (extra?.kind === "discount" && found.length && !SERVICE.test(letters(row.text))) {
      // Taken off the thing printed just above it.
      const last = found[found.length - 1];
      if (last.minor > minor) { last.minor -= minor; continue; }
    }
    if (extra) { extras.push(extra); continue; }
    if (rankOf(row) !== "other") { taxOf(row, minor); continue; }
    const words = bare(row.text);
    const counted = quantityOf(words, minor);
    const name = itemName(words, counted.trailing);
    if (!name) continue;
    found.push({ name, minor, qty: counted.qty });
  }
  // What the foot of the receipt adds or takes off before the total: "Service 12.5%  11.83", "Discount  -5.00".
  for (let index = listEnd + 1; index < rows.length; index++) {
    const row = rows[index];
    const text = letters(row.text);
    const rank = rankOf(row);
    if (rank === "strong" || rank === "card" || (rank === "total" && !SERVICE.test(text))) break;
    const minor = priceOf(row.text);
    if (minor === null) continue;
    const extra = extraOf(row, minor);
    if (extra) extras.push(extra);
    else taxOf(row, minor);
  }
  if (!found.length) return null;
  const lines: ItemLine[] = [];
  found.forEach((item, group) => {
    const base = Math.floor(item.minor / item.qty), over = item.minor - base * item.qty;
    for (let unit = 0; unit < item.qty; unit++) lines.push({ name: item.name, minor: base + (unit < over ? 1 : 0), group, unit, units: item.qty });
  });
  if (taxes.length && totalMinor !== null) {
    const without = Math.abs(addsUp({ lines, extras }, totalMinor).offByMinor);
    const withTax = Math.abs(addsUp({ lines, extras: [...extras, ...taxes] }, totalMinor).offByMinor);
    if (withTax < without) extras.push(...taxes);
  }
  return { lines, extras };
}

/** Whether the things and the extras come to the total: what each comes to, and how far off it is (0 when it adds up). */
export function addsUp(items: ReceiptItems, totalMinor: number): { itemsMinor: number; extrasMinor: number; offByMinor: number } {
  const itemsMinor = items.lines.reduce((sum, line) => sum + line.minor, 0);
  const extrasMinor = items.extras.reduce((sum, extra) => sum + extra.minor, 0);
  return { itemsMinor, extrasMinor, offByMinor: totalMinor - itemsMinor - extrasMinor };
}
