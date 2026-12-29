import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Pool } from "pg";
import { neonAuthWebhook } from "./authWebhook.ts";
import { renderReminderEmail } from "./email.ts";
import { InvitationEmailError, sendInvitationEmail } from "./invitations.ts";
import { eraseHomeFiles, type FileStore, fileId, homeFile } from "./homeFiles.ts";
import { formatMoney } from "./money.ts";
import { billingConfig, operatorBilling, runOperatorBilling, stripeWebhook } from "./operatorBilling.ts";
import { sendOperatorEmails } from "./operatorEmails.ts";
import { sendPhoneAlerts } from "./phoneAlerts.ts";
import { sendPlanNotices } from "./planNotices.ts";
import { jobPath, repairJob } from "./repairJobs.ts";
import { type UnsubscribeConfig, unsubscribeConfig, unsubscribePage, unsubscribeRecipient, unsubscribeUrl } from "./unsubscribe.ts";
import { revenueCatWebhook } from "./storeWebhook.ts";
import { resendWebhook } from "./webhooks.ts";

// The email sender itself, apart from where it runs. src/index.ts runs it as a
// Neon Function and src/cloudflare.ts as a Cloudflare Worker: each supplies
// the database pool and the settings, and decides what may start a sweep.

type Outbox = {
  reminder_id: string;
  attempts: number;
  payload: EmailPayload | null;
  payload_amount_minor: string | null;
};

type EmailPayload = {
  from: string;
  to: [string];
  subject: string;
  text: string;
  // Previously frozen text-only payloads must remain replayable unchanged.
  html?: string;
  headers?: Record<string, string>;
};

type ReminderDetails = {
  kind: "nudge" | "chase";
  recipient_user_id: string;
  outstanding_minor: string | null;
  commune_name: string;
  currency: string;
  sender_name: string;
  recipient_email: string | null;
  recipient_verified: boolean;
  member_active: boolean;
  label: string | null;
  email_reminders: boolean | null;
  recipient_suppressed: boolean;
  still_due: boolean;
};

const MAX_SCHEDULED_BATCH = 100;
const SCHEDULED_CONCURRENCY = 4;
const SCHEDULED_BUDGET_MS = 30_000;
// Signing keys are public and the same for every request, so one copy per
// address is kept for the life of the process.
const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

type MailConfig = { apiKey: string; from: string; appUrl: string; unsubscribe: UnsubscribeConfig | null; invitesFrom?: string };

/** Settings, read when a request arrives (a test changes them between calls). */
export type WorkerEnv = Record<string, string | undefined>;

export type SweepResult = {
  processed: number;
  pruned: unknown;
  /** Emails still due another try after this sweep, or null if that could not be counted. */
  waiting: number | null;
};

export const NOT_CONFIGURED = "Reminder worker is missing RESEND_API_KEY, RESEND_FROM, or APP_URL";

