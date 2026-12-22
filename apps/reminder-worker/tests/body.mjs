// How much of a request the worker will hold. No database or network is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readBody } from "../src/body.ts";
import { createWorker } from "../src/worker.ts";

const URL_BASE = "https://worker.example.test";
const CHUNK = 64 * 1024;

/** A body with no declared length that never ends by itself. */
function endless() {
  const state = { pulled: 0, cancelled: false };
  state.stream = new ReadableStream({
    pull(controller) {
      state.pulled += CHUNK;
      if (state.pulled > 64 * 1024 * 1024) throw new Error("The whole body was read");
      controller.enqueue(new Uint8Array(CHUNK));
    },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return state;
}
const post = (path, body, headers = {}) => new Request(`${URL_BASE}${path}`, { method: "POST", body, headers, duplex: "half" });

test("a body within the limit arrives whole, whatever pieces it came in", async () => {
  const text = "£42.00 for Maya’s share";
  const bytes = Buffer.from(text);
  const pieces = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } });
  assert.equal((await readBody(post("/x", pieces), bytes.length)).toString("utf8"), text);
  assert.equal((await readBody(post("/x", text), bytes.length)).toString("utf8"), text);
  assert.equal(await readBody(post("/x", text), bytes.length - 1), null);
  assert.equal((await readBody(post("/x", ""), 10)).length, 0);
  assert.equal((await readBody(new Request(URL_BASE, { method: "POST" }), 10)).length, 0);
});

test("a declared length over the limit is refused unread", async () => {
  const body = endless();
  assert.equal(await readBody(post("/x", body.stream, { "Content-Length": "1000" }), 999), null);
  assert.equal(body.pulled, 0);
});

test("all three provider webhooks stop reading an undeclared, endless body at their limit", async () => {
  const pool = new Proxy({}, { get() { throw new Error("The database was opened"); } });
  const auth = "Bearer test-only-store-webhook-value";
  const worker = createWorker(pool, {
    RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <notify@example.test>", APP_URL: "https://app.example.test",
    NEON_AUTH_JWKS_URL: "https://auth.example.test/jwks", REVENUECAT_WEBHOOK_AUTH: auth,
    RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from("test-only-signing-secret").toString("base64")}`,
  });
  for (const [path, limit] of [["/webhooks/neon-auth", 64 * 1024], ["/webhooks/resend", 256 * 1024], ["/webhooks/revenuecat", 256 * 1024]]) {
    const body = endless();
    assert.equal((await worker.route(post(path, body.stream, { Authorization: auth }))).status, 413, path);
    assert.ok(body.pulled <= limit + 2 * CHUNK, `${path} read ${body.pulled} bytes`);
    assert.equal(body.cancelled, true, path);
  }
});
