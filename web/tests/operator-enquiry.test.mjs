/** The operator enquiry: the form's steps, and the Worker that emails it. */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(join(tmpdir(), 'commune-operator-'));
const outfile = join(dir, 'operator.mjs');
await build({ stdin: { contents: `export * from './cloudflare/enquiry'; export { default } from './cloudflare/site'; export * from './src/green/operator-steps'; export * from './src/green/operator-rules'; export * from './src/green/operator-price';`, resolveDir: process.cwd(), loader: 'ts' }, outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' });
const { default: site, enquiry, enquiryEmail, readAnswers, DAILY_LIMIT, advance, fresh, organisations, problem, quote, money } = await import(pathToFileURL(outfile).href);
await rm(dir, { recursive: true });

const good = { kind: 'Landlord', organisation: 'Maple Housing', homes: '24', contact: 'alex@example.com', context: 'Two streets.\nMostly students.' };
const requestId = '8c1d1c4e-3b0a-4d55-9a53-2f6b3f3f0a11';
const post = (body, headers = {}) => new Request('https://ourcommune.io/api/operator-enquiry', {
  method: 'POST', headers: { Origin: 'https://ourcommune.io', 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
let sent, counts, allowed, reply, env;
const realFetch = globalThis.fetch;
const realError = console.error;
beforeEach(() => {
  sent = []; counts = new Map(); allowed = true; reply = () => new Response('{"id":"1"}', { status: 200 });
  console.error = () => {};
  globalThis.fetch = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return reply(); };
  env = {
    ASSETS: { fetch: async () => new Response('asset', { status: 404 }) },
    ENQUIRY_COUNT: { get: async key => counts.get(key) ?? null, put: async (key, value) => { counts.set(key, value); } },
    ENQUIRY_LIMIT: { limit: async () => ({ success: allowed }) },
    ENQUIRY_TO: 'support@ourcommune.io', RESEND_FROM: 'Commune <notify@ourcommune.io>', RESEND_API_KEY: 'test',
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

test('A complete enquiry is emailed once, and a reply goes to the person who asked', async () => {
  const response = await site.fetch(post({ ...good, requestId, website: '' }), env);
  assert.equal(response.status, 200);
  assert.equal(sent.length, 1);
  const { body, init, url } = sent[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.deepEqual(body.to, ['support@ourcommune.io']);
  assert.equal(body.from, 'Commune <notify@ourcommune.io>');
  assert.equal(body.reply_to, 'alex@example.com');
  assert.equal(body.subject, 'Operator enquiry: Maple Housing, 24 homes');
  assert.equal(init.headers['Idempotency-Key'], `operator-enquiry/${requestId}`);
  for (const value of ['Landlord', 'Maple Housing', '24', 'alex@example.com', 'Mostly students.']) { assert.ok(body.html.includes(value), value); assert.ok(body.text.includes(value), value); }
});
test('Nothing is sent for another site, another method, a broken body or a refused answer', async () => {
  const cases = [
    [post({ ...good, requestId }, { Origin: 'https://example.org' }), 403],
    [new Request('https://ourcommune.io/api/operator-enquiry'), 405],
    [post('not json'), 400], [post('null'), 400], [post('x'.repeat(9000)), 413],
    [post({ ...good, requestId }, { 'Content-Type': 'text/plain' }), 415],
    [post(good), 400],
    ...Object.entries({ kind: 'Landlord <b>', organisation: 'M', homes: '0', contact: 'not-an-email', context: 'x'.repeat(361) }).map(([k, v]) => [post({ ...good, requestId, [k]: v }), 400]),
    [post({ ...good, requestId, contact: 'a@b.com\r\nBcc: c@d.com' }), 400],
    [post({ ...good, requestId, homes: 24 }), 400],
  ];
  for (const [request, status] of cases) assert.equal((await enquiry(request, env)).status, status);
  assert.equal(sent.length, 0);
});
test('The hidden field, the per-person limit and the daily limit each stop an email', async () => {
  assert.equal((await enquiry(post({ ...good, requestId, website: 'spam' }), env)).status, 200);
  allowed = false;
  assert.equal((await enquiry(post({ ...good, requestId }), env)).status, 429);
  allowed = true;
  const now = new Date('2026-12-28T10:00:00Z');
  counts.set('sent:2026-12-28', String(DAILY_LIMIT));
  assert.equal((await enquiry(post({ ...good, requestId }), env, now)).status, 503);
  assert.equal(sent.length, 0);
  assert.equal((await enquiry(post({ ...good, requestId }), env, new Date('2026-12-29T00:00:01Z'))).status, 200);
  assert.equal(counts.get('sent:2026-12-29'), '1');
});
test('A failed send says so, and is not counted', async () => {
  reply = () => new Response('{}', { status: 500 });
  assert.equal((await enquiry(post({ ...good, requestId }), env)).status, 502);
  reply = () => { throw new TypeError('network'); };
  assert.equal((await enquiry(post({ ...good, requestId }), env)).status, 502);
  assert.equal(counts.size, 0);
});
test('Text from the form cannot become markup or a second subject line', () => {
  const answers = readAnswers({ ...good, organisation: '<img src=x>  \n Homes', context: '<script>1</script>' });
  const email = enquiryEmail(answers);
  assert.ok(!email.html.includes('<img src=x>')); assert.ok(!email.html.includes('<script>'));
  assert.ok(!/[\r\n]/.test(email.subject));
});
test('Any other address goes to the built files', async () => {
  assert.equal(await (await site.fetch(new Request('https://ourcommune.io/missing'), env)).text(), 'asset');
});

const run = (state, ...actions) => actions.reduce(advance, state);
const filled = () => run(fresh(), { type: 'choose', value: 'Landlord' }, { type: 'answer', value: 'Maple' }, { type: 'next' }, { type: 'answer', value: '3' }, { type: 'next' }, { type: 'answer', value: 'a@example.com' }, { type: 'next' }, { type: 'skip' });
test('The form reaches the review, needs the tick, and only then sends', () => {
  const review = filled();
  assert.equal(review.step, 'review');
  assert.equal(run(review, { type: 'send' }).sending, false);
  const sending = run(review, { type: 'consent', value: true }, { type: 'send' });
  assert.equal(sending.sending, true);
  assert.equal(run(sending, { type: 'back' }), sending, 'nothing changes while it sends');
  assert.equal(run(sending, { type: 'sent' }).step, 'done');
});
test('A failed send keeps every answer and the tick', () => {
  const failed = run(filled(), { type: 'consent', value: true }, { type: 'send' }, { type: 'failed', error: 'Try again' });
  assert.equal(failed.step, 'review'); assert.equal(failed.error, 'Try again'); assert.equal(failed.answers.organisation, 'Maple'); assert.equal(failed.consent, true);
  assert.equal(run(failed, { type: 'send' }).sending, true);
});
test('Landlords and agents are named choices, and ordinary addresses are accepted', () => {
  assert.ok(organisations[0] === 'Landlord' && organisations[1].includes('Letting agent'));
  for (const ok of ['sam@maple.co.uk', 'first.last+homes@uni.ac.uk', "o'neil@example.com"]) assert.equal(problem('contact', ok), '', ok);
  for (const bad of ['', 'sam', 'sam@maple', 'sam @maple.co.uk', 'a@b@c.com']) assert.notEqual(problem('contact', bad), '', bad);
});

test('The suggested price adds up, never falls as homes are added, and counts a big home more than once', () => {
  assert.equal(quote(1, 5).total, 499);
  assert.equal(quote(24, 5).total, 10 * 499 + 14 * 399);
  assert.equal(quote(100, 8).total, 10 * 499 + 40 * 399 + 50 * 299);
  assert.equal(quote(3, 9).total, quote(6, 8).total);
  for (let homes = 1; homes < 300; homes++) assert.ok(quote(homes + 1, 6).total > quote(homes, 6).total);
  assert.equal(money(10576), '£105.76'); assert.equal(money(88.1), '88p'); assert.equal(money(284050), '£2,840.50');
});
test('Homes from the calculator arrive in the form without disturbing it', () => {
  const state = run(fresh(), { type: 'homes', value: '24' });
  assert.equal(state.step, 'kind'); assert.equal(state.answers.homes, '24');
});
