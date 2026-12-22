// Neon Auth's hand-over of sign-in codes and links, through the worker's own
// route, with the signing keys and Resend stood in for. No database or
// network is used: the pool below fails the test if anything opens it.
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { beforeEach, mock, test } from "node:test";
import { exportJWK, generateKeyPair } from "jose";
import { lasts, renderCodeEmail, renderLinkEmail } from "../src/authEmails.ts";
import { createWorker } from "../src/worker.ts";

const KID = "test-key";
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const jwk = { ...await exportJWK(publicKey), kid: KID, alg: "EdDSA" };
const pool = new Proxy({}, { get() { throw new Error("The database was opened"); } });
const ADDRESS = "maya@example.test";
const b64 = (value) => Buffer.from(value).toString("base64url");

let keys; // answers the request for the signing keys
let provider; // answers each request to Resend, in turn; the last answer repeats
let sent;
let logged;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("https://auth.example.test/")) return keys();
  assert.equal(String(url), "https://api.resend.com/emails");
  sent.push({ at: Date.now(), key: init.headers["Idempotency-Key"], body: init.body, mail: JSON.parse(init.body) });
  return (provider.length > 1 ? provider.shift() : provider[0])(init.signal);
};
const accepted = () => Response.json({ id: "mail-1" });
const failing = (status, name) => () => Response.json({ name, message: `Trouble sending to ${ADDRESS}` }, { status });

beforeEach(() => {
  keys = () => Response.json({ keys: [jwk] });
  provider = [accepted];
  sent = [];
  logged = [];
  mock.restoreAll();
  mock.method(console, "error", (...parts) => { logged.push(JSON.stringify(parts)); });
});

// Each worker gets its own key address, so a cached key list never crosses tests.
function worker(env = {}) {
  return createWorker(pool, {
    RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <notify@example.test>", RESEND_INVITES_FROM: "Commune <invites@example.test>",
    APP_URL: "https://app.example.test", NEON_AUTH_JWKS_URL: `https://auth.example.test/${randomUUID()}`, ...env,
  });
}

function otp(data = {}, user = { email: ADDRESS }) {
  const now = Date.now();
  return { event_id: randomUUID(), event_type: "send.otp", timestamp: new Date(now).toISOString(), user,
    event_data: { otp_code: "482913", otp_type: "sign-in", user_exists: true, expires_at: new Date(now + 5 * 60_000).toISOString(), ...data } };
}
function link(data = {}) {
  const now = Date.now();
  return { event_id: randomUUID(), event_type: "send.magic_link", timestamp: new Date(now).toISOString(), user: { email: ADDRESS, name: "Maya" },
    event_data: { link_type: "forget-password", link_url: "https://auth.example.test/reset-password/tok?callbackURL=https%3A%2F%2Fapp.example.test%2Freset-password&x=1",
      token: "tok", expires_at: new Date(now + 60 * 60_000).toISOString(), ...data } };
}

// Signs as Neon documents: a detached JWS over base64url("{timestamp}.{base64url(body)}").
async function request(event, { key = privateKey, kid = KID, timestamp = Date.now(), body = JSON.stringify(event), signedBody = body, headers = {} } = {}) {
  const header = b64(JSON.stringify({ alg: "EdDSA", typ: "JWS", kid: kid.slice(0, 8) }));
  const input = `${header}.${b64(`${timestamp}.${b64(signedBody)}`)}`;
  const signature = await webcrypto.subtle.sign("Ed25519", key, Buffer.from(input));
  return new Request("https://worker.example.test/webhooks/neon-auth", { method: "POST", body, headers: {
    "Content-Type": "application/json", "Neon-Better-Auth-Signature": `${header}..${b64(signature)}`,
    "Neon-Better-Auth-Signature-Kid": kid, "Neon-Better-Auth-Timestamp": String(timestamp), ...headers } });
}
const deliver = async (event, options, env) => worker(env).route(await request(event, options));

