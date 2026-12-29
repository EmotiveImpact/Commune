import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { actionRow, button, emailPage, heading, html, paragraph, safe } from "./layout.ts";
import { formatMoney } from "./money.ts";

// The emails between a landlord or letting agent and the people in their
// homes (0057 and 0058). The database queues each one, says who it goes to and
// whether it is still true; this file words and sends it. A resident gets the
// operator's name and nothing about anybody else; an operator never gets a
// resident's name, or their commune's.

export type OperatorEmail = { email: string; operator: string } & (
  | { kind: "home_invite"; reference: string; expiresAt: string; startsOn: string | null }
  | { kind: "staff_invite"; role: "owner" | "billing" | "homes" | "repairs"; expiresAt: string; by: string }
  | { kind: "check_waiting" }
  | { kind: "decided"; status: "approved" | "refused" | "closed"; note: string | null }
  | { kind: "repair_urgent"; title: string; reference: string }
  | { kind: "visit_asked"; why: string; when: string }
  | { kind: "certificates_due"; certificates: { reference: string; kind: "gas" | "electrics"; dueOn: string }[] }
  | { kind: "billing_opens"; opensOn: string; bands: { upTo: number | null; eachMinor: number }[] }
  | { kind: "payment_failed" | "payment_last_week"; totalMinor: number; card: string | null; until: string }
);

