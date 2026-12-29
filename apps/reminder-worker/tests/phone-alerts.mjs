// Sending alerts to phones (0060) through the worker. Disposable local test
// database only (stub auth, every migration); Expo and the mail provider are
// stand-ins, so nothing leaves this machine.
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Pool } from "pg";
import { createWorker } from "../src/worker.ts";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) throw new Error("Use a disposable local 127.0.0.1 database");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const jwk = { ...await exportJWK(publicKey), kid: "local-test" };
const env = {
  RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <notify@example.test>", RESEND_INVITES_FROM: "Commune <invites@example.test>", APP_URL: "https://app.example.test",
  NEON_AUTH_BASE_URL: "https://auth.example.test/neondb/auth", NEON_AUTH_JWKS_URL: "https://auth.example.test/jwks",
};
const worker = createWorker(db, env);
let sends = [];
let receipts = {};
let asked = 0;
/** What Expo answers for one address, or a status for the whole request. */
let answers = {};
let outage = 0;
globalThis.fetch = async (url, init) => {
  if (String(url) === env.NEON_AUTH_JWKS_URL) return Response.json({ keys: [jwk] });
  if (String(url) === "https://api.resend.com/emails") return Response.json({ id: "mail" });
  if (String(url) === "https://exp.host/--/api/v2/push/getReceipts") { asked += 1; return Response.json({ data: Object.fromEntries(JSON.parse(init.body).ids.filter((id) => receipts[id]).map((id) => [id, receipts[id]])) }); }
  assert.equal(String(url), "https://exp.host/--/api/v2/push/send");
  const messages = JSON.parse(init.body);
  sends.push(messages);
  if (outage) return new Response("busy", { status: outage });
  if (messages.length > 1 && messages.some((message) => answers[message.to] === "other-project")) {
    return Response.json({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: "All push notification messages in the same request must be for the same project" }] }, { status: 400 });
  }
  return Response.json({ data: messages.map((message) => answers[message.to] ? { status: "error", message: "refused", details: { error: answers[message.to] } } : { status: "ok", id: `receipt-${message.to}` }) });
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
const phone = (person) => `ExponentPushToken[${person.padEnd(22, "x")}]`;
const keep = (person) => as(person, "public.keep_phone($1, 'ios', ARRAY['home', 'landlord'])", [phone(person)]);
const phones = async () => (await db.query("SELECT user_id FROM commune_private.phones ORDER BY user_id")).rows.map((row) => row.user_id);
const alerts = async () => (await db.query("SELECT a.*, p.user_id FROM commune_private.phone_alerts a JOIN commune_private.phones p USING (token) ORDER BY p.user_id, a.created_at")).rows;
const notice = (title) => as("alex", "public.send_home_notice(NULL, $1, 'More inside.', gen_random_uuid())", [title]);
const clear = async () => { sends = []; answers = {}; outage = 0; await db.query("DELETE FROM commune_private.phone_alerts"); };

let exitCode = 0;
try {
  for (const [id, name] of [["alex", "Alex Reed"], ["maya", "Maya Reyes"], ["theo", "Theo Park"]]) {
    await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, `${id}@example.test`]);
  }
  await as("alex", "public.start_operator('Maple Housing', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid())");
  await db.query("UPDATE commune_private.operators SET status = 'approved'");
  await as("alex", `public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"}]', gen_random_uuid())`);
  const commune = (await as("maya", "public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid())")).communeId;
  await db.query(`WITH actor AS MATERIALIZED (SELECT set_config('request.jwt.claims', '{"sub":"maya"}', true))
    INSERT INTO public.commune_members (commune_id, user_id, role) SELECT $1, 'theo', 'member' FROM actor`, [commune]);
  await worker.sweep();
  assert.equal(sends.length + asked, 0, "with no phones, Expo is never called");

  // It goes as soon as the app asks, and only what that person's action queued.
  for (const person of ["alex", "maya", "theo"]) await keep(person);
  await as("theo", "public.send_home_repair($1, 'No hot water', 'It is Theo.', true, NULL, gen_random_uuid())", [commune]);
  await ask("POST", "/dispatch-operator", "maya");
  assert.equal(sends.length, 0);
  await ask("POST", "/dispatch-operator", "theo");
  assert.deepEqual(sends, [[{ to: phone("alex"), title: "Urgent repair: P-1", body: "No hot water", sound: "default", channelId: "landlord", data: { open: "/landlord/repairs" }, priority: "high", ttl: 43200 }]]);
  await worker.sweep();
  assert.equal(sends.length, 1, "once");

  // Residents, in one request, with the commune the tap opens. Sweeps that race send it once.
  await clear();
  await notice("Bin day moves");
  await Promise.all([worker.sweep(), worker.sweep(), worker.sweep()]);
  assert.deepEqual(sends.flat().map((message) => message.to).sort(), [phone("maya"), phone("theo")]);
  assert.deepEqual(sends.flat()[0].data, { open: "/your-home", communeId: commune });

  // An outage is tried again later, a few times and no more.
  await clear();
  outage = 503;
  await notice("Lift is out");
  await ask("POST", "/dispatch-operator", "alex");
  assert.ok(worker.retryDue, "the timer is told to come back");
  assert.equal(sends.length, 1, "a broken service isn't asked again for each phone");
  assert.equal((await worker.sweep()).processed, 0, "not before its time");
  for (let round = 0; round < 6; round += 1) { await db.query("UPDATE commune_private.phone_alerts SET next_attempt_at = now()"); await worker.sweep(); }
  assert.equal(sends.length, 4);
  assert.equal((await worker.sweep()).waiting, 0, "given up on");

  // Old news is dropped.
  await clear();
  await notice("Old news");
  await db.query("UPDATE commune_private.phone_alerts SET created_at = now() - interval '13 hours'");
  assert.equal((await worker.sweep()).waiting, 0);
  assert.equal(sends.length, 0);

  // One bad address doesn't stop the others, and a phone without the app is forgotten.
  await clear();
  answers = { [phone("maya")]: "other-project" };
  await notice("Water off");
  await worker.sweep();
  assert.deepEqual((await alerts()).map((alert) => [alert.user_id, alert.status]), [["maya", "failed"], ["theo", "sent"]]);
  await clear();
  answers = { [phone("maya")]: "DeviceNotRegistered" };
  await notice("Water back on");
  await worker.sweep();
  assert.deepEqual(await phones(), ["alex", "theo"]);

  // Receipts say later which phones have gone. They are asked for once, on a sweep.
  asked = 0;
  receipts = { [`receipt-${phone("theo")}`]: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } } };
  await worker.sweep();
  assert.equal(asked, 0, "not straight away");
  await db.query("UPDATE commune_private.phone_alerts SET updated_at = now() - interval '20 minutes'");
  await ask("POST", "/dispatch-operator", "alex");
  assert.equal(asked, 0, "nor while somebody waits");
  await worker.sweep();
  assert.equal(asked, 1);
  assert.deepEqual(await phones(), ["alex"]);
  console.log("PASS phone alerts");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
}
process.exit(exitCode);
