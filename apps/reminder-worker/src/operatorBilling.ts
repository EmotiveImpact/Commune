import { createHmac, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";

// Taking what operators pay for their homes (0059), through Stripe. The
// database works out each bill and never changes it; this file asks Stripe to
// collect exactly that amount and writes down what Stripe says happened.
//
// SWITCHED OFF until two things are done: STRIPE_SECRET_KEY and
// STRIPE_WEBHOOK_SECRET are set on the worker, and a price is set in the
// database. Commune never sees a card: Stripe's own page takes it.

const API = "https://api.stripe.com";
// Pinned, so a change on Stripe's side never changes what we read.
const API_VERSION = "2026-12-16.endive";
const MAX_BODY_BYTES = 256 * 1024;
const TOLERANCE_S = 300;
const MAX_PER_RUN = 100;
const BUDGET_MS = 20_000;

export type BillingConfig = { key: string; webhookSecret: string; appUrl: string };

export function billingConfig(env: Record<string, string | undefined>): BillingConfig | null {
  const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, APP_URL } = env;
  return STRIPE_SECRET_KEY && STRIPE_WEBHOOK_SECRET && APP_URL ? { key: STRIPE_SECRET_KEY, webhookSecret: STRIPE_WEBHOOK_SECRET, appUrl: new URL(APP_URL).origin } : null;
}

/** What Stripe refused, in its words for our log and its code for ours to read. */
class StripeError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`Stripe returned HTTP ${status}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

type Invoice = { id: string; status: string; total: number; currency: string; hosted_invoice_url?: string | null; metadata?: Record<string, string> };
type List<T> = { data: T[] };

async function stripe<T>(config: BillingConfig, method: "GET" | "POST", path: string, fields: Record<string, string> = {}, idempotencyKey?: string): Promise<T> {
  const form = new URLSearchParams(fields).toString();
  const response = await fetch(`${API}${path}${method === "GET" && form ? `?${form}` : ""}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.key}`, "Stripe-Version": API_VERSION,
      ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    ...(method === "POST" ? { body: form } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await response.json().catch(() => null) as (T & { error?: { code?: string; type?: string; message?: string } }) | null;
  if (!response.ok || !answer) throw new StripeError(response.status, answer?.error?.code ?? answer?.error?.type ?? "unknown", answer?.error?.message ?? "no answer");
  return answer;
}

const path = (id: string) => encodeURIComponent(id);
const monthName = (month: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}T00:00:00Z`));

type Claim = { id: string; month: string; lines: { homes: number; eachMinor: number }[]; totalMinor: number; invoiceId: string | null; attempts: number; customerId: string };

/** Asks for the money now. True when it is paid; false when the card was turned down, which Stripe also reports by webhook. */
async function pay(pool: Pool, config: BillingConfig, invoiceId: string): Promise<boolean> {
  let invoice: Invoice;
  try {
    invoice = await stripe<Invoice>(config, "POST", `/v1/invoices/${path(invoiceId)}/pay`);
  } catch (error) {
    // 402 is a card turned down or one that needs its owner. 400 is an invoice Stripe has already finished with.
    if (!(error instanceof StripeError) || ![400, 402].includes(error.status)) throw error;
    invoice = await stripe<Invoice>(config, "GET", `/v1/invoices/${path(invoiceId)}`);
  }
  if (invoice.status !== "paid") return false;
  await pool.query("SELECT commune_private.record_operator_payment($1, $2, true, $3)", [`paid:${invoiceId}`, invoiceId, invoice.hosted_invoice_url ?? null]);
  return true;
}

