import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { actionRow, button, emailPage, footerLink, heading, html, paragraph, safe } from "./layout.ts";

// The emails about a host's own plan, two days before: the free week is about
// to become a paid month, or a commune no plan covers is about to pause.
// The database decides who is due one and whether it is still true (0055);
// until its switch is on it never names anybody. This file words and sends it.

export type PlanNotice = {
  email: string;
  name: string | null;
  dueAt: string;
} & (
  | { kind: "trial_ending"; plan: "standard" | "pro" | "collective"; store: string; currency: string | null; country: string | null }
  | { kind: "pausing"; communes: string[] }
);

// Commune's prices in pounds. The store's event carries no price during a
// free week, so elsewhere the email points to the price the store showed.
// apps/web/tests/plans.test.ts holds this list to the app's.
export const PLAN_PRICES = { standard: ["Standard", "4.99"], pro: ["Pro", "9.99"], collective: ["Collective", "29.99"] } as const;

const HOUR = 60 * 60 * 1000;
const day = (at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" }).format(at).replace(",", "");
const time = (at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true }).format(at)
  .replace(":00", "").replace(/\s/g, "").toLowerCase();

/** The same day next month, or its last day when that month is shorter. */
function nextMonth(at: number): number {
  const from = new Date(at);
  const to = new Date(at);
  to.setUTCMonth(to.getUTCMonth() + 1);
  if (to.getUTCDate() !== from.getUTCDate()) to.setUTCDate(0);
  return to.getTime();
}

/** Where the plan was bought is where it is cancelled. Apple wants a day's notice. */
function cancelling(store: string): { how: string; url: string | null; notice: number } {
  if (store === "APP_STORE" || store === "MAC_APP_STORE") {
    return { how: "On your iPhone, open Settings, tap your name, then Subscriptions, then Commune.", url: "https://apps.apple.com/account/subscriptions", notice: 24 * HOUR };
  }
  if (store === "PLAY_STORE") {
    return { how: "In Google Play, tap your picture, then Payments and subscriptions, then Subscriptions, then Commune.", url: "https://play.google.com/store/account/subscriptions", notice: 0 };
  }
  return { how: "Use the link to manage your plan in the email you got when you started it.", url: null, notice: 0 };
}

export function renderPlanNotice(notice: PlanNotice, appUrl: string, now = Date.now()) {
  const app = new URL(appUrl);
  if (app.protocol !== "https:") throw new Error("Email app URL must use HTTPS");
  const settings = `${app.origin}/settings`;
  const due = Date.parse(notice.dueAt);
  if (!Number.isFinite(due)) throw new Error("A plan notice needs its date");

  if (notice.kind === "pausing") {
    const names = notice.communes.map(safe);
    const listed = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    const it = names.length === 1 ? "it" : "them";
    const subject = `${names.length === 1 ? listed : "Your communes"} will pause on ${day(due)}`.slice(0, 180);
    const first = `No plan covers ${listed} yet. Pick one before ${time(due)} on ${day(due)} to carry on.`;
    const second = `If you don’t, everything is kept and you can all still pay each other back. Nobody can add bills, chores or notes until you pick a plan.`;
    const footer = `You get this email because you are the host of ${it} on Commune. Times are UK time.`;
    return {
      subject,
      text: `${first}\n\n${second}\n\nSee plans: ${settings}\n\n${footer}`,
      html: emailPage({ title: subject, preview: first,
        card: heading(html(subject)) + paragraph(html(first)) + paragraph(html(second)) + actionRow("", button(settings, "See plans")),
        footer: html(footer) }),
    };
  }

  const [name, pounds] = PLAN_PRICES[notice.plan];
  const inPounds = notice.currency ? notice.currency === "GBP" : notice.country === "GB";
  const cancel = cancelling(notice.store);
  const cancelBy = due - cancel.notice;
  const subject = `Your free week ends on ${day(due)}`;
  // A reminder before a free trial ends must give the date and amount of the
  // first payment, how often and how much after that, the least it can come
  // to, when the next one falls, and how and by when to stop (Digital Markets,
  // Competition and Consumers Act 2024, section 259 and Schedule 23, part 3).
  const first = inPounds
    ? `Your Commune ${name} plan carries on unless you cancel. The first payment, £${pounds}, is taken on ${day(due)}.`
    : `Your Commune ${name} plan carries on unless you cancel. The first payment is taken on ${day(due)}, at the monthly price you were shown when you started.`;
  const second = inPounds
    ? `After that it is £${pounds} every month. The next payment is on ${day(nextMonth(due))}. You can cancel any month, so the least you would pay is £${pounds}.`
    : `After that it is the same price every month. The next payment is on ${day(nextMonth(due))}. You can cancel any month, so the least you would pay is one month.`;
  const third = `${cancelBy > now ? `To pay nothing, cancel before ${time(cancelBy)} on ${day(cancelBy)}.` : "If you don’t want to carry on, cancel as soon as you can."} ${cancel.how}`;
  const footer = "This is about a payment, so it comes even if you have turned reminder emails off. Times are UK time.";
  return {
    subject,
    text: `${first}\n\n${second}\n\n${third}${cancel.url ? `\n${cancel.url}` : ""}\n\nYour plan in Commune: ${settings}\n\n${footer}`,
    html: emailPage({ title: subject, preview: first,
      card: heading(html(subject)) + paragraph(html(first)) + paragraph(html(second)) + paragraph(html(third))
        + actionRow("", button(cancel.url ?? settings, cancel.url ? "Manage or cancel" : "See your plan")),
      footer: `${html(footer)} ${footerLink(settings, "Your plan in Commune")}` }),
  };
}

