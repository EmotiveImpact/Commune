import { formatDay, formatMoney } from "@commune/core";

// Money and dates are written by packages/core, as everywhere else in Commune.
const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
export const number = (value: number) => whole.format(value);
export const count = (value: number, one: string, many = `${one}s`) => `${number(value)} ${Math.round(value) === 1 ? one : many}`;
export const percent = (part: number) => `${Math.round(part * 100)}%`;
/** Pounds and pence, or whole pounds where the pence are noise. */
export const money = (minor: number) => formatMoney(minor, "GBP");
export const pounds = (minor: number) => `£${number(minor / 100)}`;
export const day = (iso: string) => formatDay(iso.slice(0, 10));

const clock = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Europe/London" });
const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/London" });
export const today = () => longDay.format(new Date());
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** "4 min ago", "3 hours ago", "Yesterday", "12 Dec". */
export function ago(iso: string, now = Date.now()): string {
  const gone = now - Date.parse(iso);
  if (gone < MINUTE) return "Just now";
  if (gone < HOUR) return `${Math.floor(gone / MINUTE)} min ago`;
  if (gone < 20 * HOUR) return count(Math.floor(gone / HOUR), "hour") + " ago";
  if (gone < 2 * DAY) return `Yesterday, ${clock.format(new Date(iso))}`;
  if (gone < 7 * DAY) return `${Math.floor(gone / DAY)} days ago`;
  return day(iso);
}
/** How long is left, or how late it is. */
export function due(iso: string | null, now = Date.now()): { words: string; late: boolean; soon: boolean } | null {
  if (!iso) return null;
  const left = Date.parse(iso) - now, size = Math.abs(left), words = size < HOUR ? `${Math.max(1, Math.round(size / MINUTE))} min` : size < 2 * DAY ? count(Math.round(size / HOUR), "hour") : count(Math.round(size / DAY), "day");
  return { words: left < 0 ? `${words} late` : `Due in ${words}`, late: left < 0, soon: left >= 0 && left < 6 * HOUR };
}
const longMonth = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }), shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
export const month = (iso: string, short = false) => (short ? shortMonth : longMonth).format(new Date(iso));
