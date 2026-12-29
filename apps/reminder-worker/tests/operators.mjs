// Sending the emails between operators and homes, and storing and opening their
// files, through the worker. Disposable local test database only (stub auth,
// every migration); the mail provider and the file store are stand-ins.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Pool } from "pg";
import { createWorker } from "../src/worker.ts";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) throw new Error("Use a disposable local 127.0.0.1 database");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const jwk = { ...await exportJWK(publicKey), kid: "local-test" };
const stored = new Map();
let storeDown = false;
const store = {
  get: async (key) => stored.has(key) ? { arrayBuffer: async () => stored.get(key).slice().buffer } : null,
  put: async (key, value) => void stored.set(key, value),
  delete: async (key) => { if (storeDown) throw new Error("simulated outage"); stored.delete(key); },
};
const env = {
  RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <notify@example.test>", RESEND_INVITES_FROM: "Commune <invites@example.test>", APP_URL: "https://app.example.test",
  NEON_AUTH_BASE_URL: "https://auth.example.test/neondb/auth", NEON_AUTH_JWKS_URL: "https://auth.example.test/jwks",
};
const worker = createWorker(db, env, store);
let calls = [];
let provider = 200;
globalThis.fetch = async (url, init) => {
  if (String(url) === env.NEON_AUTH_JWKS_URL) return Response.json({ keys: [jwk] });
  assert.equal(String(url), "https://api.resend.com/emails");
  calls.push({ key: init.headers["Idempotency-Key"], ...JSON.parse(init.body) });
  return Response.json(provider === 200 ? { id: `mail-${calls.length}` } : { message: "simulated outage" }, { status: provider });
};
const token = (sub) => new SignJWT({ emailVerified: true }).setProtectedHeader({ alg: "EdDSA", kid: "local-test" }).setSubject(sub)
  .setIssuer("https://auth.example.test").setAudience("https://auth.example.test").setIssuedAt().setExpirationTime("5m").sign(privateKey);