const day = (at: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" }).format(new Date(at)).replace(",", "");
const ROLES = { owner: "everything", billing: "billing", homes: "homes, notices and home packs", repairs: "repairs, visits and certificates" } as const;
const CERTIFICATES = { gas: "Gas safety", electrics: "Electrics" } as const;

type Words = { subject: string; lines: string[]; list?: string[]; action: string; path: string; footer: string };

function words(mail: OperatorEmail): Words {
  const operator = safe(mail.operator);
  const team = `You get this email because you are on ${operator}’s team on Commune.`;
  switch (mail.kind) {
    case "home_invite":
      return {
        subject: `${operator} would like to pay for Commune in your home`,
        lines: [
          `${operator} looks after ${safe(mail.reference)}. They would like to pay for Commune, the app where the people in a home share bills, chores and plans.${mail.startsOn ? ` It starts on ${day(mail.startsOn)}, the day you move in.` : ""}`,
          `They would see who lives in the home, and any repair you send them. They never see your bills, payments, chores, notes or messages. You can say no, and they are never told why.`,
        ],
        action: "See the invitation", path: "/your-home",
        footer: `Sign in with this email address to answer. The invitation runs out on ${day(mail.expiresAt)}. If you weren’t expecting it, you can ignore this email.`,
      };
    case "staff_invite":
      return {
        subject: `${safe(mail.by)} added you to ${operator}’s team`,
        lines: [`${safe(mail.by)} would like you to look after ${ROLES[mail.role]} for ${operator} on Commune.`],
        action: "Join the team", path: "/operators",
        footer: `Sign in with this email address to join. The invitation runs out on ${day(mail.expiresAt)}. If you weren’t expecting it, you can ignore this email.`,
      };
    case "check_waiting":
      return {
        subject: `${operator} is waiting to be checked`,
        lines: [`${operator} has signed up as an operator. They can’t invite anybody until you have checked them.`],
        action: "Check them", path: "/operators/checks", footer: "You get this email because you check new operators for Commune.",
      };
    case "decided": {
      const note = mail.note ? [safe(mail.note)] : [];
      if (mail.status === "approved") return {
        subject: `${operator} is ready on Commune`, lines: ["You have been checked and you can invite your homes now.", ...note],
        action: "Open your account", path: "/operators", footer: team,
      };
      return mail.status === "refused"
        ? { subject: `We couldn’t check ${operator}`, lines: [...note, "You can correct your details and send them again."], action: "Check your details", path: "/operators", footer: team }
        : { subject: `${operator}’s account is closed`, lines: [...note, "The homes you paid for keep everything in their communes."], action: "Open Commune", path: "/operators", footer: team };
    }
    case "repair_urgent":
      return {
        subject: `Urgent repair at ${safe(mail.reference)}`, lines: [`${safe(mail.reference)} has sent an urgent repair: ${safe(mail.title)}.`],
        action: "Answer it", path: "/operators/repairs", footer: team,
      };
    case "visit_asked":
      return {
        subject: `${operator} would like to visit on ${safe(mail.when)}`,
        lines: [`${operator} would like to come round on ${safe(mail.when)}. The reason: ${safe(mail.why)}.`, "Say yes, or offer another time."],
        action: "Answer", path: "/your-home", footer: `You get this email because ${operator} pays for your commune.`,
      };
    case "billing_opens": {
      const priced = mail.bands.map((band, index) => {
        const from = index ? mail.bands[index - 1]!.upTo! + 1 : 1;
        const which = mail.bands.length === 1 ? "Every home" : band.upTo === null ? `Home ${from} and up` : from === band.upTo ? `Home ${from}` : `Homes ${from} to ${band.upTo}`;
        return `${which}: ${formatMoney(band.eachMinor, "GBP")} each a month`;
      });
      return {
        subject: `What ${operator} pays for Commune from ${day(mail.opensOn)}`,
        lines: [`Your first bill at this price is on ${day(mail.opensOn)}. After that there is one on the 1st of each month, for every home that has said yes by then.`, "This is the price:"],
        list: priced, action: "Add a card", path: "/operators/billing",
        footer: `You can stop paying for any home before then, and its residents keep their commune. ${team}`,
      };
    }
    case "payment_failed":
    case "payment_last_week": {
      const amount = formatMoney(mail.totalMinor, "GBP");
      const what = mail.card ? `${amount} couldn’t be taken from ${safe(mail.card)}.` : `${amount} is due, and there is no card to take it from.`;
      const last = mail.kind === "payment_last_week";
      return {
        subject: last ? `Your homes pause on ${day(mail.until)}` : mail.card ? "Your payment didn’t go through" : "Add a card to pay for your homes",
        lines: [what, `${last ? "Every home still works" : "Every home keeps working"} until ${day(mail.until)}. After that residents can see everything and settle up, and can’t add anything new until it is paid. Nothing is deleted.`],
        action: mail.card ? "Pay now" : "Add a card", path: "/operators/billing", footer: team,
      };
    }
    case "certificates_due": {
      const one = mail.certificates.length === 1;
      return {
        subject: one ? `A certificate runs out at ${safe(mail.certificates[0]!.reference)}` : `${mail.certificates.length} certificates run out soon`,
        lines: [one ? "This one needs a new check:" : "These need a new check:"],
        list: mail.certificates.map((item) => `${safe(item.reference)}: ${CERTIFICATES[item.kind]}, by ${day(item.dueOn)}`),
        action: "See certificates", path: "/operators/certificates", footer: team,
      };
    }
  }
}

export function renderOperatorEmail(mail: OperatorEmail, appUrl: string) {
  const app = new URL(appUrl);
  if (app.protocol !== "https:") throw new Error("Email app URL must use HTTPS");
  const { subject: full, lines, list = [], action, path, footer } = words(mail);
  const subject = Array.from(full).slice(0, 180).join("");
  const url = `${app.origin}${path}`;
  return {
    subject,
    text: [...lines, ...(list.length ? [list.join("\n")] : []), `${action}: ${url}`, footer].join("\n\n"),
    html: emailPage({
      title: subject, preview: lines[0] ?? subject,
      card: heading(html(subject)) + lines.map((line) => paragraph(html(line))).join("")
        + (list.length ? paragraph(list.map(html).join("<br>")) : "") + actionRow("", button(url, action)),
      footer: html(footer),
    }),
  };
}

// The same tries as the plan notices: 15 minutes, doubling up to four hours,
// inside the 24 that Resend remembers a key for.
const MAX_ATTEMPTS = 8;
const MAX_PER_RUN = 200;
const BUDGET_MS = 20_000;
const AT_ONCE = 4;
type Config = { apiKey: string; from: string; appUrl: string; invitesFrom?: string };

/** Whether the database is one from before 0057, which has no operators. */
const notThere = (error: unknown) => ["42883", "42P01"].includes(String((error as { code?: unknown }).code));

/** "Maple Housing via Commune <invites@…>": the name comes from the operator, so it is quoted and kept short. */
export function invitationFrom(address: string, operator: string): string {
  const mailbox = /<([^<>]+)>\s*$/.exec(address)?.[1] ?? address;
  const name = Array.from(safe(operator).replace(/["\\<>@]/g, "")).slice(0, 60).join("").trim();
  return name ? `"${name} via Commune" <${mailbox.trim()}>` : address;
}

async function sendNext(pool: Pool, config: Config, queuedBy: string | null): Promise<boolean> {
  const { rows } = await pool.query<{ id: string; attempts: number }>(`
    WITH candidate AS (
      SELECT id FROM commune_private.operator_emails
      WHERE ((status IN ('pending', 'failed') AND next_attempt_at <= now())
          OR (status = 'sending' AND updated_at < now() - interval '5 minutes'))
        AND attempts < $1 AND ($2::text IS NULL OR queued_by = $2)
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE commune_private.operator_emails n SET status = 'sending', attempts = n.attempts + 1, updated_at = now(), last_error = NULL
    FROM candidate WHERE n.id = candidate.id RETURNING n.id, n.attempts
  `, [MAX_ATTEMPTS, queuedBy]);
  const claimed = rows[0];
  if (!claimed) return false;
  const finish = (status: "sent" | "failed" | "suppressed", { messageId = null, error = null }: { messageId?: string | null; error?: string | null } = {}) => pool.query(`
    UPDATE commune_private.operator_emails SET status = $3, provider_message_id = $4, last_error = left($5, 500), updated_at = now(),
      next_attempt_at = CASE WHEN $3 = 'failed' THEN now() + make_interval(mins => least(15 * power(2, attempts - 1)::integer, 240)) ELSE next_attempt_at END
    WHERE id = $1 AND status = 'sending' AND attempts = $2
  `, [claimed.id, claimed.attempts, status, messageId, error]);
  try {
    const mail = (await pool.query<{ mail: OperatorEmail | null }>("SELECT commune_private.operator_email_details($1) AS mail", [claimed.id])).rows[0]?.mail;
    if (!mail) {
      await finish("suppressed");
      return true;
    }
    const from = mail.kind === "home_invite" ? invitationFrom(config.invitesFrom ?? config.from, mail.operator)
      : mail.kind === "staff_invite" ? config.invitesFrom ?? config.from : config.from;
    const body = JSON.stringify({ from, to: [mail.email], ...renderOperatorEmail(mail, config.appUrl) });
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `commune-operator/${claimed.id}/${createHash("sha256").update(body).digest("hex").slice(0, 32)}`,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const answer = await response.json() as { id?: string; message?: string };
    if (!response.ok || !answer.id) throw new Error(`Email provider returned HTTP ${response.status}: ${answer.message ?? "unknown"}`);
    await finish("sent", { messageId: answer.id });
    return true;
  } catch (error) {
    await finish("failed", { error: error instanceof Error ? error.message : "Unknown delivery error" });
    console.error("Operator email failed", { emailId: claimed.id });
    return true;
  }
}

/**
 * Sends what is queued: everything on a sweep, or only what one person's own
 * action queued when the app asks. A sweep first queues the certificate
 * reminders that have come due. A problem here never holds up another email.
 */
export async function sendOperatorEmails(pool: Pool, config: Config, queuedBy: string | null = null): Promise<{ processed: number; waiting: number | null }> {
  let processed = 0;
  try {
    if (queuedBy === null) await pool.query("SELECT commune_private.queue_certificate_reminders()");
    const deadline = Date.now() + BUDGET_MS;
    let started = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (started < MAX_PER_RUN && Date.now() < deadline) {
        started += 1;
        if (!await sendNext(pool, config, queuedBy)) break;
        processed += 1;
      }
    }));
    const { rows } = await pool.query<{ waiting: number }>(
      "SELECT count(*)::integer AS waiting FROM commune_private.operator_emails WHERE status IN ('pending', 'failed', 'sending') AND attempts < $1 AND ($2::text IS NULL OR queued_by = $2)",
      [MAX_ATTEMPTS, queuedBy]);
    return { processed, waiting: rows[0]?.waiting ?? 0 };
  } catch (error) {
    if (notThere(error)) return { processed, waiting: 0 };
    console.error("Operator emails could not be sent", error);
    return { processed, waiting: null };
  }
}
