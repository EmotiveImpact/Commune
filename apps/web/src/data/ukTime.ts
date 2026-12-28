import { formatDay } from "@commune/core";

// Days and times agreed with a landlord. Days are YYYY-MM-DD in the United
// Kingdom, as the database keeps them (0057).

const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
export const daysFrom = (today: string, day: string) => Math.round((at(day) - at(today)) / DAY);
export const addDays = (day: string, days: number) => new Date(at(day) + days * DAY).toISOString().slice(0, 10);

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Tuesday 5 January", for the one day a sentence is about. */
export function longDay(day: string): string {
  const date = new Date(at(day));
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}
/** The day in the United Kingdom that a moment falls on. */
export function dayOf(moment: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(moment));
}
export function agoWords(moment: string, today: string): string {
  const days = daysFrom(today, dayOf(moment));
  return days === 0 ? "today" : days === -1 ? "yesterday" : formatDay(dayOf(moment), today);
}

const hour = (value: number) => `${((value + 11) % 12) + 1}${value < 12 ? "am" : "pm"}`;
/** A visit is a two-hour window: "10am to 12pm". */
export const slot = (from: number) => `${hour(from)} to ${hour(from + 2)}`;
export const SLOTS = Array.from({ length: 11 }, (_, index) => index + 8);
