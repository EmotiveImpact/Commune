// The Cloudflare timer's rule for opening the database, with Workers KV and
// the sweep stood in for. No database or network is used.
//
// On 19 November 2026 a sweep every five minutes kept the hosted database
// awake all month and used up its allowance, which took Commune down. These
// tests are the guard against that coming back: with nothing to send, a day
// of timer ticks may open the database four times, however fast it ticks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BACKSTOP_MS, LAST_SWEEP, RETRY_FLAG, markRetryDue, tick } from "../src/timer.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 14, 0, 0);

function fakeFlags(initial = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  return {
    values,
    writes,
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { writes.push(key); values.set(key, value); },
    async delete(key) { writes.push(key); values.delete(key); },
  };
}

/** Ticks through a period and returns how many ticks opened the database. */
async function run(flags, { from = START, minutes, every, waiting = () => 0 }) {
  let sweeps = 0;
  for (let at = from; at < from + minutes * MINUTE; at += every * MINUTE) {
    await tick(flags, at, async () => {
      sweeps += 1;
      return { processed: 0, pruned: null, waiting: waiting(at) };
    });
  }
  return sweeps;
}

test("a day with nothing to send opens the database four times, however fast the timer ticks", async () => {
  for (const every of [15, 5, 1]) {
    const flags = fakeFlags();
    const sweeps = await run(flags, { minutes: 24 * 60, every });
    assert.equal(sweeps, 4, `ticking every ${every} minutes`);
    assert.ok(DAY / BACKSTOP_MS <= 4, "The backstop may run four times a day at most");
  }
});

test("the first tick ever sweeps, then the timer goes quiet", async () => {
  const flags = fakeFlags();
  assert.equal(await run(flags, { minutes: 15, every: 15 }), 1);
  assert.equal(await run(flags, { from: START + 15 * MINUTE, minutes: 5 * 60, every: 15 }), 0);
  assert.equal(flags.values.get(LAST_SWEEP), String(START));
});

test("a failed send is swept on the next tick, and the flag clears once nothing is waiting", async () => {
  const flags = fakeFlags({ [LAST_SWEEP]: String(START) });
  await markRetryDue(flags, START + MINUTE);
  assert.ok(flags.values.has(RETRY_FLAG));
  // Still waiting after the first sweep (its retry time has not come), sent by the second.
  let left = 1;
  const sweeps = await run(flags, { from: START + 15 * MINUTE, minutes: 60, every: 15, waiting: () => left-- });
  assert.equal(sweeps, 2, "One sweep while an email waits, one that finds none, then quiet");
  assert.equal(flags.values.has(RETRY_FLAG), false);
});

test("a backstop sweep that leaves an email for later asks for the next tick to look again", async () => {
  const flags = fakeFlags();
  let left = 1;
  const sweeps = await run(flags, { minutes: 45, every: 15, waiting: () => left-- });
  assert.equal(sweeps, 2);
  assert.equal(flags.values.has(RETRY_FLAG), false);
});

test("a flag that nothing clears stops opening the database after a day", async () => {
  // The sweep keeps failing to count what is waiting (null), so it never clears the flag.
  const flags = fakeFlags({ [LAST_SWEEP]: String(START), [RETRY_FLAG]: String(START) });
  const firstDay = await run(flags, { from: START + 15 * MINUTE, minutes: 24 * 60, every: 15, waiting: () => null });
  assert.ok(firstDay <= 96, "At most one sweep a tick while the flag is live");
  const secondDay = await run(flags, { from: START + DAY + 15 * MINUTE, minutes: 24 * 60, every: 15, waiting: () => null });
  assert.equal(secondDay, 4, "Only the backstop once the flag is a day old");
  assert.equal(flags.values.has(RETRY_FLAG), false);
});

test("when the flags cannot be read, the database is left alone", async () => {
  const broken = { get: async () => { throw new Error("KV is down"); }, put: async () => {}, delete: async () => {} };
  const error = console.error;
  console.error = () => {};
  try {
    let sweeps = 0;
    assert.equal(await tick(broken, START, async () => { sweeps += 1; return null; }), "idle");
    assert.equal(sweeps, 0);
    await markRetryDue(broken, START); // Does not throw: the request it follows has already been answered.
  } finally {
    console.error = error;
  }
});

test("a run of failed sends writes the flag once an hour, not once a failure", async () => {
  const flags = fakeFlags();
  for (let minute = 0; minute < 120; minute += 1) await markRetryDue(flags, START + minute * MINUTE);
  assert.equal(flags.writes.length, 2);
});

test("the Worker's settings: one timer, the database through Hyperdrive, the flags in KV", async () => {
  // wrangler.jsonc is JSON with // comments on their own lines.
  const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
    .split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  const config = JSON.parse(text);
  assert.equal(config.main, "src/cloudflare.ts");
  // Cloudflare reads every export of that module as a handler, so it may have only the Worker.
  assert.deepEqual(Object.keys(await import("../src/cloudflare.ts")), ["default"]);
  // Cron triggers are shared across the whole Cloudflare account (five on the free plan).
  assert.equal(config.triggers.crons.length, 1);
  assert.ok(config.compatibility_flags.includes("nodejs_compat"), "pg needs Node.js compatibility");
  assert.deepEqual(config.hyperdrive.map((entry) => entry.binding), ["HYPERDRIVE"]);
  assert.deepEqual(config.kv_namespaces.map((entry) => entry.binding), ["EMAIL_FLAGS"]);
  // Secrets are set with `wrangler secret put`, never written here.
  for (const name of ["RESEND_API_KEY", "UNSUBSCRIBE_SECRET", "RESEND_WEBHOOK_SECRET", "DATABASE_URL"]) {
    assert.equal(name in (config.vars ?? {}), false, `${name} must not be in wrangler.jsonc`);
  }
});
