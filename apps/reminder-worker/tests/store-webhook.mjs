// RevenueCat's subscription webhook, through the worker's own route.
// Disposable local test database only (stub auth, migrations through 0049);
// nothing is sent and no real secret is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) throw new Error("Use a disposable local 127.0.0.1 database");
delete process.env.REVENUECAT_WEBHOOK_AUTH;
const { default: worker } = await import("../src/index.ts");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const secret = `Bearer ${randomUUID()}${randomUUID()}`;
const host = `rc-host-${randomUUID().slice(0, 8)}`;

function event(id, type, extra = {}) {
  const now = Date.now();
  return JSON.stringify({ api_version: "1.0", event: { id, type, app_user_id: host, product_id: "commune_standard_monthly",
    entitlement_ids: ["standard"], period_type: "TRIAL", event_timestamp_ms: now, expiration_at_ms: now + 7 * 86400000,
    environment: "SANDBOX", store: "APP_STORE", ...extra } });
}
async function deliver(body, { auth = secret, method = "POST" } = {}) {
  const headers = { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) };
  return worker.fetch(new Request("https://worker.example.test/webhooks/revenuecat", { method, headers, body: method === "POST" ? body : undefined }));
}
const plan = async () => (await db.query("SELECT plan, status FROM commune_private.host_plans WHERE user_id = $1", [host])).rows[0];

let exitCode = 0;
try {
  await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, 'Host', $2, true)`, [host, `${host}@example.test`]);

  // Without its secret the route records nothing.
  const first = event(`evt-${randomUUID()}`, "INITIAL_PURCHASE");
  assert.equal((await deliver(first)).status, 503);
  process.env.REVENUECAT_WEBHOOK_AUTH = "short";
  assert.equal((await deliver(first)).status, 503, "a short secret is not a secret");
  process.env.REVENUECAT_WEBHOOK_AUTH = secret;
  assert.equal((await deliver(first, { auth: null })).status, 401);
  assert.equal((await deliver(first, { auth: `${secret}x` })).status, 401);
  assert.equal((await deliver(first, { method: "GET" })).status, 405);
  assert.equal(await plan(), undefined);

  // The free week starts; a retried delivery changes nothing.
  let response = await deliver(first);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, outcome: "applied" });
  assert.deepEqual(await plan(), { plan: "standard", status: "trial" });
  response = await deliver(first);
  assert.deepEqual(await response.json(), { received: true, outcome: "duplicate" });

  // Cancelling during the week: still covered until it ends.
  response = await deliver(event(`evt-${randomUUID()}`, "CANCELLATION", { event_timestamp_ms: Date.now() + 1000 }));
  assert.equal(response.status, 200);
  assert.deepEqual(await plan(), { plan: "standard", status: "ending" });

  // RevenueCat's test event is acknowledged and ignored.
  response = await deliver(event(`evt-${randomUUID()}`, "TEST", { product_id: "test_product", entitlement_ids: null }));
  assert.deepEqual(await response.json(), { received: true, outcome: "ignored" });

  // Broken payloads are refused without a retry.
  assert.equal((await deliver("{not json")).status, 400);
  assert.equal((await deliver(JSON.stringify({ event: { type: "RENEWAL" } }))).status, 400);
  console.log("store webhook: ok");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
  process.exit(exitCode);
}