/** Turns one bill into a Stripe invoice. Every step can be repeated: nothing is made twice, and nothing goes out unless it comes to our amount. */
async function sendBill(pool: Pool, config: BillingConfig, bill: Claim): Promise<boolean> {
  const progress = (invoiceId: string | null, url: string | null, sent: boolean, error: string | null) =>
    pool.query("SELECT commune_private.operator_bill_progress($1, $2, $3, $4, $5)", [bill.id, invoiceId, url, sent, error]);
  try {
    let invoiceId = bill.invoiceId;
    if (!invoiceId && bill.attempts > 1) {
      // An earlier try may have made it and lost the answer. Stripe forgets our key after a day, so look.
      const { data } = await stripe<List<Invoice>>(config, "GET", "/v1/invoices", { customer: bill.customerId, limit: "100" });
      invoiceId = data.find((invoice) => invoice.metadata?.bill === bill.id)?.id ?? null;
    }
    invoiceId ??= (await stripe<Invoice>(config, "POST", "/v1/invoices", {
      customer: bill.customerId, currency: "gbp", collection_method: "charge_automatically", auto_advance: "false", pending_invoice_items_behavior: "exclude",
      description: `Commune for your homes, ${monthName(bill.month)}`, "metadata[bill]": bill.id,
    }, `commune-bill/${bill.id}`)).id;
    if (invoiceId !== bill.invoiceId) await progress(invoiceId, null, false, null);

    let invoice = await stripe<Invoice>(config, "GET", `/v1/invoices/${path(invoiceId)}`);
    if (invoice.status === "draft") {
      const { data: there } = await stripe<List<{ metadata?: Record<string, string> }>>(config, "GET", "/v1/invoiceitems", { invoice: invoiceId, limit: "100" });
      for (const [index, line] of bill.lines.entries()) {
        if (there.some((item) => item.metadata?.line === String(index))) continue;
        await stripe(config, "POST", "/v1/invoiceitems", {
          customer: bill.customerId, invoice: invoiceId, currency: "gbp", unit_amount_decimal: String(line.eachMinor), quantity: String(line.homes),
          description: `${index ? "Next " : bill.lines.length > 1 ? "First " : ""}${line.homes} ${line.homes === 1 ? "home" : "homes"}`, "metadata[line]": String(index),
        }, `commune-bill/${bill.id}/${index}`);
      }
      invoice = await stripe<Invoice>(config, "GET", `/v1/invoices/${path(invoiceId)}`);
      if (invoice.total !== bill.totalMinor || invoice.currency !== "gbp") throw new Error(`Invoice comes to ${invoice.total} ${invoice.currency}, not ${bill.totalMinor} gbp`);
      // From here Stripe tries again by itself, on the days set in its dashboard.
      invoice = await stripe<Invoice>(config, "POST", `/v1/invoices/${path(invoiceId)}/finalize`, { auto_advance: "true" });
    }
    await progress(invoiceId, invoice.hosted_invoice_url ?? null, true, null);
    await pay(pool, config, invoiceId);
    return true;
  } catch (error) {
    await progress(null, null, false, error instanceof Error ? error.message : "Unknown error");
    console.error("An operator's bill could not be sent", { billId: bill.id });
    return false;
  }
}

async function sendBills(pool: Pool, config: BillingConfig, operatorId: string | null): Promise<number> {
  const deadline = Date.now() + BUDGET_MS;
  let sent = 0;
  for (let tries = 0; tries < MAX_PER_RUN && Date.now() < deadline; tries += 1) {
    const bill = (await pool.query<{ bill: Claim | null }>("SELECT commune_private.claim_operator_bill($1) AS bill", [operatorId])).rows[0]?.bill;
    if (!bill) break;
    if (await sendBill(pool, config, bill)) sent += 1;
  }
  return sent;
}

/** Tries everything an operator owes on the card they have now. */
async function payWhatIsOwed(pool: Pool, config: BillingConfig, operatorId: string): Promise<boolean> {
  const { rows } = await pool.query<{ invoice_id: string }>(
    "SELECT invoice_id FROM commune_private.operator_bills WHERE operator_id = $1 AND status = 'open' AND sent_at IS NOT NULL ORDER BY month", [operatorId]);
  for (const { invoice_id: invoiceId } of rows) await pay(pool, config, invoiceId);
  await sendBills(pool, config, operatorId);
  return (await pool.query("SELECT 1 FROM commune_private.operator_bills WHERE operator_id = $1 AND status = 'open'", [operatorId])).rowCount === 0;
}

const notThere = (error: unknown) => ["42883", "42P01"].includes(String((error as { code?: unknown }).code));

/** The timer's part: this month's bills, and the reminder a week before homes pause. Never holds up an email. */
export async function runOperatorBilling(pool: Pool, config: BillingConfig | null): Promise<{ processed: number; waiting: number | null }> {
  if (!config) return { processed: 0, waiting: 0 };
  try {
    await pool.query("SELECT commune_private.make_operator_bills()");
    await pool.query("SELECT commune_private.queue_payment_reminders()");
    const processed = await sendBills(pool, config, null);
    // The first few tries come from the timer's quick checks. After that the
    // six-hourly one does, so a long fault never keeps the database awake.
    const { rows } = await pool.query<{ waiting: number }>(`
      SELECT count(*)::integer AS waiting FROM commune_private.operator_bills b JOIN commune_private.operator_payers p ON p.operator_id = b.operator_id AND p.card_last4 IS NOT NULL
      WHERE b.status = 'open' AND b.sent_at IS NULL AND b.attempts < 4`);
    return { processed, waiting: rows[0]?.waiting ?? 0 };
  } catch (error) {
    if (notThere(error)) return { processed: 0, waiting: 0 };
    console.error("Operators' bills could not be run", error);
    return { processed: 0, waiting: null };
  }
}

type Payer = { operatorId: string; name: string; email: string; customerId: string | null };

