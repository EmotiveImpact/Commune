// The page behind a landlord's link to one repair (0061), through the worker.
// Disposable local test database only (stub auth, every migration); the file
// store and Expo are stand-ins.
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
const stored = new Map();
const worker = createWorker(db, env, { get: async (key) => stored.has(key) ? { arrayBuffer: async () => stored.get(key).slice().buffer } : null, put: async (key, value) => void stored.set(key, value), delete: async (key) => void stored.delete(key) });
let alerts = [];
globalThis.fetch = async (url, init) => {
  if (String(url) === env.NEON_AUTH_JWKS_URL) return Response.json({ keys: [jwk] });
  assert.equal(String(url), "https://exp.host/--/api/v2/push/send");
  const messages = JSON.parse(init.body);
  alerts.push(...messages);
  return Response.json({ data: messages.map((message, index) => ({ status: "ok", id: `receipt-${index}` })) });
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
const open = (link, { method = "GET", body, origin = env.APP_URL } = {}) => worker.route(new Request(`https://worker.example.test/jobs/${link}`, { method, headers: origin ? { Origin: origin } : {}, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }));

let exitCode = 0;
try {
  for (const [id, name] of [["alex", "Alex Reed"], ["maya", "Maya Reyes"]]) {
    await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, `${id}@example.test`]);
  }
  await as("alex", "public.start_operator('Maple Housing', 'company', '01234567', NULL, NULL, NULL, gen_random_uuid())");
  await db.query("UPDATE commune_private.operators SET status = 'approved'");
  await as("alex", `public.add_operator_homes('[{"reference":"P-1","building":"North","email":"maya@example.test"}]', gen_random_uuid())`);
  const commune = (await as("maya", "public.answer_home_invite((public.my_home_invites() -> 'homes' -> 0 ->> 'id')::uuid, true, NULL, 'Maple Terrace', NULL, gen_random_uuid())")).communeId;
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const picture = await as("maya", "public.new_home_file('repair', 'image/jpeg', 7)");
  assert.equal((await ask("PUT", `/files/${picture}`, "maya", { body: photo })).status, 200);
  const { id } = await as("maya", "public.send_home_repair($1, 'No hot water', 'F28 on the boiler.', false, $2, gen_random_uuid())", [commune, picture]);
  const { token: link } = await as("alex", "public.pass_home_repair($1, 'Dave Plumbing', 'Keys at the desk.', gen_random_uuid())", [id]);
  for (const person of ["alex", "maya"]) await as(person, "public.keep_phone($1, 'ios', ARRAY['home', 'landlord'])", [`ExponentPushToken[${person.padEnd(22, "x")}]`]);

  // Opening it: the job, its photo, and nothing kept by the browser.
  const answer = await open(link);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("cache-control"), "private, no-store");
  const job = await answer.json();
  assert.equal(job.title, "No hot water");
  assert.equal(job.photo, true);
  assert.doesNotMatch(JSON.stringify(job), new RegExp(`maya|maple terrace|${picture}|${commune}`, "i"));
  const seen = await open(`${link}/photo`);
  assert.deepEqual(new Uint8Array(await seen.arrayBuffer()), photo);
  assert.equal(seen.headers.get("content-disposition"), "attachment");

  // What it won't open.
  assert.equal((await open("0".repeat(64))).status, 404);
  assert.equal((await open(`${"0".repeat(64)}/photo`)).status, 404);
  assert.equal(await open("short"), null);
  assert.equal((await open(link, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await open(link, { method: "DELETE" })).status, 405);
  assert.equal((await open(link, { method: "OPTIONS" })).status, 204);
  assert.equal((await ask("GET", `/files/${picture}`, null)).status, 401, "the link is no key to the files themselves");

  // Booking it, and telling both sides straight away.
  const today = job.today;
  const bad = ["not json", {}, { version: 1 }, { version: 1, on: today }, { version: 1, on: "2027-02-31", from: 9 }, { version: 1, on: "2020-01-01", from: 9 }, { version: 1, on: today, from: 3 }, { version: "1", fixed: true }, "x".repeat(2000)];
  for (const body of bad) assert.equal((await open(link, { method: "POST", body })).status, 400, JSON.stringify(body));
  assert.equal(alerts.length, 0);
  const booked = await open(link, { method: "POST", body: { version: 1, on: today, from: 14 } });
  assert.equal(booked.status, 200);
  assert.deepEqual((({ status, bookedOn, bookedFrom, version, photo: has }) => ({ status, bookedOn, bookedFrom, version, has }))(await booked.json()), { status: "booked", bookedOn: today, bookedFrom: 14, version: 2, has: true });
  assert.deepEqual(alerts.map((alert) => alert.title).sort(), ["About your repair", "Booked: P-1"]);
  const late = await open(link, { method: "POST", body: { version: 1, fixed: true } });
  assert.equal(late.status, 409);
  assert.equal((await late.json()).changed, true);

  // Fixed, then ended by the landlord.
  const fixed = await (await open(link, { method: "POST", body: { version: 2, fixed: true } })).json();
  assert.equal(fixed.status, "fixed");
  assert.equal("reference" in fixed, false);
  assert.equal((await open(`${link}/photo`)).status, 404, "the photo goes with the job");
  await as("alex", "public.end_repair_job((public.operator_work() -> 'repairs' -> 0 -> 'job' ->> 'id')::uuid)");
  assert.equal((await open(link)).status, 404);
  assert.equal((await open(link, { method: "POST", body: { version: 3, fixed: true } })).status, 404);
  console.log("PASS repair jobs");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
}
process.exit(exitCode);
