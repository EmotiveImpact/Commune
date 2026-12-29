// Sending the two-day notices about a host's plan, through the worker's own
// sweep. Disposable local test database only (stub auth, every migration);
// the mail provider is a stand-in and nothing is sent.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createWorker } from "../src/worker.ts";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) throw new Error("Use a disposable local 127.0.0.1 database");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const worker = createWorker(db, { RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <test@example.test>", APP_URL: "https://app.example.test" });
let calls = [];
let provider = 200;
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), "https://api.resend.com/emails");
  calls.push({ key: init.headers["Idempotency-Key"], ...JSON.parse(init.body) });
  return Response.json(provider === 200 ? { id: `mail-${calls.length}` } : { message: "simulated outage" }, { status: provider });
};
async function host(name, hours, status = "trial") {
  const id = `plan-${name}-${randomUUID().slice(0, 8)}`;
  await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, `${name}@example.test`]);
  await db.query(`INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES ($1, 'INITIAL_PURCHASE', $1, false, 'applied', '{"currency":"GBP"}')`, [id]);
  await db.query(`INSERT INTO commune_private.host_plans (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES ($1, 'pro', $2, 'APP_STORE', 'x', now() + make_interval(hours => $3), false, now(), $1)`, [id, status, hours]);
  return id;
}
const notice = async (id) => (await db.query("SELECT * FROM commune_private.plan_notices WHERE user_id = $1", [id])).rows[0];
const retryNow = (id) => db.query("UPDATE commune_private.plan_notices SET next_attempt_at = now() WHERE user_id = $1", [id]);

let exitCode = 0;
try {
  const hana = await host("hana", 50);
  // Switched off: the sweep queues and sends nothing.
  assert.deepEqual({ ...(await worker.sweep()), pruned: null }, { processed: 0, pruned: null, waiting: 0 });
  assert.equal(calls.length, 0);
  assert.equal(await notice(hana), undefined);
  await db.query("UPDATE commune_private.plan_settings SET remind_hosts = true");

  // The provider is down: it waits, and the timer is told to come back.
  provider = 503;
  let result = await worker.sweep();
  assert.equal(result.waiting, 1);
  assert.equal((await notice(hana)).status, "failed");
  assert.match((await notice(hana)).last_error, /HTTP 503/);
  assert.ok((await notice(hana)).next_attempt_at > new Date(Date.now() + 10 * 60_000), "the first retry waits");
  assert.equal((await worker.sweep()).processed, 0, "not before its time");

  // Back up. The retry carries the same key, so a lost answer can't send two.
  provider = 200;
  await retryNow(hana);
  result = await worker.sweep();
  assert.equal(result.waiting, 0);
  assert.equal((await notice(hana)).status, "sent");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, calls[1].key);
  assert.deepEqual(calls[1].to, ["hana@example.test"]);
  assert.match(calls[1].subject, /^Your free week ends on /);
  assert.match(calls[1].text, /£9\.99/);
  // Sent is sent, however often the timer comes round, and two sweeps at once share the work.
  const omar = await host("omar", 51);
  await Promise.all([worker.sweep(), worker.sweep(), worker.sweep()]);
  assert.equal(calls.length, 3);
  assert.equal((await notice(omar)).status, "sent");

  // Cancelled between tries: dropped, not sent.
  provider = 503;
  const lena = await host("lena", 52);
  await worker.sweep();
  await db.query("UPDATE commune_private.host_plans SET status = 'ending' WHERE user_id = $1", [lena]);
  provider = 200;
  await retryNow(lena);
  const before = calls.length;
  await worker.sweep();
  assert.equal(calls.length, before);
  assert.equal((await notice(lena)).status, "suppressed");

  // It gives up in the end rather than trying for ever.
  provider = 503;
  const theo = await host("theo", 53);
  for (let i = 0; i < 10; i += 1) { await worker.sweep(); await retryNow(theo); }
  assert.equal((await notice(theo)).attempts, 8);
  assert.equal((await worker.sweep()).waiting, 0);

  // A database from before 0055 still sweeps everything else.
  provider = 200;
  await db.query("DROP FUNCTION commune_private.queue_plan_notices()");
  assert.equal((await worker.sweep()).waiting, 0);
  console.log("plan notices: ok");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
  process.exit(exitCode);
}