/** `files` is where repair photos and certificates are kept. Without it they are refused. */
export function createWorker(pool: Pool, env: WorkerEnv, files: FileStore | null = null) {
  // Set when a send failed and was left for a later sweep to try again.
  let retryDue = false;

  function mailConfig(): MailConfig | null {
    const { RESEND_API_KEY, RESEND_FROM, RESEND_INVITES_FROM, APP_URL } = env;
    if (!RESEND_API_KEY || !RESEND_FROM || !APP_URL) return null;
    const url = new URL(APP_URL);
    if (url.protocol !== "https:") throw new Error("APP_URL must use HTTPS");
    // Without UNSUBSCRIBE_SECRET and WORKER_PUBLIC_URL, emails point to Settings only.
    // Invitations may come from their own address (RESEND_INVITES_FROM).
    return { apiKey: RESEND_API_KEY, from: RESEND_FROM, appUrl: url.origin, unsubscribe: unsubscribeConfig(env),
      ...(RESEND_INVITES_FROM ? { invitesFrom: RESEND_INVITES_FROM } : {}) };
  }

  async function claimNext(reminderId: string | null = null): Promise<Outbox | null> {
    // The row update is atomic across concurrent scheduled invocations. A stale
    // sending row is retried only inside Resend's 24-hour idempotency window.
    const { rows } = await pool.query<Outbox>(`
      WITH candidate AS (
        SELECT reminder_id FROM public.reminder_email_outbox
        WHERE (
          (status IN ('pending', 'failed') AND next_attempt_at <= now())
          OR (status = 'sending' AND updated_at < now() - interval '5 minutes')
        )
          AND ($1::uuid IS NULL OR reminder_id = $1::uuid)
          AND attempts < 5
          AND created_at > now() - interval '23 hours'
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED LIMIT 1
      )
      UPDATE public.reminder_email_outbox q
        SET status = 'sending', attempts = q.attempts + 1,
            updated_at = now(), last_error = NULL
      FROM candidate WHERE q.reminder_id = candidate.reminder_id
      RETURNING q.reminder_id, q.attempts, q.payload, q.payload_amount_minor::text
    `, [reminderId]);
    return rows[0] ?? null;
  }

  async function expireUnsendable() {
    // Resend remembers an idempotency key for 24 hours. After 23 hours an
    // uncertain send needs manual review, not an automatic duplicate risk.
    await pool.query(`
      UPDATE public.reminder_email_outbox
        SET status = 'failed', attempts = 5,
            last_error = 'Email retry window expired; inspect provider before retrying',
            updated_at = now()
        WHERE status NOT IN ('sent', 'suppressed')
          AND created_at <= now() - interval '23 hours'
          AND (status <> 'sending'
            OR updated_at < now() - interval '5 minutes')
          AND (attempts < 5 OR status = 'sending')
    `);
    // A crash after claiming the final try must not leave a permanent lease.
    await pool.query(`
      UPDATE public.reminder_email_outbox
        SET status = 'failed',
            last_error = 'Maximum email attempts reached; inspect provider',
            updated_at = now()
        WHERE status = 'sending' AND attempts >= 5
          AND updated_at < now() - interval '5 minutes'
    `);
  }

  async function loadReminderDetails(reminderId: string) {
    const { rows } = await pool.query<ReminderDetails>(`
      SELECT r.kind, r.recipient_user_id, c.name AS commune_name,
        c.currency, sender.name AS sender_name,
        recipient.email AS recipient_email,
        recipient."emailVerified" AS recipient_verified,
        EXISTS (
          SELECT 1 FROM public.commune_members m
          WHERE m.commune_id = r.commune_id
            AND m.user_id = r.recipient_user_id AND m.active
        ) AS member_active,
        pref.email_reminders,
        EXISTS (
          SELECT 1 FROM public.email_suppressions x
          WHERE x.email = lower(recipient.email)
        ) AS recipient_suppressed,
        CASE WHEN r.kind = 'nudge'
          -- voided_at arrives with migration 0017. Reading it through to_jsonb
          -- keeps this query valid on a database that has not had it applied.
          THEN coalesce(s.amount_minor > s.settled_minor AND (to_jsonb(e) ->> 'voided_at') IS NULL, false)
          ELSE coalesce(fc.cancelled_at IS NULL AND f.archived_at IS NULL AND fc.amount_minor > paid.total, false)
        END AS still_due,
        (CASE WHEN r.kind = 'nudge'
          THEN s.amount_minor - s.settled_minor
          ELSE fc.amount_minor - paid.total
        END)::text AS outstanding_minor,
        CASE WHEN r.kind = 'nudge' THEN e.title ELSE f.name END AS label
      FROM public.reminders r
      JOIN public.communes c ON c.id = r.commune_id
      JOIN neon_auth."user" sender ON sender.id = r.sender_user_id::uuid
      JOIN neon_auth."user" recipient ON recipient.id = r.recipient_user_id::uuid
      LEFT JOIN public.notification_preferences pref
        ON pref.user_id = r.recipient_user_id
      LEFT JOIN public.expense_shares s
        ON r.kind = 'nudge' AND s.id = r.source_id
      LEFT JOIN public.expenses e ON e.id = s.expense_id
      LEFT JOIN public.fund_commitments fc
        ON r.kind = 'chase' AND fc.id = r.source_id
      LEFT JOIN public.funds f ON f.id = fc.fund_id
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(amount_minor), 0) AS total
        FROM public.fund_contributions
        WHERE commitment_id = fc.id AND voided_at IS NULL
      ) paid ON true
      WHERE r.id = $1
    `, [reminderId]);
    return rows[0] ?? null;
  }

  function isDeliverable(detail: ReminderDetails | null): detail is ReminderDetails & {
    recipient_email: string;
    outstanding_minor: string;
  } {
    // An address the provider reported as bouncing or complaining is skipped
    // exactly like one whose owner turned reminder emails off, so a sender
    // cannot tell the two apart.
    return !!detail && detail.still_due &&
      detail.member_active && detail.recipient_verified &&
      detail.email_reminders !== false && !detail.recipient_suppressed &&
      !!detail.recipient_email && !!detail.outstanding_minor;
  }

  async function suppress(reminderId: string, attempt: number) {
    await pool.query(`
      UPDATE public.reminder_email_outbox
        SET status = 'suppressed', updated_at = now()
      WHERE reminder_id = $1 AND status = 'sending' AND attempts = $2
    `, [reminderId, attempt]);
  }

  async function buildPayload(
    reminderId: string,
    attempt: number,
    detail: ReminderDetails & {
      recipient_email: string;
      outstanding_minor: string;
    },
    config: MailConfig,
  ) {
    const amount = formatMoney(Number(detail.outstanding_minor), detail.currency);
    const unsubscribe = config.unsubscribe ? unsubscribeUrl(config.unsubscribe, detail.recipient_user_id) : undefined;
    const content = renderReminderEmail({
      kind: detail.kind,
      senderName: detail.sender_name,
      communeName: detail.commune_name,
      label: detail.label ?? detail.commune_name,
      amount,
      appUrl: config.appUrl,
      unsubscribeUrl: unsubscribe,
    });
    const payload: EmailPayload = {
      from: config.from,
      to: [detail.recipient_email],
      ...content,
      // One-click unsubscribe (RFC 8058): mail apps show their own button.
      ...(unsubscribe ? { headers: {
        "List-Unsubscribe": `<${unsubscribe}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      } } : {}),
    };
    // Freeze the exact request before calling Resend. Replays must send the same
    // body with the same idempotency key, even if a name or amount changes.
    const saved = await pool.query(`
      UPDATE public.reminder_email_outbox
        SET payload = $2::jsonb, payload_amount_minor = $3,
            updated_at = now()
        WHERE reminder_id = $1 AND payload IS NULL
          AND status = 'sending' AND attempts = $4
        RETURNING reminder_id
    `, [reminderId, JSON.stringify(payload), detail.outstanding_minor, attempt]);
    return saved.rowCount === 1 ? payload : null;
  }

  async function markFailure(reminderId: string, attempt: number, message: string) {
    retryDue = true;
    await pool.query(`
      UPDATE public.reminder_email_outbox
        SET status = 'failed', last_error = left($2, 500),
            next_attempt_at = now() + make_interval(
              mins => least(power(2, attempts)::integer, 60)
            ), updated_at = now()
        WHERE reminder_id = $1 AND status = 'sending' AND attempts = $3
    `, [reminderId, message, attempt]);
  }

  async function sendOne(config: MailConfig, reminderId: string | null = null) {
    const item = await claimNext(reminderId);
    if (!item) return false;
    try {
      // A retry must re-check live obligation and preference state, even when
      // its original payload is frozen for the provider's idempotency key.
      const detail = await loadReminderDetails(item.reminder_id);
      if (!isDeliverable(detail)) {
        await suppress(item.reminder_id, item.attempts);
        return true;
      }
      // An earlier attempt may have reached Resend before its response was lost.
      // Reuse its exact body and key only while it still describes the current
      // amount and verified recipient; otherwise suppress rather than misstate it.
      if (item.payload && (
        item.payload_amount_minor !== detail.outstanding_minor ||
        item.payload.to[0] !== detail.recipient_email
      )) {
        await suppress(item.reminder_id, item.attempts);
        return true;
      }
      const payload = item.payload ??
        await buildPayload(item.reminder_id, item.attempts, detail, config);
      if (!payload) return true;
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `commune-reminder/${item.reminder_id}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await response.json() as { id?: string; message?: string };
      if (!response.ok || !body.id) {
        throw new Error(`Email provider returned HTTP ${response.status}: ${body.message ?? "unknown"}`);
      }
      await pool.query(`
        UPDATE public.reminder_email_outbox
          SET status = 'sent', provider_message_id = $2,
              updated_at = now(), last_error = NULL
          WHERE reminder_id = $1 AND status = 'sending' AND attempts = $3
      `, [item.reminder_id, body.id, item.attempts]);
      return true;
    } catch (error) {
      await markFailure(item.reminder_id, item.attempts,
        error instanceof Error ? error.message : "Unknown delivery error");
      console.error("Reminder email failed", { reminderId: item.reminder_id });
      return true;
    }
  }

  function dispatchCors(request: Request, appUrl: string, methods = "POST, OPTIONS"): Record<string, string> | null {
    const origin = request.headers.get("origin");
    if (!origin) return {};
    const allowed = [appUrl, ...(env.APP_ORIGINS ?? "").split(",")
      .map((value) => value.trim()).filter(Boolean)];
    if (!allowed.includes(origin)) return null;
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": methods,
      "Vary": "Origin",
    };
  }

  async function verifiedSender(request: Request): Promise<string | null> {
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return null;
    const authUrl = env.NEON_AUTH_BASE_URL;
    const jwksUrl = env.NEON_AUTH_JWKS_URL;
    if (!authUrl || !jwksUrl) return null;
    try {
      let jwks = jwksByUrl.get(jwksUrl);
      if (!jwks) jwksByUrl.set(jwksUrl, jwks = createRemoteJWKSet(new URL(jwksUrl)));
      const issuer = new URL(authUrl).origin;
      const { payload } = await jwtVerify(authorization.slice(7), jwks, {
        issuer, audience: issuer,
      });
      return payload.emailVerified === true && typeof payload.sub === "string"
        ? payload.sub : null;
    } catch {
      return null;
    }
  }

  async function dispatch(request: Request, config: MailConfig): Promise<Response> {
    const headers = dispatchCors(request, config.appUrl);
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers });
    const senderId = await verifiedSender(request);
    if (!senderId) return new Response("Unauthorized", { status: 401, headers });
    let reminderId: unknown;
    try {
      reminderId = (await request.json() as { reminderId?: unknown }).reminderId;
    } catch {
      return new Response("Invalid request", { status: 400, headers });
    }
    if (typeof reminderId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reminderId)) {
      return new Response("Invalid reminder", { status: 400, headers });
    }
    const sender = await pool.query<{ sender_user_id: string }>(
      "SELECT sender_user_id FROM public.reminders WHERE id = $1", [reminderId],
    );
    if (sender.rows[0]?.sender_user_id !== senderId) {
      return new Response("Reminder not found", { status: 404, headers });
    }
    await sendOne(config, reminderId);
    // The same answer whether an email went or the recipient turned email off:
    // that choice is theirs to keep private (the snapshot hides it too).
    return Response.json({ accepted: true }, { headers });
  }

  async function unsubscribe(request: Request, config: MailConfig): Promise<Response> {
    const settingsOnly = "Turn reminder emails off in Commune settings instead.";
    if (!config.unsubscribe) return unsubscribePage("This link doesn’t work", settingsOnly, config.appUrl, undefined, 404);
    const userId = unsubscribeRecipient(config.unsubscribe, request.url);
    if (!userId) return unsubscribePage("This link doesn’t work", settingsOnly, config.appUrl, undefined, 400);
    if (request.method === "GET") {
      // Opening the link only asks: link checkers in mail apps open links too.
      const self = new URL(request.url);
      return unsubscribePage("Turn off reminder emails?",
        "You will stop getting an email when someone in a commune sends you a reminder. Reminders still appear in Commune.",
        config.appUrl, { action: `${self.pathname}${self.search}`, label: "Turn off reminder emails" });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
    await pool.query(`
      INSERT INTO public.notification_preferences (user_id, email_reminders)
      VALUES ($1, false)
      ON CONFLICT (user_id) DO UPDATE SET email_reminders = false, updated_at = now()
    `, [userId]);
    return unsubscribePage("Reminder emails are off", "You can turn them back on in Commune settings at any time.", config.appUrl);
  }

  async function drainScheduled(config: MailConfig): Promise<number> {
    const deadline = Date.now() + SCHEDULED_BUDGET_MS;
    let claimed = 0;
    let processed = 0;
    await Promise.all(Array.from({ length: SCHEDULED_CONCURRENCY }, async () => {
      while (claimed < MAX_SCHEDULED_BATCH && Date.now() < deadline) {
        claimed += 1;
        if (!await sendOne(config)) break;
        processed += 1;
      }
    }));
    return processed;
  }

  async function dispatchInvitation(request: Request, config: MailConfig) {
    const headers = dispatchCors(request, config.appUrl);
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers });
    const sender = await verifiedSender(request);
    if (!sender) return Response.json({ error: "Sign in with a verified account." }, { status: 401, headers });
    try {
      const body = await request.text();
      if (body.length > 1024) return Response.json({ error: "Invalid invitation." }, { status: 400, headers });
      const token = (JSON.parse(body) as { token?: unknown }).token;
      if (typeof token !== "string") return Response.json({ error: "Invalid invitation." }, { status: 400, headers });
      return Response.json(await sendInvitationEmail(pool, sender, token, config), { headers: { ...headers, "Cache-Control": "no-store" } });
    } catch (error) {
      const known = error instanceof InvitationEmailError;
      return Response.json({ error: known ? error.message : "Could not send the invitation email." }, { status: known ? error.status : 500, headers });
    }
  }

  // Sends the operator emails and phone alerts this person's own action has just queued. It
  // says nothing about who they went to, or whether any did.
  async function dispatchOperator(request: Request, config: MailConfig): Promise<Response> {
    const headers = dispatchCors(request, config.appUrl);
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers });
    const sender = await verifiedSender(request);
    if (!sender) return new Response("Unauthorized", { status: 401, headers });
    const [emails, alerts] = await Promise.all([sendOperatorEmails(pool, config, sender), sendPhoneAlerts(pool, env.EXPO_ACCESS_TOKEN, sender)]);
    if (emails.waiting !== 0 || alerts.waiting !== 0) retryDue = true;
    return Response.json({ accepted: true }, { headers });
  }

  /** Adding a card and paying what is owed. An email it causes goes out with it. */
  async function billing(request: Request, config: MailConfig): Promise<Response> {
    const headers = dispatchCors(request, config.appUrl);
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers });
    const person = await verifiedSender(request);
    if (!person) return Response.json({ error: "Sign in again to do this." }, { status: 401, headers });
    return operatorBilling(pool, billingConfig(env), person, request, headers);
  }

  async function serveFile(request: Request, config: MailConfig, id: string): Promise<Response> {
    const headers = dispatchCors(request, config.appUrl, "GET, PUT, OPTIONS");
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (!files) return Response.json({ error: "Photos and files are not switched on yet." }, { status: 503, headers });
    const person = await verifiedSender(request);
    if (!person) return Response.json({ error: "Sign in again to open this." }, { status: 401, headers });
    return homeFile(pool, files, request, id, person, headers);
  }

  /** One repair, for whoever its landlord gave the link to. Nobody signs in. */
  async function serveJob(request: Request, config: MailConfig, job: { token: string; photo: boolean }): Promise<Response> {
    const headers = dispatchCors(request, config.appUrl, "GET, POST, OPTIONS");
    if (!headers) return new Response("Forbidden origin", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const { response, answered } = await repairJob(pool, files, request, job, headers);
    // Nobody signed in has an app open to ask for these, so they go now.
    if (answered && (await sendPhoneAlerts(pool, env.EXPO_ACCESS_TOKEN)).waiting !== 0) retryDue = true;
    return response;
  }

  /**
   * Answers a request for one of the worker's routes, or null when the path
   * is not one of them (the caller decides what else, if anything, it serves).
   */
  async function route(request: Request): Promise<Response | null> {
    const pathname = new URL(request.url).pathname;
    // Provider events need only their own signing secret, not the mail settings.
    if (pathname === "/webhooks/resend") {
      return resendWebhook(pool, request, env.RESEND_WEBHOOK_SECRET);
    }
    if (pathname === "/webhooks/revenuecat") {
      return revenueCatWebhook(pool, request, env.REVENUECAT_WEBHOOK_AUTH);
    }
    if (pathname === "/webhooks/stripe") {
      const response = await stripeWebhook(pool, billingConfig(env), request);
      // A failed payment queues an email: the timer's next check sends it.
      if (response.ok) retryDue = true;
      return response;
    }
    const config = mailConfig();
    if (!config) {
      console.error(NOT_CONFIGURED);
      return new Response("Mail provider not configured", { status: 503 });
    }
    // Sign-in codes and new password links, which Neon Auth hands over to send.
    if (pathname === "/webhooks/neon-auth") {
      return neonAuthWebhook(request, { mail: config, jwksUrl: env.NEON_AUTH_JWKS_URL });
    }
    if (pathname === "/invite") return dispatchInvitation(request, config);
    if (pathname === "/dispatch-operator") return dispatchOperator(request, config);
    if (pathname === "/operator-billing") return billing(request, config);
    const file = fileId(pathname);
    if (file) return serveFile(request, config, file);
    const job = jobPath(pathname);
    if (job) return serveJob(request, config, job);
    if (pathname === "/unsubscribe") return unsubscribe(request, config);
    if (pathname !== "/dispatch") return null;
    try {
      return await dispatch(request, config);
    } catch (error) {
      // The reminder may be sitting unsent in the outbox: a sweep must look.
      retryDue = true;
      throw error;
    }
  }

  /**
   * Sends what is waiting in the outbox, gives up on what can no longer be
   * sent safely, and tidies old delivery records. Null without mail settings.
   */
  async function sweep(): Promise<SweepResult | null> {
    const config = mailConfig();
    if (!config) {
      console.error(NOT_CONFIGURED);
      return null;
    }
    await expireUnsendable();
    const processed = await drainScheduled(config);
    // The two-day notices about a host's own plan (0055). None until its switch is on.
    const plans = await sendPlanNotices(pool, config);
    // Operators' bills (0059). Nothing without Stripe's keys and a price. Before the emails, as it queues some.
    const bills = await runOperatorBilling(pool, billingConfig(env));
    // Between operators and the homes they pay for (0057). None until there are any.
    const operators = await sendOperatorEmails(pool, config);
    // The same news on a phone (0060). None until a phone app with alerts is out.
    const alerts = await sendPhoneAlerts(pool, env.EXPO_ACCESS_TOKEN);
    // Never holds up the emails: a database without 0061 has no such list.
    if (files) await eraseHomeFiles(pool, files).catch((error: unknown) => console.error("Erasing files failed", error));
    // Addresses and message bodies are kept only while a send may need them.
    // Tidying up never holds up the emails themselves.
    const pruned = await pool.query<{ pruned: unknown }>("SELECT commune_private.prune_delivery_records() AS pruned")
      .then((result) => result.rows[0]?.pruned ?? null, (error: unknown) => {
        console.error("Pruning old email records failed", error);
        return null;
      });
    // What a later sweep could still send: the rows claimNext would take once
    // their wait is over, and any being sent right now.
    const waiting = await pool.query<{ waiting: number }>(`
      SELECT count(*)::integer AS waiting FROM public.reminder_email_outbox
      WHERE status IN ('pending', 'failed', 'sending') AND attempts < 5
        AND created_at > now() - interval '23 hours'
    `).then((result) => result.rows[0]?.waiting ?? 0, () => null);
    const left = [waiting, plans.waiting, bills.waiting, operators.waiting, alerts.waiting];
    return { processed: processed + plans.processed + bills.processed + operators.processed + alerts.processed, pruned,
      waiting: left.some((count) => count === null) ? null : left.reduce<number>((sum, count) => sum + (count ?? 0), 0) };
  }

  return {
    route,
    sweep,
    /** Whether a send failed during this worker's requests and awaits a sweep. */
    get retryDue() { return retryDue; },
  };
}

export type ReminderWorker = ReturnType<typeof createWorker>;