/** The two buttons on the billing page: add or change the card (answers with Stripe's page), and try the payment again. */
export async function operatorBilling(pool: Pool, config: BillingConfig | null, userId: string, request: Request, headers: Record<string, string>): Promise<Response> {
  const no = (status: number, error: string) => Response.json({ error }, { status, headers });
  if (!config) return no(503, "Payments haven’t opened yet.");
  let action: unknown;
  try {
    const body = await request.text();
    if (body.length > 1024) return no(400, "Invalid request");
    action = (JSON.parse(body) as { action?: unknown } | null)?.action;
  } catch {
    return no(400, "Invalid request");
  }
  if (action !== "card" && action !== "pay") return no(400, "Invalid request");
  const payer = (await pool.query<{ payer: Payer | null }>("SELECT commune_private.operator_payer($1) AS payer", [userId])).rows[0]?.payer;
  if (!payer?.email) return no(403, "Your role doesn’t cover this. Ask an owner on your team.");
  try {
    if (action === "pay") return Response.json({ paid: await payWhatIsOwed(pool, config, payer.operatorId) }, { headers });
    let customer = payer.customerId;
    if (!customer) {
      const made = await stripe<{ id: string }>(config, "POST", "/v1/customers", { name: payer.name, email: payer.email, "metadata[operator]": payer.operatorId }, `commune-customer/${payer.operatorId}`);
      customer = (await pool.query<{ id: string }>("SELECT commune_private.save_operator_customer($1, $2) AS id", [payer.operatorId, made.id])).rows[0]!.id;
    }
    const session = await stripe<{ url: string }>(config, "POST", "/v1/checkout/sessions", {
      mode: "setup", customer, "payment_method_types[0]": "card", "metadata[user]": userId,
      success_url: `${config.appUrl}/operators/billing?card=added`, cancel_url: `${config.appUrl}/operators/billing`,
    });
    return Response.json({ url: session.url }, { headers });
  } catch (error) {
    console.error("Stripe did not answer the billing page", error instanceof Error ? error.message : error);
    return no(502, "The payment service didn’t answer. Try again in a minute.");
  }
}

/** Whether Stripe signed this body, within five minutes. Any one of several signatures counts, as a secret can be changed over. */
export function stripeSigned(secret: string, header: string | null, body: Buffer, now: number): boolean {
  const parts = (header ?? "").split(",").map((part) => part.trim().split("="));
  const at = parts.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d{1,12}$/.test(at) || Math.abs(now / 1000 - Number(at)) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${at}.`).update(body).digest();
  return parts.some(([name, value]) => name === "v1" && /^[0-9a-f]{64}$/.test(value ?? "") && timingSafeEqual(Buffer.from(value!, "hex"), expected));
}

type StripeEvent = { id?: unknown; type?: unknown; data?: { object?: Record<string, unknown> } };
type SetupIntent = { payment_method?: { id: string; card?: { brand: string; last4: string } } | null };
const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };

export async function stripeWebhook(pool: Pool, config: BillingConfig | null, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  if (!config) return new Response("Webhook not configured", { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  if (!stripeSigned(config.webhookSecret, request.headers.get("stripe-signature"), body, Date.now())) return new Response("Invalid signature", { status: 400 });
  let event: StripeEvent;
  try {
    event = JSON.parse(body.toString("utf8")) as StripeEvent;
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  const object = event.data?.object;
  if (typeof event.id !== "string" || typeof event.type !== "string" || !object) return new Response("Invalid payload", { status: 400 });
  try {
    if (event.type === "checkout.session.completed" && object.mode === "setup" && typeof object.setup_intent === "string" && typeof object.customer === "string") {
      const known = (await pool.query<{ operator_id: string }>("SELECT operator_id FROM commune_private.operator_payers WHERE customer_id = $1", [object.customer])).rows[0];
      if (!known) return Response.json({ received: true });
      const { payment_method: method } = await stripe<SetupIntent>(config, "GET", `/v1/setup_intents/${path(object.setup_intent)}`, { "expand[0]": "payment_method" });
      if (!method?.card) return Response.json({ received: true });
      await stripe(config, "POST", `/v1/customers/${path(object.customer)}`, { "invoice_settings[default_payment_method]": method.id });
      const user = (object.metadata as Record<string, string> | undefined)?.user ?? null;
      await pool.query("SELECT commune_private.record_operator_card($1, $2, $3, $4, $5)", [event.id, object.customer, BRANDS[method.card.brand] ?? "Card", method.card.last4, user]);
      // The card is saved whatever happens next; Stripe or the timer tries again.
      await payWhatIsOwed(pool, config, known.operator_id).catch((error: unknown) => console.error("What was owed could not be tried on a new card", error instanceof Error ? error.message : error));
    } else if (["invoice.paid", "invoice.payment_failed", "invoice.payment_action_required"].includes(event.type) && typeof object.id === "string") {
      const url = typeof object.hosted_invoice_url === "string" ? object.hosted_invoice_url : null;
      await pool.query("SELECT commune_private.record_operator_payment($1, $2, $3, $4)", [event.id, object.id, event.type === "invoice.paid", url]);
    }
    return Response.json({ received: true });
  } catch (error) {
    // Anything but a 2xx and Stripe sends it again.
    console.error("A Stripe event could not be recorded", { type: event.type, message: error instanceof Error ? error.message : "unknown" });
    return new Response("Could not record the event", { status: 500 });
  }
}
