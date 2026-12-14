import type { SweepResult } from "./worker.ts";

// When the Cloudflare timer may open the database (src/cloudflare.ts runs it).
//
// An email goes when the app asks for it (/dispatch, /invite). The timer is
// only a safety net, and it is built so that it cannot keep the database
// awake: a hosted database that never sleeps uses up its monthly allowance,
// which is what took Commune down on 19 November 2026 (a sweep every five
// minutes, all day, with nothing to send).
//
// Each tick reads two small values from Workers KV and opens the database
// only when one of them says there is a reason to:
//   retry-due   written when a send fails or a sweep leaves an email for
//               later, cleared when a sweep finds nothing waiting
//   last-sweep  when the database was last swept; a sweep runs anyway once
//               this is BACKSTOP_MS old, for the reminder whose /dispatch
//               call never arrived
// So with nothing waiting the database is opened at most 24 h / BACKSTOP_MS
// times a day, however often the timer is set to tick. tests/cloudflare.mjs
// holds that number at four.

/** The two calls made on Workers KV, and what its values are read as. */
export type Flags = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

export const RETRY_FLAG = "retry-due";
export const LAST_SWEEP = "last-sweep";
/** With nothing waiting, the database is swept this often and no more. */
export const BACKSTOP_MS = 6 * 60 * 60 * 1000;
// An email is tried for 23 hours (src/worker.ts). A flag older than this
// points at nothing that can still be sent.
const RETRY_FLAG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// A flag this fresh is not written again: KV allows 1,000 writes a day on the
// free plan, and a provider outage fails many sends in a row.
const RETRY_FLAG_REWRITE_MS = 60 * 60 * 1000;

function age(now: number, value: string | null): number {
  const at = Number(value);
  return value && Number.isFinite(at) ? now - at : Number.POSITIVE_INFINITY;
}

/** Records that a send failed, so the next tick sweeps. */
export async function markRetryDue(flags: Flags, now: number): Promise<void> {
  try {
    if (age(now, await flags.get(RETRY_FLAG)) < RETRY_FLAG_REWRITE_MS) return;
    await flags.put(RETRY_FLAG, String(now));
  } catch (error) {
    // The backstop sweep still finds the email.
    console.error("Could not record that an email is waiting", error);
  }
}

/**
 * One tick of the timer. Calls sweep (which opens the database) only when an
 * email is waiting or the backstop is due, and says which happened.
 */
export async function tick(
  flags: Flags,
  now: number,
  sweep: () => Promise<SweepResult | null>,
): Promise<"idle" | "swept"> {
  let retryAge: number;
  let sweepAge: number;
  try {
    const [retry, last] = await Promise.all([flags.get(RETRY_FLAG), flags.get(LAST_SWEEP)]);
    retryAge = age(now, retry);
    sweepAge = age(now, last);
  } catch (error) {
    // Without the flags there is no telling whether a sweep is due. Waiting
    // for the next tick is the choice that cannot keep the database awake.
    console.error("Could not read the email flags; leaving the database alone", error);
    return "idle";
  }
  const retryDue = retryAge < RETRY_FLAG_MAX_AGE_MS;
  // A negative age is a clock that went backwards; sweep rather than wait.
  const backstopDue = !(sweepAge >= 0 && sweepAge < BACKSTOP_MS);
  if (!retryDue && !backstopDue) {
    if (Number.isFinite(retryAge)) await flags.delete(RETRY_FLAG).catch(() => undefined);
    return "idle";
  }
  // Written first: a sweep that fails is not a reason to sweep every tick.
  await flags.put(LAST_SWEEP, String(now));
  const result = await sweep();
  // The flag follows what the sweep found, so the next tick knows.
  if (result?.waiting) await markRetryDue(flags, now);
  else if (result?.waiting === 0 && Number.isFinite(retryAge)) await flags.delete(RETRY_FLAG);
  return "swept";
}