test("a sign-in code goes from the notify address, code first in the subject", async () => {
  const event = otp();
  assert.equal((await deliver(event)).status, 200);
  assert.equal(sent.length, 1);
  const { mail, key } = sent[0];
  assert.equal(key, `commune-auth/${event.event_id}`);
  assert.equal(mail.from, "Commune <notify@example.test>");
  assert.deepEqual(mail.to, [ADDRESS]);
  assert.equal(mail.subject, "482913 is your Commune code");
  assert.match(mail.html, />Here’s your code</);
  assert.match(mail.html, />482913<\/td>/);
  assert.match(mail.html, /Type it into Commune to sign in\./);
  assert.match(mail.html, /Works for 5 minutes, once\./);
  assert.match(mail.text, /482913/);
});

test("the code says what it is for", async () => {
  const cases = [
    [{ otp_type: "sign-in", user_exists: false }, "to sign up."],
    [{ otp_type: "sign-in", user_exists: undefined }, "to sign in."],
    [{ otp_type: "email-verification" }, "to sign up."],
    [{ otp_type: "forget-password" }, "to choose a new password."],
    [{ otp_type: "something-new" }, "to carry on."],
  ];
  for (const [data, words] of cases) {
    sent = [];
    assert.equal((await deliver(otp(data))).status, 200);
    assert.ok(sent[0].mail.html.includes(`Type it into Commune ${words}`), `${data.otp_type}: ${words}`);
  }
});

test("a new password link arrives whole, on a button on the right", async () => {
  const event = link();
  assert.equal((await deliver(event)).status, 200);
  const { mail } = sent[0];
  assert.equal(mail.subject, "Choose a new password");
  const href = /<td align="right"[^>]*><a href="([^"]+)"[^>]*>New password<\/a>/.exec(mail.html)?.[1];
  assert.equal(href?.replaceAll("&amp;", "&"), event.event_data.link_url);
  assert.ok(mail.text.includes(event.event_data.link_url));
  assert.match(mail.html, /Works for 1 hour/);
});

test("only a current message signed by Neon Auth sends anything", async () => {
  const other = await generateKeyPair("EdDSA");
  const event = otp();
  const refused = {
    "another key": await request(event, { key: other.privateKey }),
    "an unknown key id": await request(event, { kid: "someone-else" }),
    "a changed body": await request(event, { signedBody: JSON.stringify(otp({ otp_code: "111111" })) }),
    "an old message": await request(event, { timestamp: Date.now() - 6 * 60_000 }),
    "a message from the future": await request(event, { timestamp: Date.now() + 6 * 60_000 }),
    "a moved timestamp": await request(event, { headers: { "Neon-Better-Auth-Timestamp": String(Date.now() - 1000) } }),
    "no signature": new Request("https://worker.example.test/webhooks/neon-auth", { method: "POST", body: JSON.stringify(event) }),
    "a signature that isn't detached": await request(event, { headers: { "Neon-Better-Auth-Signature": "a.b.c" } }),
  };
  for (const [what, message] of Object.entries(refused)) assert.equal((await worker().route(message)).status, 401, what);
  const get = await worker().route(new Request("https://worker.example.test/webhooks/neon-auth"));
  assert.equal(get.status, 405);
  assert.equal(sent.length, 0);
});

test("a short failure is ridden out within one delivery", async () => {
  provider = [failing(503, "service_unavailable"), failing(429, "rate_limit_exceeded"), accepted];
  assert.equal((await deliver(otp())).status, 200);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map(({ key }) => key)).size, 1);
});

test("when sending keeps failing, Neon Auth is told in time to deliver again, and the retry is the same email", async () => {
  provider = [failing(503, "service_unavailable")];
  const event = otp();
  const env = { NEON_AUTH_JWKS_URL: `https://auth.example.test/${randomUUID()}` };
  const started = Date.now();
  assert.equal((await deliver(event, {}, env)).status, 503);
  assert.ok(Date.now() - started < 4_500, "answered inside the five seconds Neon Auth waits");
  provider = [accepted];
  assert.equal((await deliver(event, {}, env)).status, 200);
  assert.equal(new Set(sent.map(({ key }) => key)).size, 1, "one idempotency key, so one email");
  assert.equal(new Set(sent.map(({ body }) => body)).size, 1, "the same body each time");
  assert.ok(logged.some((line) => line.includes("service_unavailable")), "the failure is in the log");
});

