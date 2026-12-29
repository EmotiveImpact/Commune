import type { Pool } from "pg";

// Alerts on people's phones (0060), sent through Expo's push service, which
// passes them to Apple and Google. It is free and needs no key; EXPO_ACCESS_TOKEN
// is only for a project that has been set to ask for one.
//
// An alert is worth having now or not at all, so one that can't be sent within
// half a day is dropped. Nothing here holds up an email.

const SEND = "https://exp.host/--/api/v2/push/send";
const RECEIPTS = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo takes this many alerts in one request. */
const BATCH = 100;
const MAX_BATCHES = 10;
const MAX_ATTEMPTS = 4;
const HOURS = 12;

type Alert = { id: string; attempts: number; token: string; title: string; body: string; opens: string; commune_id: string | null; urgent: boolean };
type Ticket = { status: "ok" | "error"; id?: string; message?: string; details?: { error?: string } };

/** Whether the database is one from before 0060, which has no phones. */
const notThere = (error: unknown) => ["42883", "42P01"].includes(String((error as { code?: unknown }).code));

export function phoneMessage(alert: Pick<Alert, "token" | "title" | "body" | "opens" | "commune_id" | "urgent">) {
  return {
    to: alert.token, title: alert.title, body: alert.body, sound: "default", channelId: "landlord",
    // Read by the phone app when the alert is tapped (apps/native/src/lib/phoneAlerts.ts).
    data: { open: alert.opens, ...(alert.commune_id ? { communeId: alert.commune_id } : {}) },
    priority: alert.urgent ? "high" : "default", ttl: HOURS * 3600,
  };
}

async function askExpo(url: string, body: unknown, accessToken: string | undefined): Promise<{ status: number; data?: unknown; message: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const answer = await response.json().catch(() => ({})) as { data?: unknown; errors?: { code?: string; message?: string }[] };
  return { status: response.status, data: answer.errors?.length ? undefined : answer.data, message: answer.errors?.[0]?.message ?? `HTTP ${response.status}` };
}

