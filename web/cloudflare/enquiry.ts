// Emails an operator enquiry from the website's form to Commune. Nothing about
// an enquiry is stored or logged here.
import { button, emailPage, heading, html, paragraph, safe } from '../../apps/reminder-worker/src/layout';
import { fields, labels, problem, type Answers } from '../src/green/operator-rules';

export type EnquiryEnv = {
  // How many enquiries went today, so a script cannot use up the day's emails.
  ENQUIRY_COUNT: { get(key: string): Promise<string | null>; put(key: string, value: string, options: { expirationTtl: number }): Promise<void> };
  ENQUIRY_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
  ENQUIRY_TO: string;
  RESEND_FROM: string;
  RESEND_API_KEY: string;
};

/** Resend's free plan sends 100 emails a day, sign-in codes included. */
export const DAILY_LIMIT = 25;
const MAX_BYTES = 8000;

const answer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** The checked answers, or null when any of them would have been refused by the form. */
export function readAnswers(input: unknown): Answers | null {
  if (!input || typeof input !== 'object') return null;
  const answers = {} as Answers;
  for (const field of fields) {
    const value = (input as Record<string, unknown>)[field];
    if (typeof value !== 'string' || problem(field, value)) return null;
    // The note keeps its line breaks; everything else is one line.
    answers[field] = field === 'context' ? value.trim().split(/\r?\n/).map(safe).join('\n') : safe(value);
    if (problem(field, answers[field])) return null;
  }
  return answers;
}

export function enquiryEmail(answers: Answers) {
  const homes = `${answers.homes} ${answers.homes === '1' ? 'home' : 'homes'}`;
  const subject = `Operator enquiry: ${answers.organisation}, ${homes}`;
  const rows = fields.map((field) => [labels[field], answers[field] || 'None'] as const);
  const table = rows.map(([label, value]) =>
    `<tr><td class="c-muted" style="padding:9px 14px 9px 0;font:13px/1.45 'Helvetica Neue',Helvetica,Arial,sans-serif;color:#60706b;vertical-align:top;white-space:nowrap">${html(label)}</td><td class="c-ink" style="padding:9px 0;font:600 15px/1.45 'Helvetica Neue',Helvetica,Arial,sans-serif;color:#14243b;word-break:break-word">${html(value).replace(/\n/g, '<br>')}</td></tr>`).join('');
  return {
    subject,
    html: emailPage({
      title: subject,
      preview: `${answers.kind}, ${homes}. Reply to this email to answer them.`,
      card: heading('A new operator enquiry')
        + paragraph('Someone filled in the form on ourcommune.io. Reply to this email and it goes straight to them.')
        + `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px">${table}</table>`
        + button(`mailto:${encodeURIComponent(answers.contact)}?subject=${encodeURIComponent('Your Commune enquiry')}`, 'Reply'),
      footer: 'Sent by the Operators form on ourcommune.io.',
    }),
    text: `A new operator enquiry\n\n${rows.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nReply to this email and it goes straight to them.`,
  };
}

export async function enquiry(request: Request, env: EnquiryEnv, now = new Date()): Promise<Response> {
  if (request.method !== 'POST') return answer(405, { error: 'method' });
  // Only the website's own pages post here.
  if (request.headers.get('Origin') !== new URL(request.url).origin) return answer(403, { error: 'origin' });
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return answer(415, { error: 'type' });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return answer(413, { error: 'size' });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return answer(400, { error: 'json' }); }
  const answers = readAnswers(body);
  const requestId = body?.requestId;
  if (!answers || typeof requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(requestId)) return answer(400, { error: 'answers' });
  // The field nobody sees was filled in, so this is a script. Give it nothing to learn from.
  if (body.website) return answer(200, { ok: true });

  const { success } = await env.ENQUIRY_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  if (!success) return answer(429, { error: 'busy' });
  const day = `sent:${now.toISOString().slice(0, 10)}`;
  const sent = Number(await env.ENQUIRY_COUNT.get(day)) || 0;
  if (sent >= DAILY_LIMIT) {
    console.error('Operator enquiry refused: the daily limit is reached');
    return answer(503, { error: 'full' });
  }

  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `operator-enquiry/${requestId}`,
      },
      body: JSON.stringify({ from: env.RESEND_FROM, to: [env.ENQUIRY_TO], reply_to: answers.contact, ...enquiryEmail(answers) }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    console.error('Operator enquiry not sent: Resend did not answer');
    return answer(502, { error: 'send' });
  }
  if (!response.ok) {
    console.error(`Operator enquiry not sent: Resend answered ${response.status}`);
    return answer(502, { error: 'send' });
  }
  // The enquiry has gone, so a counter that cannot be written must not say otherwise.
  await env.ENQUIRY_COUNT.put(day, String(sent + 1), { expirationTtl: 172800 }).catch(() => console.error('Operator enquiry count not saved'));
  return answer(200, { ok: true });
}
