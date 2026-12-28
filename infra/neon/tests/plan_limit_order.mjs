// Two people taking a host's last place at the same moment (0053). Each joins
// a different commune of the same host, so no commune row makes them queue;
// only the lock on the host does. Exactly one must get in, the other must be
// told it is full, and neither may be cancelled as a deadlock. Then the same
// for a host starting two communes at once with one left on the plan.
//
// Run against a disposable local database with every migration applied, on
// top of infra/local/bootstrap.sql or infra/neon/tests/local_auth_stub.sql:
//   DATABASE_URL=postgres://commune:commune@127.0.0.1:5432/<disposable> node infra/neon/tests/plan_limit_order.mjs
// It switches the check on, and off again at the end. Never point it at a
// shared or hosted database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) {
  throw new Error("The plan limit order test requires a local 127.0.0.1 DATABASE_URL");
}
// The pg driver comes from the local API's dependencies.
const { Client } = createRequire(new URL("../../../apps/local-api/package.json", import.meta.url))("pg");

const host = randomUUID();
const connect = async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  // A wait that never ends fails the test instead of hanging it.
  await client.query("SET statement_timeout = '20s'");
  return client;
};
const owner = await connect();
const sessions = [];

// One open transaction as one person, the way the local API runs a request.
async function begin(userId) {
  const client = await connect();
  sessions.push(client);
  await client.query("BEGIN");
  await client.query("SELECT set_config('request.jwt.sub', $1, true)", [userId]);
  await client.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId })]);
  const { rows } = await client.query("SELECT pg_backend_pid() AS pid");
  return { client, pid: rows[0].pid };
}
async function waitingForLock(pid) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const { rows } = await owner.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1", [pid]);
    if (rows[0]?.wait_event_type === "Lock") return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Session ${pid} never waited for a lock`);
}
const settle = (promise) => promise.then((result) => ({ result }), (error) => ({ error }));
const create = "SELECT public.create_commune($1, 'household', 'GBP') AS id";
// As the joining functions do: the commune's row, then the membership.
async function join(client, commune, person) {
  await client.query("SELECT 1 FROM public.communes WHERE id = $1 FOR UPDATE", [commune]);
  await client.query("SELECT commune_private.add_member_by_code($1, $2)", [commune, person]);
}
// The first runs and stays open; the second must then wait for it.
async function race(first, second) {
  const one = await begin(first.as), two = await begin(second.as);
  await first.run(one.client);
  const waiting = settle(second.run(two.client));
  await waitingForLock(two.pid);
  await one.client.query("COMMIT");
  const settled = await waiting;
  await two.client.query(settled.error ? "ROLLBACK" : "COMMIT");
  return settled.error;
}

const communes = [];
try {
  // Off while the fixture fills up: Pro, two communes, 29 of 30 places.
  await owner.query("SELECT set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: host })]);
  for (const name of ["First", "Second"]) communes.push((await owner.query(create, [name])).rows[0].id);
  await owner.query(`INSERT INTO public.commune_members (commune_id, user_id, role)
    SELECT $1, gen_random_uuid()::text, 'member' FROM generate_series(1, 27)`, [communes[0]]);
  await owner.query(`INSERT INTO commune_private.store_events (event_id, type, app_user_id, sandbox, outcome, event)
    VALUES ($1, 'TEST', $1, true, 'applied', '{}')`, [host]);
  await owner.query(`INSERT INTO commune_private.host_plans (user_id, plan, status, store, product_id, period_ends_at, sandbox, event_at, last_event_id)
    VALUES ($1, 'pro', 'active', 'TEST', 'test', now() + interval '20 days', true, now(), $1)`, [host]);
  await owner.query("UPDATE commune_private.plan_settings SET enforce_limits = true");

  const [ama, mei] = [randomUUID(), randomUUID()];
  const refused = await race({ as: ama, run: (client) => join(client, communes[0], ama) }, { as: mei, run: (client) => join(client, communes[1], mei) });
  assert.equal(refused?.code, "P0001", refused?.message ?? "Both people took the last place");
  assert.equal(refused.message, "This commune is full for now. Ask the person who started it to make room.");
  const { rows } = await owner.query("SELECT user_id FROM public.commune_members WHERE user_id = ANY($1) AND active", [[ama, mei]]);
  assert.deepEqual(rows.map((row) => row.user_id), [ama]);

  // Room again, and one commune left on the plan.
  await owner.query("UPDATE public.commune_members SET active = false, left_at = now() WHERE commune_id = $1 AND user_id <> $2", [communes[0], host]);
  const start = (name) => ({ as: host, run: async (client) => { communes.push((await client.query(create, [name])).rows[0].id); } });
  const late = await race(start("Third"), start("Fourth"));
  assert.equal(late?.code, "P0001", late?.message ?? "Two communes took the last one on the plan");
  assert.equal(late.message, "Your plan covers 3 communes. Collective covers up to 5.");
  console.log("Plan limit order test passed");
} finally {
  // Ending a session rolls back anything it left open.
  await Promise.all(sessions.map((client) => client.end().catch(() => undefined)));
  await owner.query("UPDATE commune_private.plan_settings SET enforce_limits = false");
  await owner.query("DELETE FROM public.communes WHERE id = ANY($1)", [communes]);
  await owner.end();
}