// Tries wait 15 minutes, then double up to four hours: about 16 hours in all,
// inside the 24 that Resend remembers a key for.
const MAX_ATTEMPTS = 8;
const MAX_PER_SWEEP = 100;
const BUDGET_MS = 20_000;

/** Whether the database is one from before 0055, which has no notices. */
const notThere = (error: unknown) => ["42883", "42P01"].includes(String((error as { code?: unknown }).code));

async function sendNext(pool: Pool, config: { apiKey: string; from: string; appUrl: string }): Promise<boolean> {
  const { rows } = await pool.query<{ id: string; attempts: number }>(`
    WITH candidate AS (
      SELECT id FROM commune_private.plan_notices
      WHERE ((status IN ('pending', 'failed') AND next_attempt_at <= now())
          OR (status = 'sending' AND updated_at < now() - interval '5 minutes'))
        AND attempts < $1
      ORDER BY due_at FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE commune_private.plan_notices n SET status = 'sending', attempts = n.attempts + 1, updated_at = now(), last_error = NULL
    FROM candidate WHERE n.id = candidate.id RETURNING n.id, n.attempts
  `, [MAX_ATTEMPTS]);
  const claimed = rows[0];
  if (!claimed) return false;
  const finish = (status: "sent" | "failed" | "suppressed", { messageId = null, error = null }: { messageId?: string | null; error?: string | null } = {}) => pool.query(`
    UPDATE commune_private.plan_notices SET status = $3, provider_message_id = $4, last_error = left($5, 500), updated_at = now(),
      next_attempt_at = CASE WHEN $3 = 'failed' THEN now() + make_interval(mins => least(15 * power(2, attempts - 1)::integer, 240)) ELSE next_attempt_at END
    WHERE id = $1 AND status = 'sending' AND attempts = $2
  `, [claimed.id, claimed.attempts, status, messageId, error]);
  try {
    const detail = (await pool.query<{ notice: PlanNotice | null }>("SELECT commune_private.plan_notice_details($1) AS notice", [claimed.id])).rows[0]?.notice;
    if (!detail) {
      await finish("suppressed");
      return true;
    }
    const body = JSON.stringify({ from: config.from, to: [detail.email], ...renderPlanNotice(detail, config.appUrl) });
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        // The same words to the same address are never sent twice, even when an
        // earlier answer was lost. A corrected address or plan is a new email.
        "Idempotency-Key": `commune-plan/${claimed.id}/${createHash("sha256").update(body).digest("hex").slice(0, 32)}`,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const answer = await response.json() as { id?: string; message?: string };
    if (!response.ok || !answer.id) throw new Error(`Email provider returned HTTP ${response.status}: ${answer.message ?? "unknown"}`);
    await finish("sent", { messageId: answer.id });
  } catch (error) {
    await finish("failed", { error: error instanceof Error ? error.message : "Unknown delivery error" });
    console.error("Plan email failed", { noticeId: claimed.id });
  }
  return true;
}

/**
 * Queues the notices that have come due and sends them. Says how many were
 * dealt with, and how many still wait for another try (null if unknown).
 * A problem here is logged and never holds up any other email.
 */
export async function sendPlanNotices(pool: Pool, config: { apiKey: string; from: string; appUrl: string }): Promise<{ processed: number; waiting: number | null }> {
  let processed = 0;
  try {
    await pool.query("SELECT commune_private.queue_plan_notices()");
    const deadline = Date.now() + BUDGET_MS;
    while (processed < MAX_PER_SWEEP && Date.now() < deadline && await sendNext(pool, config)) processed += 1;
    const { rows } = await pool.query<{ waiting: number }>(
      "SELECT count(*)::integer AS waiting FROM commune_private.plan_notices WHERE status IN ('pending', 'failed', 'sending') AND attempts < $1", [MAX_ATTEMPTS]);
    return { processed, waiting: rows[0]?.waiting ?? 0 };
  } catch (error) {
    if (notThere(error)) return { processed, waiting: 0 };
    console.error("Plan emails could not be sent", error);
    return { processed, waiting: null };
  }
}
