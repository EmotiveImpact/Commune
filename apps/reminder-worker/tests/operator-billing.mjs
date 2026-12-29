// Taking what operators pay (0059) through the worker: the card page, each
// month's bill, Stripe's messages, and what happens when a step fails half
// way. Disposable local test database only (stub auth, every migration).
// Stripe and the mail provider are stand-ins held in memory; nothing here has
// a real key or reaches the network.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Pool } from "pg";
import { createWorker } from "../src/worker.ts";

if (!process.env.DATABASE_URL?.includes("127.0.0.1")) throw new Error("Use a disposable local 127.0.0.1 database");
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const jwk = { ...await exportJWK(publicKey), kid: "local-test" };
const SECRET = "whsec_test_only";
const off = {
  RESEND_API_KEY: "test-only", RESEND_FROM: "Commune <notify@example.test>", APP_URL: "https://app.example.test",
  NEON_AUTH_BASE_URL: "https://auth.example.test/neondb/auth", NEON_AUTH_JWKS_URL: "https://auth.example.test/jwks",
};
const env = { ...off, STRIPE_SECRET_KEY: "sk_test_only", STRIPE_WEBHOOK_SECRET: SECRET };
const worker = createWorker(db, env);

// Stripe, as far as this uses it: it remembers keys, adds invoices up, and takes money only on a good card.
const S = { customers: [], invoices: [], items: [], sessions: [], keys: new Map(), goodCard: true, down: null, loseAnswer: null, asked: [], extra: 0 };
const mails = [];
const invoiceNow = (invoice) => ({ ...invoice, total: S.items.filter((item) => item.invoice === invoice.id).reduce((sum, item) => sum + item.each * item.quantity, 0) + S.extra });
function stripe(method, url, init) {
  assert.equal(init.headers.Authorization, "Bearer sk_test_only");
  assert.match(init.headers["Stripe-Version"], /^\d{4}-\d{2}-\d{2}\./);
  const path = url.pathname;
  const f = Object.fromEntries(method === "GET" ? url.searchParams : new URLSearchParams(init.body));
  S.asked.push(`${method} ${path}`);
  if (S.down?.test(`${method} ${path}`)) return Response.json({ error: { message: "simulated outage" } }, { status: 500 });
  const key = init.headers["Idempotency-Key"];
  if (key && S.keys.has(key)) return Response.json(S.keys.get(key));
  const answer = (value) => {
    if (key) S.keys.set(key, value);
    if (S.loseAnswer?.test(`${method} ${path}`)) { S.loseAnswer = null; throw new Error("the connection dropped"); }
    return Response.json(value);
  };
  let m;
  if (method === "POST" && path === "/v1/customers") { S.customers.push(f); return answer({ id: `cus_${S.customers.length}` }); }
  if (method === "POST" && /^\/v1\/customers\/cus_/.test(path)) return answer({ id: path.split("/").pop() });
  if (method === "POST" && path === "/v1/checkout/sessions") { S.sessions.push(f); return answer({ id: "cs_1", url: "https://checkout.example.test/cs_1" }); }
  if (method === "GET" && path.startsWith("/v1/setup_intents/")) return answer({ payment_method: { id: "pm_1", card: { brand: "visa", last4: path.slice(-4) } } });
  if (path === "/v1/invoices") {
    if (method === "GET") return answer({ data: S.invoices.filter((invoice) => invoice.customer === f.customer).map(invoiceNow) });
    const invoice = { id: `in_${S.invoices.length + 1}`, customer: f.customer, status: "draft", currency: f.currency, metadata: { bill: f["metadata[bill]"] }, hosted_invoice_url: null, description: f.description };
    S.invoices.push(invoice);
    return answer(invoiceNow(invoice));
  }
  if (path === "/v1/invoiceitems") {
    if (method === "GET") return answer({ data: S.items.filter((item) => item.invoice === f.invoice) });
    S.items.push({ invoice: f.invoice, each: Number(f.unit_amount_decimal), quantity: Number(f.quantity), description: f.description, metadata: { line: f["metadata[line]"] } });
    return answer({ id: `ii_${S.items.length}` });
  }
  if ((m = /^\/v1\/invoices\/(in_\d+)(?:\/(finalize|pay))?$/.exec(path))) {
    const invoice = S.invoices.find((item) => item.id === m[1]);
    if (m[2] === "finalize") Object.assign(invoice, { status: "open", hosted_invoice_url: `https://invoice.example.test/${invoice.id}` });
    if (m[2] === "pay") {
      if (invoice.status === "paid") return Response.json({ error: { code: "invoice_already_paid", message: "Already paid" } }, { status: 400 });
      if (!S.goodCard) return Response.json({ error: { code: "card_declined", message: "Your card was declined." } }, { status: 402 });
      invoice.status = "paid";
    }
    return answer(invoiceNow(invoice));
  }
  throw new Error(`Unexpected Stripe call ${method} ${path}`);
}
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (String(input) === env.NEON_AUTH_JWKS_URL) return Response.json({ keys: [jwk] });
  if (url.origin === "https://api.stripe.com") return stripe(init.method ?? "GET", url, init);
  assert.equal(String(input), "https://api.resend.com/emails");
  mails.push(JSON.parse(init.body));
  return Response.json({ id: `mail-${mails.length}` });
};

