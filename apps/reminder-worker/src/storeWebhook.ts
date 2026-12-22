import { createHash, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";

// RevenueCat reports App Store, Google Play and web subscription changes by
// webhook. It sends the Authorization header value set on the webhook in its
// dashboard; the same value is this worker's REVENUECAT_WEBHOOK_AUTH secret.
// Each event is recorded once by commune_private.record_store_event (0049),
// which updates the host's plan. RevenueCat retries anything but a 2xx, so a
// database failure answers 500 and a retried delivery is recognised by id.

const MAX_BODY_BYTES = 256 * 1024;

/** Whether the request carries the configured Authorization value. Compared by hash, in constant time. */
export function storeWebhookAuthorised(expected: string | undefined, given: string | null): boolean {
  if (!expected || expected.length < 24 || !given) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b);
}

export async function revenueCatWebhook(pool: Pool, request: Request, secret: string | undefined): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  if (!secret || secret.length < 24) {
    console.error("RevenueCat webhook needs REVENUECAT_WEBHOOK_AUTH, at least 24 characters, set as the webhook's Authorization header");
    return new Response("Webhook not configured", { status: 503 });
  }
  if (!storeWebhookAuthorised(secret, request.headers.get("authorization"))) return new Response("Unauthorised", { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  let event: unknown;
  try {
    event = (JSON.parse(body.toString("utf8")) as { event?: unknown } | null)?.event;
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  const fields = event as { id?: unknown; type?: unknown; app_user_id?: unknown } | null | undefined;
  if (!fields || typeof fields !== "object" || typeof fields.id !== "string" || typeof fields.type !== "string" || typeof fields.app_user_id !== "string") {
    return new Response("Invalid payload", { status: 400 });
  }
  try {
    const { rows } = await pool.query<{ outcome: string }>("SELECT commune_private.record_store_event($1::jsonb) AS outcome", [JSON.stringify(event)]);
    return Response.json({ received: true, outcome: rows[0]?.outcome ?? null });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    // A malformed event is not worth retrying; anything else is.
    if (code === "22023" || code === "22P02" || code === "22003") return new Response("Invalid event", { status: 400 });
    console.error("RevenueCat webhook could not be recorded", { code });
    return new Response("Could not record the event", { status: 500 });
  }
}
