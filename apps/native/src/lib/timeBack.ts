/**
 * The time Commune gives back, as an honest estimate for the opening flow.
 *
 * No survey measures the hours people spend on a shared home's money, so the
 * estimate is built from small, stated steps, each one a few minutes, and
 * from two survey figures for how often the asking happens:
 *  - 41% of people in house shares have had to chase housemates for money
 *    (Chored, survey of 1,000+ sharers, 2020);
 *  - people who ask a friend for money back ask about twice before it
 *    comes (VibePay, survey of about 2,000 people in the UK, 2020).
 * The minutes per step are Commune's own estimate and are shown to the
 * person beside the result, under "How we worked this out".
 */

/** Minutes each step takes, done by hand, once. */
export const STEP_MINUTES = {
  /** Working out who owes what for one bill and telling the group. */
  split: 4,
  /** Checking, for one person, that their share of one bill came in. */
  check: 1.5,
  /** One message asking someone again, and reading the reply. */
  ask: 3,
  /** Sorting out whose turn a chore is, once a week. */
  chore: 2,
} as const;

/** Share of people who need asking again (Chored, 2020: 41%). */
export const LATE_SHARE = 0.41;
/** Times a late payer is asked before paying (VibePay, 2020: about twice). */
export const ASKS = 2;
/** Weeks in a year, for weekly chores. */
const WEEKS = 52;

/** How many times a year each bill in the opening flow's money chips comes round. */
export const BILLS_PER_YEAR: Record<string, number> = {
  Rent: 12,
  Energy: 12,
  Water: 12,
  Internet: 12,
  "Council tax": 10,
  "Food shop": 52,
  Takeaways: 24,
  Streaming: 12,
  // A workspace.
  Lunches: 52,
};

export type TimeBackInput = {
  /** Names of the bills picked, from the money chips. */
  bills: string[];
  /** How many chore rotas were picked. */
  chores: number;
  /** People in the commune, you included. */
  people: number;
};

export type TimeBack = {
  /** Minutes a year, each part rounded to the minute. */
  split: number;
  check: number;
  ask: number;
  chores: number;
  total: number;
};

/** Minutes a year that one person spends keeping the shared money and chores straight by hand. */
export function timeBack({ bills, chores, people }: TimeBackInput): TimeBack {
  const others = Math.max(0, Math.round(people) - 1);
  const times = bills.reduce((n, b) => n + (BILLS_PER_YEAR[b] ?? 12), 0);
  const split = Math.round(times * STEP_MINUTES.split);
  const check = Math.round(times * others * STEP_MINUTES.check);
  const ask = Math.round(times * others * LATE_SHARE * ASKS * STEP_MINUTES.ask);
  const choreMinutes = Math.round(Math.max(0, chores) * WEEKS * STEP_MINUTES.chore);
  return { split, check, ask, chores: choreMinutes, total: split + check + ask + choreMinutes };
}

/** Whole hours, never less than one once there is anything at all. */
export function hoursOf(minutes: number): number {
  if (minutes <= 0) return 0;
  return Math.max(1, Math.round(minutes / 60));
}

/** A short "3 h 20 min" for a part of the total. */
export function shortTime(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/**
 * What the hours come to in a person's own terms: working days of 7.5 hours
 * and working weeks of 37.5. Says nothing for under a working day.
 */
export function inWorkingTime(hours: number): string | null {
  if (hours < 7.5) return null;
  const words = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const say = (n: number) => words[n] ?? String(n);
  const weeks = Math.round((hours / 37.5) * 2) / 2;
  if (weeks >= 1) {
    if (weeks === 1) return "About a working week";
    const whole = Math.floor(weeks);
    return weeks % 1 ? `About ${say(whole)} and a half working weeks` : `About ${say(whole)} working weeks`;
  }
  const days = Math.min(4, Math.max(1, Math.round(hours / 7.5)));
  return days === 1 ? "About a working day" : `About ${say(days)} working days`;
}