const token = (sub) => new SignJWT({ emailVerified: true }).setProtectedHeader({ alg: "EdDSA", kid: "local-test" }).setSubject(sub)
  .setIssuer("https://auth.example.test").setAudience("https://auth.example.test").setIssuedAt().setExpirationTime("5m").sign(privateKey);
async function press(action, person, { on = worker, origin = env.APP_URL } = {}) {
  const response = await on.route(new Request("https://worker.example.test/operator-billing", { method: "POST", body: JSON.stringify({ action }),
    headers: { Origin: origin, ...(person ? { Authorization: `Bearer ${await token(person)}` } : {}) } }));
  return { status: response.status, ...await response.json().catch(() => ({})) };
}
let events = 0;
async function tell(type, object, { secret = SECRET, at = Math.floor(Date.now() / 1000), id = `evt_${events += 1}`, scheme = "v1" } = {}) {
  const body = JSON.stringify({ id, type, data: { object } });
  const signature = createHmac("sha256", secret).update(`${at}.${body}`).digest("hex");
  return (await worker.route(new Request("https://worker.example.test/webhooks/stripe", { method: "POST", body, headers: { "Stripe-Signature": `t=${at},v0=${"0".repeat(64)},${scheme}=${signature},payload=abc` } }))).status;
}
const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];
const bills = async () => (await db.query("SELECT * FROM commune_private.operator_bills ORDER BY month")).rows;
const billFor = (ago) => one(`INSERT INTO commune_private.operator_bills (operator_id, month, homes, lines, total_minor)
  SELECT id, (date_trunc('month', now()) - make_interval(months => $1))::date, 1, '[{"homes":1,"eachMinor":499}]', 499 FROM commune_private.operators RETURNING *`, [ago]);
const again = () => db.query("UPDATE commune_private.operator_bills SET next_attempt_at = now() WHERE status = 'open'");