/** Sends these and answers with a ticket for each, in order. */
async function deliver(alerts: Alert[], accessToken: string | undefined): Promise<Ticket[]> {
  try {
    const { status, data, message } = await askExpo(SEND, alerts.map(phoneMessage), accessToken);
    if (Array.isArray(data) && data.length === alerts.length) return data as Ticket[];
    // Expo refuses a whole request for one address it won't take, so nobody
    // else's alert is lost to it. A busy or broken service is left for later.
    if (status >= 400 && status < 500 && status !== 429 && alerts.length > 1) {
      const tickets: Ticket[] = [];
      for (const alert of alerts) tickets.push(...await deliver([alert], accessToken));
      return tickets;
    }
    return alerts.map(() => ({ status: "error", message }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return alerts.map(() => ({ status: "error", message }));
  }
}

const forget = (pool: Pool, tokens: string[]) => tokens.length ? pool.query("DELETE FROM commune_private.phones WHERE token = ANY ($1)", [tokens]) : null;

async function sendBatch(pool: Pool, accessToken: string | undefined, queuedBy: string | null): Promise<number> {
  const { rows } = await pool.query<Alert>(`
    WITH candidate AS (
      SELECT id FROM commune_private.phone_alerts
      WHERE ((status IN ('pending', 'failed') AND next_attempt_at <= now()) OR (status = 'sending' AND updated_at < now() - interval '5 minutes'))
        AND attempts < $1 AND created_at > now() - make_interval(hours => $2) AND ($3::text IS NULL OR queued_by = $3)
      ORDER BY urgent DESC, created_at FOR UPDATE SKIP LOCKED LIMIT ${BATCH}
    )
    UPDATE commune_private.phone_alerts a SET status = 'sending', attempts = a.attempts + 1, updated_at = now(), last_error = NULL
    FROM candidate WHERE a.id = candidate.id
    RETURNING a.id, a.attempts, a.token, a.title, a.body, a.opens, a.commune_id, a.urgent
  `, [MAX_ATTEMPTS, HOURS, queuedBy]);
  if (!rows.length) return 0;
  const tickets = await deliver(rows, accessToken);
  await pool.query(`
    UPDATE commune_private.phone_alerts a SET status = CASE WHEN t.ok THEN 'sent' ELSE 'failed' END, receipt_id = t.receipt, last_error = left(t.error, 300), updated_at = now(),
      next_attempt_at = CASE WHEN t.ok THEN a.next_attempt_at ELSE now() + make_interval(mins => 15 * power(2, a.attempts - 1)::integer) END
    FROM unnest($1::uuid[], $2::integer[], $3::boolean[], $4::text[], $5::text[]) AS t(id, attempts, ok, receipt, error)
    WHERE a.id = t.id AND a.status = 'sending' AND a.attempts = t.attempts
  `, [rows.map((row) => row.id), rows.map((row) => row.attempts), tickets.map((ticket) => ticket.status === "ok"),
    tickets.map((ticket) => ticket.id ?? null), tickets.map((ticket) => ticket.status === "ok" ? null : ticket.details?.error ?? ticket.message ?? "Refused")]);
  // The app was taken off that phone, or its owner turned alerts off there.
  await forget(pool, rows.filter((_, index) => tickets[index]?.details?.error === "DeviceNotRegistered").map((row) => row.token));
  return rows.length;
}

/**
 * Expo says a while after sending whether Apple or Google took each alert, and
 * so which phones are gone. Asked on a sweep only: it is never worth waking
 * the database for.
 */
async function readReceipts(pool: Pool, accessToken: string | undefined): Promise<void> {
  const { rows } = await pool.query<{ id: string; receipt_id: string; token: string }>(`
    SELECT id, receipt_id, token FROM commune_private.phone_alerts
    WHERE status = 'sent' AND receipt_checked_at IS NULL AND receipt_id IS NOT NULL AND updated_at BETWEEN now() - interval '24 hours' AND now() - interval '15 minutes'
    ORDER BY updated_at LIMIT 300
  `);
  if (!rows.length) return;
  const { data, message } = await askExpo(RECEIPTS, { ids: rows.map((row) => row.receipt_id) }, accessToken);
  if (!data || typeof data !== "object") throw new Error(message);
  const receipts = data as Record<string, Ticket>;
  const known = rows.filter((row) => receipts[row.receipt_id]);
  const refused = known.filter((row) => receipts[row.receipt_id]!.status === "error");
  if (refused.length) console.error("Phone alerts refused after sending", { count: refused.length, reasons: [...new Set(refused.map((row) => receipts[row.receipt_id]!.details?.error ?? "unknown"))] });
  await pool.query(`
    UPDATE commune_private.phone_alerts a SET receipt_checked_at = now(), last_error = left(t.error, 300)
    FROM unnest($1::uuid[], $2::text[]) AS t(id, error) WHERE a.id = t.id
  `, [known.map((row) => row.id), known.map((row) => receipts[row.receipt_id]!.details?.error ?? receipts[row.receipt_id]!.message ?? null)]);
  await forget(pool, refused.filter((row) => receipts[row.receipt_id]!.details?.error === "DeviceNotRegistered").map((row) => row.token));
}

/**
 * Sends what is waiting: everything on a sweep, or only what one person's own
 * action queued when the app asks. `waiting` counts what a later sweep could
 * still send, or is null when that isn't known.
 */
export async function sendPhoneAlerts(pool: Pool, accessToken: string | undefined, queuedBy: string | null = null): Promise<{ processed: number; waiting: number | null }> {
  let processed = 0;
  try {
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const sent = await sendBatch(pool, accessToken, queuedBy);
      processed += sent;
      if (sent < BATCH) break;
    }
    if (queuedBy === null) {
      await readReceipts(pool, accessToken).catch((error: unknown) => console.error("Phone alert receipts could not be read", error));
      // Kept for a week, to answer "did it go?", and no longer.
      await pool.query("DELETE FROM commune_private.phone_alerts WHERE created_at < now() - interval '7 days'");
    }
    const { rows } = await pool.query<{ waiting: number }>(`
      SELECT count(*)::integer AS waiting FROM commune_private.phone_alerts
      WHERE status IN ('pending', 'failed', 'sending') AND attempts < $1 AND created_at > now() - make_interval(hours => $2) AND ($3::text IS NULL OR queued_by = $3)
    `, [MAX_ATTEMPTS, HOURS, queuedBy]);
    return { processed, waiting: rows[0]?.waiting ?? 0 };
  } catch (error) {
    if (notThere(error)) return { processed, waiting: 0 };
    console.error("Phone alerts could not be sent", error);
    return { processed, waiting: null };
  }
}