test("a provider that never answers doesn't hold the sign-in past the limit", async () => {
  provider = [(signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))];
  const started = Date.now();
  // The abort timer alone does not keep Node running.
  const alive = setTimeout(() => {}, 10_000);
  assert.equal((await deliver(otp())).status, 503);
  clearTimeout(alive);
  assert.ok(Date.now() - started < 4_500);
});

test("a refusal is not retried", async () => {
  provider = [failing(422, "validation_error")];
  assert.equal((await deliver(otp())).status, 422);
  assert.equal(sent.length, 1);
});

test("when the signing keys can't be read, Neon Auth is asked to try again", async () => {
  keys = () => new Response("down", { status: 502 });
  assert.equal((await deliver(otp())).status, 503);
  keys = () => { throw new TypeError("fetch failed"); };
  assert.equal((await deliver(otp())).status, 503);
  assert.equal(sent.length, 0);
});

test("missing settings and unusable messages are refused, and logged", async () => {
  assert.equal((await deliver(otp(), {}, { NEON_AUTH_JWKS_URL: undefined })).status, 503);
  assert.equal((await deliver(otp(), {}, { RESEND_API_KEY: undefined })).status, 503);
  assert.equal((await deliver(null, { body: "{not json" })).status, 400);
  assert.equal((await deliver(null, { body: "null" })).status, 200);
  assert.equal((await deliver(otp({}, { phone_number: "+15550100" }))).status, 400);
  assert.equal((await deliver(otp({}, { email: "a@example.test,b@example.test" }))).status, 400);
  assert.equal((await deliver(otp({ delivery_preference: "sms", otp_type: "phone-number" }))).status, 422);
  assert.equal((await deliver(otp({ otp_code: "<b>1</b>" }))).status, 422);
  assert.equal((await deliver(link({ link_url: "http://auth.example.test/x" }))).status, 422);
  assert.equal((await deliver(link({ link_type: "other" }))).status, 422);
  assert.equal((await deliver({ ...otp(), event_type: "user.created" })).status, 200);
  assert.equal((await deliver(null, { body: `"${"x".repeat(70_000)}"` })).status, 413);
  assert.equal(sent.length, 0);
});

test("neither the code nor the address reaches the log", async () => {
  provider = [failing(422, "validation_error")];
  await deliver(otp());
  await deliver(link());
  await deliver(otp({ otp_type: "phone-number" }));
  assert.ok(logged.length >= 3);
  for (const line of logged) assert.doesNotMatch(line, /482913|maya@|\btok\b/);
});

test("the other links have their own words", () => {
  for (const [purpose, title, action] of [["sign-in", "Sign in to Commune", "Sign in"], ["email-verification", "Confirm your email", "Confirm email"]]) {
    const email = renderLinkEmail({ url: "https://auth.example.test/x", purpose, validForMs: 300_000 });
    assert.equal(email.subject, title);
    assert.ok(email.html.includes(`>${action}</a>`));
  }
});

test("lengths read as people say them, and an unknown one is left out", () => {
  assert.equal(lasts(5 * 60_000), "5 minutes");
  assert.equal(lasts(5 * 60_000 - 800), "5 minutes");
  assert.equal(lasts(60_000), "1 minute");
  assert.equal(lasts(3_600_000), "1 hour");
  assert.equal(lasts(7_200_000), "2 hours");
  assert.equal(lasts(Number.NaN), null);
  assert.match(renderCodeEmail({ code: "482913", purpose: "sign-in", validForMs: Number.NaN }).html, />Works once\.</);
});
