import { money } from "../../native/src/lib/format";
import type { CurrencyCode } from "../../native/src/lib/types";
import type { Mail } from "./table";

/**
 * The two emails a guest can get from a table: their share, as soon as
 * everything is picked, and one reminder about a day later if they haven't
 * said they've paid. Both are about that bill only. The line about Commune
 * at the bottom stays small, so the email is never an advert.
 */

export type MailTable = { title: string; host: string; day: string; currency: CurrencyCode; payWith: string | null; tableUrl: string };

const PROVIDER: Record<string, string> = { monzo: "Monzo", paypal: "PayPal", revolut: "Revolut" };

const escape = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
/** Names and line names come from people: one line each, so they can't add paragraphs or headers. */
const flat = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f\s]+/gu, " ").trim();
const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** Only https links go in an email (and plain http on this computer, for the tests). */
const https = (href: string | null) => href && /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(href) ? href : null;

export function renderMail(mail: Mail, table: MailTable): { subject: string; html: string; text: string } {
  const host = flat(table.host), title = flat(table.title), name = flat(mail.name);
  const amount = money(mail.amountMinor, table.currency);
  const payHref = https(mail.payHref);
  const tableUrl = https(table.tableUrl) ?? "https://ourcommune.io";
  const payWord = table.payWith && PROVIDER[table.payWith] ? `Pay with ${PROVIDER[table.payWith]}` : `Pay ${host}`;
  const reminder = mail.kind === "reminder";
  const subject = (reminder ? `Reminder: ${amount} to ${host} for ${title}` : `Your share of ${title}: ${amount} to ${host}`).slice(0, 180);
  const heading = reminder ? `You still owe ${host} ${amount}` : `You owe ${host} ${amount}`;
  const intro = reminder
    ? `Hi ${name}, a quick reminder about ${title}. Paid already? Open the table and tap “I’ve paid”, and that’s it.`
    : `Hi ${name}, here’s your share of ${title}, as you picked it at the table.`;
  const why = reminder
    ? `This is the only reminder. Your email address is deleted when the table closes.`
    : `You asked for this at ${host}’s table. If you haven’t paid by tomorrow we’ll send one reminder, then your email address is deleted with the table.`;

  const lineRows = mail.lines.map((line) => `
              <tr><td style="padding:6px 0;color:#1a1e2b;font-size:15px;line-height:20px;">${escape(flat(line.name))}${line.shared ? `<span style="color:#59675f;"> (shared)</span>` : ""}</td>
                  <td align="right" style="padding:6px 0;color:#1a1e2b;font-size:15px;line-height:20px;white-space:nowrap;">${escape(money(line.minor, table.currency))}</td></tr>`).join("");
  const extrasRow = mail.extrasMinor ? `
              <tr><td colspan="2" style="padding:4px 0 0;border-top:1px dashed #d8d2c8;font-size:0;line-height:0;">&nbsp;</td></tr>
              <tr><td style="padding:6px 0;color:#59675f;font-size:15px;line-height:20px;">Service and extras</td>
                  <td align="right" style="padding:6px 0;color:#59675f;font-size:15px;line-height:20px;white-space:nowrap;">${escape(money(mail.extrasMinor, table.currency))}</td></tr>` : "";
  const payButton = payHref
    ? `<a href="${escape(payHref)}" style="display:block;padding:15px 20px;background:#2d6a4f;border-radius:999px;color:#ffffff;font-size:16px;font-weight:600;line-height:20px;text-align:center;text-decoration:none;">${escape(payWord)}</a>`
    : `<p style="margin:0;color:#59675f;font-size:14px;line-height:20px;text-align:center;">Pay ${escape(host)} the way you usually do.</p>`;

  const html = `<!doctype html>
<html lang="en-GB">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f1ea;color:#1a1e2b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Arial,sans-serif;">
  <div style="display:none;font-size:1px;line-height:1px;color:#f5f1ea;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escape(heading)} for ${escape(title)}.</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;background:#f5f1ea;">
    <tr><td align="center" style="padding:24px 12px 32px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate;max-width:480px;">
        <tr><td style="background:#14243b;border-radius:18px 18px 0 0;padding:16px 22px;color:#f5f1ea;font-size:22px;font-weight:700;letter-spacing:-1px;">commune.</td></tr>
        <tr><td style="background:#faf9f7;border-radius:0 0 18px 18px;padding:24px 22px 26px;">
          <p style="margin:0;color:#59675f;font-size:13px;line-height:18px;">${escape(host)}’s table · ${escape(dayWords(table.day))}</p>
          <h1 style="margin:4px 0 0;color:#1a1e2b;font-size:21px;line-height:27px;font-weight:600;">${escape(title)}</h1>
          <p style="margin:14px 0 0;color:#1a1e2b;font-size:15px;line-height:22px;">${escape(intro)}</p>
          <p style="margin:22px 0 0;color:#59675f;font-size:13px;line-height:18px;text-align:center;">${reminder ? "You still owe" : "You owe"} ${escape(host)}</p>
          <p style="margin:2px 0 0;color:#1a1e2b;font-size:40px;line-height:46px;font-weight:600;letter-spacing:-1px;text-align:center;">${escape(amount)}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:18px;border-collapse:separate;background:#ffffff;border-radius:16px;">
            <tr><td style="padding:10px 16px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;">${lineRows}${extrasRow}
              </table>
            </td></tr>
          </table>
          <div style="margin-top:22px;">${payButton}</div>
          <p style="margin:14px 0 0;text-align:center;"><a href="${escape(tableUrl)}" style="color:#59675f;font-size:14px;line-height:20px;text-decoration:underline;">Open the table</a></p>
          <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e8e1d8;color:#6b736e;font-size:12px;line-height:18px;">${escape(why)}</p>
        </td></tr>
        <tr><td style="padding:16px 8px 0;color:#6b736e;font-size:12px;line-height:18px;text-align:center;">
          Sent with Commune, for people who do life, together.<br>
          <a href="https://ourcommune.io" style="display:inline-block;margin-top:6px;color:#2d6a4f;font-size:13px;font-weight:600;text-decoration:underline;">Want to try it?</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    `${host}’s table · ${dayWords(table.day)}`,
    title, "",
    intro, "",
    `${heading}`, "",
    ...mail.lines.map((line) => `${flat(line.name)}${line.shared ? " (shared)" : ""}: ${money(line.minor, table.currency)}`),
    ...(mail.extrasMinor ? [`Service and extras: ${money(mail.extrasMinor, table.currency)}`] : []), "",
    payHref ? `${payWord}: ${payHref}` : `Pay ${host} the way you usually do.`,
    `Open the table: ${tableUrl}`, "",
    why, "",
    "Sent with Commune, for people who do life, together.",
    "Want to try it? https://ourcommune.io",
  ].join("\n");
  return { subject, html, text };
}
