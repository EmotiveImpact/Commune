import { addDays } from "./format";
import type { CurrencyCode } from "./types";

/**
 * Finds the total, the shop and the date in the text read from a receipt
 * photo. The reading itself happens on the phone (Apple's text reader); this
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
};

export const NOTHING_READ: ReceiptReading = { amountMinor: null, amountSure: false, title: null, date: null, category: null, currency: null };

type Piece = { text: string; x0: number; x1: number; y: number; h: number };
type Row = { pieces: Piece[]; text: string; y: number; h: number };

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
  const cos = Math.cos(-tilt), sin = Math.sin(-tilt);
  const level = ([x, y]: [number, number]): [number, number] => [x * cos - y * sin, x * sin + y * cos];
  const pieces = lines.map((line): Piece => {
    const a = level(line.left), b = level(line.right);
    return { text: line.text.trim(), x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y: (a[1] + b[1]) / 2, h: line.height };
  }).sort((a, b) => a.y - b.y);
  const rows: Row[] = [];
  for (const piece of pieces) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(piece.y - row.y) < Math.max(piece.h, row.h) * 0.5) {
      row.pieces.push(piece);
      row.y = row.pieces.reduce((sum, item) => sum + item.y, 0) / row.pieces.length;
      row.h = Math.max(row.h, piece.h);
    } else rows.push({ pieces: [piece], text: "", y: piece.y, h: piece.h });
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
const TIME = /(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?/gi;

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

function amountsIn(text: string): number[] {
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

export function readReceiptText(seen: Seen, options: { today: string; monthFirst?: boolean }): ReceiptReading {
  const rows = rowsOf(seen);
  if (!rows.length) return NOTHING_READ;
  const total = totalOf(rows);
  const shop = shopOf(rows);
  const earliest = addDays(options.today, -366);
  const date = rows.flatMap((row) => datesIn(row.text, !!options.monthFirst)).find((value) => value <= options.today && value >= earliest) ?? null;
  return { amountMinor: total.amountMinor, amountSure: total.sure, title: shop.title, date, category: shop.category, currency: currencyOf(rows) };
}