let exitCode = 0;
try {
  for (const [id, name] of [["alex", "Alex Reed"], ["ben", "Ben Shaw"], ["maya", "Maya Reyes"], ["theo", "Theo Park"]]) {
    await db.query(`INSERT INTO neon_auth."user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, name, `${id}@example.test`]);
  }
  const { id: operator } = await one("INSERT INTO commune_private.operators (name, kind, status, created_by) VALUES ('Maple Housing', 'agent', 'approved', 'alex') RETURNING id");
  await db.query("INSERT INTO commune_private.operator_staff (operator_id, user_id, role) VALUES ($1, 'alex', 'owner'), ($1, 'ben', 'repairs')", [operator]);
  for (let n = 1; n <= 12; n += 1) {
    const connection = await db.connect();
    await connection.query("BEGIN");
    // Two people between them: one account can't start twelve communes in an hour.
    await connection.query("SELECT set_config('request.jwt.claims', json_build_object('sub', $1::text)::text, true)", [n % 2 ? "maya" : "theo"]);
    await connection.query(`WITH home AS (INSERT INTO commune_private.operator_homes (operator_id, reference, building) VALUES ($1, $2, 'North') RETURNING id)
      INSERT INTO commune_private.home_tenancies (home_id, status, email, invited_by, answered_at, answered_by, commune_id)
      SELECT id, 'yes', 'maya@example.test', 'alex', now() - interval '40 days', 'maya', public.create_commune('Flat', 'household', 'GBP') FROM home`, [operator, `P-${n}`]);
    await connection.query("COMMIT");
    connection.release();
  }

  // Off without a price, and off without Stripe's keys.
  assert.equal((await press("card", "alex")).status, 403, "no price yet");
  await worker.sweep();
  await db.query(`INSERT INTO commune_private.operator_prices (from_on, bands) VALUES (date_trunc('month', now() AT TIME ZONE 'Europe/London')::date, '[{"upTo":10,"eachMinor":499},{"upTo":null,"eachMinor":399}]')`);
  const keyless = createWorker(db, off);
  await keyless.sweep();
  assert.deepEqual(await press("card", "alex", { on: keyless }), { status: 503, error: "Payments haven’t opened yet." });
  assert.equal((await keyless.route(new Request("https://worker.example.test/webhooks/stripe", { method: "POST", body: "{}" }))).status, 503);
  assert.equal((await bills()).length, 0);
  assert.deepEqual(S.asked, [], "Stripe has heard nothing");

  // Who can press what.
  assert.equal((await press("card", null)).status, 401);
  assert.equal((await press("card", "ben")).status, 403);
  assert.equal((await press("card", "maya")).status, 403);
  assert.equal((await press("refund", "alex")).status, 400);
  assert.equal((await press("card", "alex", { origin: "https://elsewhere.test" })).status, 403);

  // The month's bill, before there is a card: they are asked for one, and Stripe isn't.
  assert.equal((await worker.sweep()).waiting, 0);
  let [bill] = await bills();
  assert.deepEqual([bill.homes, bill.total_minor], [12, 10 * 499 + 2 * 399]);
  assert.deepEqual(S.asked, []);
  assert.deepEqual(mails.map((mail) => [mail.to[0], mail.subject]), [["alex@example.test", "Add a card to pay for your homes"]]);
  assert.match(mails[0].text, /£57\.88 is due/);

  // The card page. One customer, however often it is opened.
  assert.deepEqual(await press("card", "alex"), { status: 200, url: "https://checkout.example.test/cs_1" });
  await press("card", "alex");
  assert.equal(S.customers.length, 1);
  assert.deepEqual([S.sessions[0].mode, S.sessions[0].customer, S.sessions[0].success_url], ["setup", "cus_1", "https://app.example.test/operators/billing?card=added"]);

  // Only Stripe can say a card was added: not another secret, an old message, or a sandbox signature.
  const session = (card, id = "alex") => ({ mode: "setup", customer: "cus_1", setup_intent: `seti_${card}`, metadata: { user: id } });
  assert.equal(await tell("checkout.session.completed", session("4242"), { secret: "whsec_other" }), 400);
  assert.equal(await tell("checkout.session.completed", session("4242"), { at: Math.floor(Date.now() / 1000) - 600 }), 400);
  assert.equal(await tell("checkout.session.completed", session("4242"), { scheme: "v0" }), 400);
  assert.equal((await one("SELECT card_last4 FROM commune_private.operator_payers")).card_last4, null);

  // The card arrives and the bill is paid at once, for exactly our amount.
  assert.equal(await tell("checkout.session.completed", session("4242"), { id: "evt_card" }), 200);
  [bill] = await bills();
  assert.equal(bill.status, "paid");
  assert.equal(bill.invoice_url, "https://invoice.example.test/in_1");
  assert.deepEqual(S.items.map((item) => [item.description, item.each, item.quantity]), [["First 10 homes", 499, 10], ["Next 2 homes", 399, 2]]);
  assert.equal((await one("SELECT payment_failed_at FROM commune_private.operators")).payment_failed_at, null);
  // Said again, by us and by Stripe: nothing more happens.
  assert.equal(await tell("checkout.session.completed", session("4242"), { id: "evt_card" }), 200);
  assert.equal(await tell("invoice.paid", { id: "in_1" }), 200);
  assert.equal(await tell("invoice.paid", { id: "in_someone_elses" }), 200);
  await worker.sweep();
  assert.equal(S.invoices.length, 1);
  assert.equal((await one("SELECT count(*)::integer AS n FROM commune_private.operator_log WHERE kind = 'payment_paid'")).n, 1);

  // The answer to making an invoice is lost, and a day later Stripe has forgotten our key: still one invoice.
  await billFor(1);
  S.loseAnswer = /POST \/v1\/invoices$/;
  assert.equal((await worker.sweep()).waiting, 1);
  S.keys.clear();
  await again();
  assert.equal((await worker.sweep()).waiting, 0);
  assert.equal(S.invoices.length, 2);
  // The same half way through adding what it is for.
  await billFor(2);
  S.loseAnswer = /POST \/v1\/invoiceitems$/;
  await worker.sweep();
  S.keys.clear();
  await again();
  await worker.sweep();
  assert.equal(S.items.filter((item) => item.invoice === "in_3").length, 1);
  assert.ok((await bills()).every((item) => item.status === "paid"));

  // An invoice that doesn't come to our amount never goes out.
  await billFor(3);
  S.extra = 1000;
  await worker.sweep();
  assert.equal(S.invoices[3].status, "draft");
  assert.match((await bills())[0].last_error, /comes to 1499 gbp, not 499/);
  S.extra = 0;
  await again();
  await worker.sweep();
  assert.equal(S.invoices[3].status, "paid");

  // A card turned down: Stripe says so, they hear once, and the bill waits for them.
  S.goodCard = false;
  mails.length = 0;
  await billFor(4);
  await worker.sweep();
  assert.equal(S.invoices[4].status, "open");
  assert.equal(await tell("invoice.payment_failed", { id: "in_5" }), 200);
  assert.ok(worker.retryDue, "the timer is told there is an email to send");
  assert.equal(await tell("invoice.payment_failed", { id: "in_5" }), 200);
  await worker.sweep();
  assert.deepEqual(mails.map((mail) => mail.subject), ["Your payment didn’t go through"]);
  assert.match(mails[0].text, /£4\.99 couldn’t be taken from Visa ending 4242\./);
  assert.deepEqual(await press("pay", "alex"), { status: 200, paid: false });
  // A new card pays it without being asked again.
  S.goodCard = true;
  assert.equal(await tell("checkout.session.completed", session("5555")), 200);
  assert.equal(S.invoices[4].status, "paid");
  assert.equal((await one("SELECT card_last4 FROM commune_private.operator_payers")).card_last4, "5555");
  assert.equal((await one("SELECT payment_failed_at FROM commune_private.operators")).payment_failed_at, null);
  assert.deepEqual(await press("pay", "alex"), { status: 200, paid: true }, "nothing owed");

  // Stripe down: said plainly on the page, sent again by webhook, and it never stops the emails.
  S.down = /./;
  assert.equal((await press("card", "alex")).status, 502);
  assert.equal(await tell("checkout.session.completed", session("1111")), 500);
  await billFor(5);
  assert.equal((await worker.sweep()).waiting, 1);
  await db.query("UPDATE commune_private.operator_bills SET attempts = 4 WHERE status = 'open'");
  assert.equal((await worker.sweep()).waiting, 0, "a long fault is left to the six-hourly check, so the database can sleep");
  console.log("Operator billing: cards, bills, Stripe's messages and half-finished steps behave as expected.");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await db.end();
}
process.exit(exitCode);