async function ask(method, path, person, { body, origin = env.APP_URL } = {}) {
  return worker.route(new Request(`https://worker.example.test${path}`, { method, body,
    headers: { ...(origin ? { Origin: origin } : {}), ...(person ? { Authorization: `Bearer ${await token(person)}` } : {}) } }));
}
async function as(person, sql, values = []) {
  const connection = await db.connect();
  try {
    await connection.query("BEGIN");
    await connection.query("SELECT set_config('request.jwt.claims', json_build_object('sub', $1::text)::text, true)", [person]);
    await connection.query("SET LOCAL ROLE authenticated");
    const { rows } = await connection.query(`SELECT ${sql} AS value`, values);
    await connection.query("COMMIT");
    return rows[0].value;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
}
const mails = async (kind) => (await db.query("SELECT * FROM commune_private.operator_emails WHERE kind = $1 ORDER BY created_at", [kind])).rows;
const retryNow = () => db.query("UPDATE commune_private.operator_emails SET next_attempt_at = now()");

let exitCode = 0;
try {
  for (const [id, name] of [["approver", "Jo"], ["alex", "Alex Reed"], ["maya", "Maya Reyes"], ["theo", "Theo Park"], ["rival", "Rival"]]) {
    await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, `${id}@example.test`]);
  }
  await db.query("INSERT INTO commune_private.admin_team (user_id, role) VALUES ('approver', 'checks')");
  // Nothing queued, nothing sent.
  assert.deepEqual({ ...(await worker.sweep()), pruned: null }, { processed: 0, pruned: null, waiting: 0 });

  // Files: only their sender stores one, once, and it must be what it says.
  const pdf = new TextEncoder().encode("%PDF-1.7 a letter");
  const file = await as("alex", "public.new_home_file('document', 'application/pdf', $1)", [pdf.length]);
  const path = `/files/${file}`;
  assert.equal((await ask("PUT", path, null, { body: pdf })).status, 401);
  assert.equal((await ask("PUT", path, "rival", { body: pdf })).status, 404);
  assert.equal((await ask("PUT", path, "alex", { body: pdf, origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await ask("PUT", path, "alex", { body: new Uint8Array(pdf.length + 5) })).status, 413);
  assert.equal((await ask("PUT", path, "alex", { body: new TextEncoder().encode("<script>x</script>").slice(0, pdf.length) })).status, 400);
  assert.equal(stored.size, 0);
  assert.equal((await ask("PUT", path, "alex", { body: pdf })).status, 200);
  assert.equal((await ask("PUT", path, "alex", { body: pdf })).status, 404, "a stored file can't be written over");
  assert.equal((await ask("GET", `/files/${randomUUID()}`, "alex")).status, 404);
  const none = createWorker(db, env);
  assert.equal((await none.route(new Request(`https://worker.example.test${path}`, { headers: { Authorization: `Bearer ${await token("alex")}` } }))).status, 503, "without a store files are off");

  // Signing up emails the approver when the app asks, not before.
  await as("alex", "public.start_operator('Maple Housing', 'landlord', NULL, NULL, NULL, $1, gen_random_uuid())", [file]);
  assert.equal(calls.length, 0);
  const opened = await ask("GET", path, "approver");
  assert.equal(opened.status, 200);
  assert.deepEqual(new Uint8Array(await opened.arrayBuffer()), pdf);
  assert.equal(opened.headers.get("cache-control"), "private, no-store");
  assert.equal(opened.headers.get("content-disposition"), "attachment");
  assert.equal((await ask("GET", path, "rival")).status, 404);
  assert.equal((await ask("POST", "/dispatch-operator", null)).status, 401);
  assert.equal((await ask("POST", "/dispatch-operator", "rival")).status, 200);
  assert.equal(calls.length, 0, "somebody else's action sends nothing");
  assert.deepEqual(await (await ask("POST", "/dispatch-operator", "alex")).json(), { accepted: true });
  assert.deepEqual(calls.map((call) => call.to[0]), ["approver@example.test"]);
  await as("approver", "public.decide_operator((public.operator_checks() -> 0 ->> 'id')::uuid, 'approve', NULL, 1)");
  await ask("POST", "/dispatch-operator", "approver");
  assert.match(calls.at(-1).subject, /Maple Housing is ready/);

  // An invitation in the operator's name, tried again with the same key after an outage.
  await as("alex", `public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"}]', gen_random_uuid())`);
  provider = 503;
  calls = [];
  await ask("POST", "/dispatch-operator", "alex");
  assert.ok(worker.retryDue, "the timer is told to come back");
  assert.equal((await mails("home_invite"))[0].status, "failed");
  assert.equal((await worker.sweep()).processed, 0, "not before its time");
  provider = 200;
  await retryNow();
  assert.equal((await worker.sweep()).waiting, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(calls[1].from, '"Maple Housing via Commune" <invites@example.test>');
  assert.deepEqual(calls[1].to, ["maya@example.test"]);

  const commune = (await as("maya", "public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid())")).communeId;
  await db.query(`WITH actor AS MATERIALIZED (SELECT set_config('request.jwt.claims', '{"sub":"maya"}', true))
    INSERT INTO public.commune_members (commune_id, user_id, role) SELECT $1, 'theo', 'member' FROM actor`, [commune]);

  // An urgent repair with a photo reaches the operator without saying who sent it.
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const picture = await as("theo", "public.new_home_file('repair', 'image/jpeg', 7)");
  assert.equal((await ask("PUT", `/files/${picture}`, "theo", { body: photo })).status, 200);
  await as("theo", "public.send_home_repair($1, 'No hot water', '', true, $2, gen_random_uuid())", [commune, picture]);
  calls = [];
  await ask("POST", "/dispatch-operator", "theo");
  assert.deepEqual(calls.map((call) => call.to[0]), ["alex@example.test"]);
  assert.doesNotMatch(JSON.stringify(calls), /theo|maple terrace/i);
  assert.deepEqual(await Promise.all(["alex", "maya", "rival"].map(async (person) => (await ask("GET", `/files/${picture}`, person)).status)), [200, 200, 404]);

  // A visit goes to each person there, once, however many sweeps race for it.
  await as("alex", "public.ask_home_visit((SELECT (h ->> 'id')::uuid FROM jsonb_array_elements(public.operator_account() -> 'homes') h LIMIT 1), 'Gas check', current_date + 3, 10::smallint, NULL, gen_random_uuid())");
  calls = [];
  await Promise.all([worker.sweep(), worker.sweep(), worker.sweep()]);
  assert.deepEqual(calls.map((call) => call.to[0]).sort(), ["maya@example.test", "theo@example.test"]);
  assert.match(calls[0].subject, /^Maple Housing would like to visit on .*10am to 12pm$/);

  // Alex deletes their account: the letter that shows who they are is erased, once storage answers.
  await as("alex", "public.delete_my_account()");
  assert.equal((await ask("GET", path, "approver")).status, 404, "nobody opens it from that moment");
  storeDown = true;
  await worker.sweep();
  assert.ok(stored.has(file), "a failed try is kept for the next sweep");
  storeDown = false;
  await none.sweep();
  assert.ok(stored.has(file), "nothing is crossed off without a store");
  await worker.sweep();
  assert.deepEqual([...stored.keys()], [picture], "the repair's photo stays");
  assert.equal((await db.query("SELECT 1 FROM commune_private.home_files_to_erase")).rowCount, 0);
  console.log("PASS operator emails and files");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
}
process.exit(exitCode);
