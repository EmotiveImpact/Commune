import { formatDay } from "@commune/core";
import { addDays, dateFromIso, isoFromDate } from "./operations";
import { FORMER_MEMBER, firstName } from "./names";
import { money, type CurrencyCode } from "../live/model";

/** The small words sentences are built from, written the way the phone app writes them. */

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
/** "no", "one" … "nine", then figures. */
export const word = (n: number) => WORDS[n] ?? String(n);
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "one thing", "three things". */
export const count = (n: number, one: string, many = `${one}s`) => `${word(n)} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C". */
export function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export { FORMER_MEMBER, firstName };

/** Whole days from one calendar date to another, whatever the clocks did in between. */
export function daysBetween(from: string, to: string): number {
  const [a, b] = [dateFromIso(from), dateFromIso(to)];
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
}

const shortWeekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const longWeekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short" });
const longMonth = new Intl.DateTimeFormat("en-GB", { month: "long" });

export const weekdayShort = (iso: string) => shortWeekday.format(dateFromIso(iso));
/** "Saturday 11 October". */
export const longDate = (iso: string) => longDay.format(dateFromIso(iso));
/** "Dec", as the top of a small calendar says it. */
export const monthShort = (iso: string) => shortMonth.format(dateFromIso(iso));
/** "December", or "December 2025" outside the current year. */
export function monthLabel(iso: string, today: string): string {
  const name = longMonth.format(dateFromIso(iso));
  return iso.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${iso.slice(0, 4)}`;
}
/** "Today", "Tomorrow", or "Saturday 27 December". */
export function dayHeading(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  return iso < addDays(today, 7) && iso > today ? longWeekday.format(dateFromIso(iso)) : longDate(iso);
}

export type Totals = Partial<Record<CurrencyCode, number>>;
/** Amounts are kept per currency and never added across them. */
export function addTo(totals: Totals, currency: CurrencyCode, minor: number) {
  totals[currency] = (totals[currency] ?? 0) + minor;
}
export const hasAny = (totals: Totals) => Object.values(totals).some((value) => (value ?? 0) > 0);
/** The currencies with something in them, in the order they were met. */
export const usedCurrencies = (totals: Totals) => (Object.keys(totals) as CurrencyCode[]).filter((key) => (totals[key] ?? 0) > 0);
/** "£16.00 and €320.00". */
export const moneyList = (totals: Totals) => joinAnd(usedCurrencies(totals).map((currency) => money(totals[currency]!, currency)));

const CURRENCY_WORD: Record<CurrencyCode, string> = { GBP: "pounds", EUR: "euros", USD: "dollars" };
export const currencyWord = (currency: CurrencyCode) => CURRENCY_WORD[currency];

/** When something happened, in a word: "Today", "Mon", or "12 Oct". */
export function feedTime(at: string, today: string): string {
  const day = isoFromDate(new Date(at));
  const ago = daysBetween(day, today);
  return ago <= 0 ? "Today" : ago < 7 ? weekdayShort(day) : formatDay(day, today);
}
