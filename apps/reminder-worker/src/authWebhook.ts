import { compactVerify, createRemoteJWKSet, errors } from "jose";
import { type CodePurpose, type LinkPurpose, renderCodeEmail, renderLinkEmail } from "./authEmails.ts";

// Neon Auth hands its sign-in codes and links to this worker instead of
// emailing them itself (its webhook events send.otp and send.magic_link).
// https://neon.com/docs/auth/guides/webhooks
//
// Nothing here opens the database: signing in must not wait for it to wake.
//
// Whatever this answers, the person is told a code is on its way: Neon Auth
// does not pass a failure on, because that would reveal who has an account.
// So a send that fails is tried again here for as long as one delivery may
// take, and a 503 then makes Neon Auth deliver again, three times in all.
// Every try carries the same idempotency key, so only one email can go.

const TOLERANCE_MS = 5 * 60_000;
const MAX_BODY_BYTES = 64 * 1024;
/** From arrival to answer. Must stay under the webhook's timeout_seconds (5), so the answer is heard. */
const BUDGET_MS = 4_000;
const RETRY_WAITS_MS = [250, 750, 1_500];

type Mail = { apiKey: string; from: string };
type Settings = { mail: Mail; jwksUrl: string | undefined };
type AuthEvent = {
  event_id?: unknown;
  event_type?: unknown;
  timestamp?: unknown;
  user?: { email?: unknown } | null;
  event_data?: Record<string, unknown> | null;
};

const LINK_PURPOSES = new Set<unknown>(["sign-in", "email-verification", "forget-password"]);
// Kept for the life of the process, like the keys the worker checks sign-ins with.
const keysByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Neon Auth's signature could not be checked just now, which says nothing about the request. */
class KeysUnavailable extends Error {}

/**
 * Whether Neon Auth signed this body, recently. The signature is a detached
 * JWS over "{timestamp}.{base64url(body)}", made with a key from its JWKS.
 */
export async function signedByNeonAuth(headers: Headers, body: Buffer, jwksUrl: string, now = Date.now()): Promise<boolean> {
  const [protectedHeader, detached, signature, ...rest] = (headers.get("neon-better-auth-signature") ?? "").split(".");
  const kid = headers.get("neon-better-auth-signature-kid");
  const timestamp = headers.get("neon-better-auth-timestamp") ?? "";
  if (!protectedHeader || detached !== "" || !signature || rest.length || !kid || !/^[0-9]{1,16}$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp)) > TOLERANCE_MS) return false;
  let keys = keysByUrl.get(jwksUrl);
  if (!keys) keysByUrl.set(jwksUrl, keys = createRemoteJWKSet(new URL(jwksUrl), { timeoutDuration: 2_500 }));
  const findKey = keys;
  const payload = Buffer.from(`${timestamp}.${body.toString("base64url")}`).toString("base64url");
  try {
    await compactVerify(`${protectedHeader}.${payload}.${signature}`, async (header, token) => {
      try {
        return await findKey({ ...header, alg: "EdDSA", kid }, token);
      } catch (error) {
        // A key that isn't in the list is a bad signature. Not getting the list is not.
        if (error instanceof errors.JWKSNoMatchingKey) throw error;
        throw new KeysUnavailable("Neon Auth's signing keys could not be read", { cause: error });
      }
    }, { algorithms: ["EdDSA"] });
    return true;
  } catch (error) {
    if (error instanceof KeysUnavailable) throw error;
    return false;
  }
}

/** The email an event asks for, or null for one this worker cannot send. */
function compose(event: AuthEvent, validForMs: number) {
  const data = event.event_data ?? {};
  if (event.event_type === "send.otp") {
    if (typeof data.otp_code !== "string" || data.otp_type === "phone-number" || data.delivery_preference === "sms") return null;
    // A first code makes the account, so an address without one is signing up.
    const purpose: CodePurpose = data.otp_type === "email-verification" ? "sign-up"
      : data.otp_type === "forget-password" ? "new-password"
      : data.otp_type !== "sign-in" ? "unknown"
      : data.user_exists === false ? "sign-up" : "sign-in";
    return renderCodeEmail({ code: data.otp_code, purpose, validForMs });
  }
  if (event.event_type === "send.magic_link" && typeof data.link_url === "string" && LINK_PURPOSES.has(data.link_type)) {
    return renderLinkEmail({ url: data.link_url, purpose: data.link_type as LinkPurpose, validForMs });
  }
  return null;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends before the deadline. "refused" means another try could not succeed. */
async function send(mail: Mail, eventId: string, message: object, deadline: number): Promise<"sent" | "refused" | "failed"> {
  const body = JSON.stringify(message);
  for (let attempt = 0; ; attempt += 1) {
    let reason: unknown;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${mail.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `commune-auth/${eventId}` },
        body,
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      const result = await response.json().catch(() => null) as { id?: unknown; name?: unknown } | null;
      if (response.ok && typeof result?.id === "string") return "sent";
      // The provider's error name only: its message can repeat the address.
      reason = { status: response.status, name: result?.name };
      if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
        console.error("Sign-in email refused by the provider", reason);
        return "refused";
      }
    } catch (error) {
      reason = { name: (error as Error).name };
    }
    const wait = RETRY_WAITS_MS[attempt];
    if (wait === undefined || Date.now() + wait >= deadline) {
      console.error("Sign-in email not sent", reason);
      return "failed";
    }
    await pause(wait);
  }
}

export async function neonAuthWebhook(request: Request, settings: Settings): Promise<Response> {
  const deadline = Date.now() + BUDGET_MS;
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  if (!settings.jwksUrl) {
    console.error("Neon Auth webhook needs NEON_AUTH_JWKS_URL");
    return new Response("Webhook not configured", { status: 503 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  try {
    if (!await signedByNeonAuth(request.headers, body, settings.jwksUrl)) return new Response("Invalid signature", { status: 401 });
  } catch (error) {
    console.error("Neon Auth webhook could not be checked", { name: ((error as Error).cause as Error | undefined)?.name });
    return new Response("Could not check the signature", { status: 503 });
  }
  let event: AuthEvent | null;
  try {
    event = JSON.parse(body.toString("utf8"));
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  // Events this worker was not asked to handle are acknowledged and ignored.
  if (event?.event_type !== "send.otp" && event?.event_type !== "send.magic_link") return Response.json({ received: true });
  const email = event.user?.email;
  const asked = Date.parse(String(event.timestamp));
  const expires = Date.parse(String(event.event_data?.expires_at));
  if (typeof event.event_id !== "string" || !/^[\w-]{1,128}$/.test(event.event_id)
    || typeof email !== "string" || email.length > 320 || !/^[^\s@<>",;]+@[^\s@<>",;]+$/.test(email)) {
    console.error("Neon Auth webhook payload was not usable", { type: event.event_type });
    return new Response("Invalid payload", { status: 400 });
  }
  let content: ReturnType<typeof compose>;
  try {
    // Measured from when it was asked for, so that a retried delivery builds
    // the same email: the idempotency key requires it.
    content = compose(event, expires - asked);
  } catch {
    content = null;
  }
  if (!content) {
    console.error("Neon Auth asked for an email this worker cannot send",
      { type: event.event_type, kind: event.event_data?.otp_type ?? event.event_data?.link_type });
    return new Response("Not supported", { status: 422 });
  }
  const outcome = await send(settings.mail, event.event_id, { from: settings.mail.from, to: [email], ...content }, deadline);
  if (outcome === "sent") return Response.json({ sent: true });
  return new Response("Email not sent", { status: outcome === "refused" ? 422 : 503 });
}
