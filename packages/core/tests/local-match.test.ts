// @vitest-environment node
// Adapted from the upstream Enough tests. See src/local/LICENSE.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { confirmPlace, match, previewTerms, reasonFor, saveTerms, YOU } from '../src/local/match';
import type { Agg, Pledge } from '../src/local/match';

const NOW = Date.UTC(2026, 11, 10, 16, 20);
const iso = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 13, h, m)).toISOString();

function barber(): Agg {
  const times: [number, number][] = [[9, 0], [9, 30], [10, 0], [10, 30], [11, 0], [11, 30], [12, 0], [12, 30]];
  const windows = times.map(([h, m]) => ({ id: `w${h}${m}`, startsAt: iso(h, m), endsAt: iso(h, m + 30) }));
  const pledges: Pledge[] = windows.slice(0, 7).map((w, i) => ({
    participantId: 'n' + i, name: 'N' + i, maxPriceMinor: 1800, windowIds: [w.id],
    firstSavedAt: new Date(NOW - (9 - i) * 3600e3).toISOString(), updatedAt: '', status: 'active',
  }));
  return {
    proposal: { slug: 't', title: 'T', kind: 'appointment', area: '', item: '', unitLabel: '', providerName: '', providerNoun: '', where: '', groupNoun: 'people', personNoun: 'person' },
    windows,
    offer: { id: 'o', version: 1, priceMinor: 1800, currency: 'GBP', minParticipants: 8, closesAt: new Date(NOW + 864e5).toISOString(), status: 'open' },
    slots: windows.map((w) => ({ id: 's' + w.id, offerId: 'o', windowId: w.id, capacity: 1 })),
    pledges,
    reservations: [],
  };
}

test('seven of eight match before you join', () => {
  const m = match(barber(), NOW);
  assert.equal(m.matched, 7);
  assert.equal(m.ready, false);
});

test('a taken time is reported as full', () => {
  const r = previewTerms(barber(), { maxPriceMinor: 1800, windowIds: ['w100'] }, NOW).reason;
  assert.equal(r.code, 'COMPATIBLE_SLOT_FULL');
});

test('the open time makes the plan ready', () => {
  const p = previewTerms(barber(), { maxPriceMinor: 1800, windowIds: ['w1230'] }, NOW);
  assert.equal(p.reason.code, 'READY');
  assert.equal(p.projected.matched, 8);
});

test('a budget under the price does not match', () => {
  const r = previewTerms(barber(), { maxPriceMinor: 1500, windowIds: ['w1230'] }, NOW).reason;
  assert.equal(r.code, 'PRICE_TOO_HIGH');
});

test('an earlier neighbour moves over to make room', () => {
  const a = barber();
  a.pledges[2].windowIds = ['w100', 'w1230'];
  const p = previewTerms(a, { maxPriceMinor: 1800, windowIds: ['w100'] }, NOW);
  assert.equal(p.reason.code, 'READY');
  assert.equal(p.projected.alloc.get('n2'), 'sw1230');
});

test('saving then confirming pins your place', () => {
  const a = saveTerms(barber(), { maxPriceMinor: 1800, windowIds: ['w1230'] }, NOW);
  const b = confirmPlace(a, NOW);
  assert.ok(b);
  const m = match(b!, NOW);
  assert.equal(m.confirmed, 1);
  assert.equal(reasonFor(m, b!.pledges.find((p) => p.participantId === YOU)!).code, 'CONFIRMED');
});

// ---------- open plans: anyone can start anything ----------
import { buildPlan, cancelPlan, checkDraft, checkTake, extendDeadline, goAnyway, joinWaitlist, kindFor, leaveSlot, letFail, planStatus, takeSlot } from '../src/local/match';
import type { Ask, Draft, Plan } from '../src/local/match';

const at = (d: number, h = 9) => new Date(Date.UTC(2026, 11, d, h)).toISOString();
const RULES = { goAnyway: true, goAnywayHours: 24, noShowFeeMinor: 0, perSession: true };
const draft = (over: Partial<Draft> = {}): Draft => ({
  verb: 'want', what: 'a choir for Christmas Eve', starter: 'person', min: 3, max: 4, jobs: [],
  span: { from: at(19, 18), to: at(19, 20) }, weekly: false, place: 'Brixton', online: false,
  exchange: { type: 'free', amountMinor: 0 }, deadline: at(17, 18), gate: 'anyone', rules: RULES, youIn: true, ...over,
});
const joiner = (personId: string, over: Partial<Ask> = {}): Ask => ({
  personId, role: 'Joiner', span: { from: at(1), to: at(31) }, priceMinor: 0, swap: false, ...over,
});

test('free text becomes a plan: one group with a min and a max', () => {
  const p = buildPlan('p1', draft(), YOU, 'South London', NOW);
  assert.equal(p.title, 'A choir for Christmas Eve');
  assert.equal(p.mode, 'join');
  assert.deepEqual(p.slots.map((s) => [s.need, s.max, s.filledBy]), [[3, 4, [YOU]]]);
  assert.equal(planStatus(p, NOW).life, 'open'); // only the starter is in
  assert.equal(p.events?.[0].kind, 'published');
});

test('I need with free-text jobs makes a crew, one slot per job', () => {
  const p = buildPlan('p2', draft({ verb: 'need', what: 'Move a sofa', jobs: ['someone with a van', 'a strong pair of arms'] }), YOU, 'SL', NOW);
  assert.equal(p.mode, 'crew');
  assert.deepEqual(p.slots.map((s) => s.label), ['Someone with a van', 'A strong pair of arms', 'Organiser']);
  assert.equal(p.slots[0].role, 'Mover');
  assert.equal(kindFor('a singer'), 'Helper');
});

test('the builder says what is missing in plain words', () => {
  assert.equal(checkDraft(draft({ what: '  ' }), NOW), 'Say what it is.');
  assert.equal(checkDraft(draft({ min: 5, max: 2 }), NOW), 'The most can’t be under the least.');
  assert.equal(checkDraft(draft({ deadline: at(1) }), NOW), 'The deadline has to be in the future.');
  assert.equal(checkDraft(draft(), NOW), null);
});

test('open -> filling -> happening, then late joiners up to the max, then a waitlist', () => {
  let p = buildPlan('p3', draft(), YOU, 'SL', NOW);
  p = takeSlot(p, joiner('a'), NOW).plan;
  assert.equal(planStatus(p, NOW).life, 'filling');
  p = takeSlot(p, joiner('b'), NOW).plan;
  assert.equal(p.stage, 'happening');
  p = takeSlot(p, joiner('c'), NOW).plan; // 4 of max 4
  assert.equal(checkTake(p, joiner('d'), NOW).code, 'ROLE_FULL');
  p = joinWaitlist(p, 'd', 'Joiner', NOW)!;
  assert.deepEqual(p.slots[0].waitlist, ['d']);
  // a drop-out: the first one waiting takes the place
  p = leaveSlot(p, 'a', NOW);
  assert.ok(p.slots[0].filledBy.includes('d'));
  assert.equal(p.stage, 'happening');
});

test('a drop-out under the minimum sends it back to filling', () => {
  let p = buildPlan('p4', draft(), YOU, 'SL', NOW);
  p = takeSlot(takeSlot(p, joiner('a'), NOW).plan, joiner('b'), NOW).plan;
  assert.equal(p.stage, 'happening');
  p = leaveSlot(p, 'b', NOW);
  assert.equal(p.stage, 'open');
  assert.equal(planStatus(p, NOW).life, 'filling');
});

test('under the minimum at the deadline: the starter can go anyway, else it fails', () => {
  let p = buildPlan('p5', draft(), YOU, 'SL', NOW);
  p = takeSlot(p, joiner('a'), NOW).plan;
  const late = Date.parse(at(17, 19));
  const st = planStatus(p, late);
  assert.equal(st.life, 'short');
  assert.equal(st.closed, true);
  assert.equal(goAnyway(p, 'a', late), null); // only the starter
  assert.equal(goAnyway(p, YOU, late)?.stage, 'happening');
  assert.equal(letFail(p, YOU, late)?.stage, 'failed');
  // nobody acts for a day: it fails on its own
  assert.equal(planStatus(p, Date.parse(at(18, 19))).life, 'failed');
  // with go anyway turned off, it fails at the deadline
  assert.equal(planStatus({ ...p, rules: { ...RULES, goAnyway: false } }, late).life, 'failed');
});

test('extend the deadline at most twice, up to 7 days each', () => {
  let p: Plan | null = buildPlan('p6', draft(), YOU, 'SL', NOW);
  assert.equal(extendDeadline(p, YOU, 8, NOW), null);
  p = extendDeadline(p, YOU, 2, NOW);
  assert.equal(p?.deadline, at(19, 18));
  p = extendDeadline(p!, YOU, 1, NOW);
  assert.equal(extendDeadline(p!, YOU, 1, NOW), null);
  assert.equal(cancelPlan(p!, YOU, NOW)?.stage, 'cancelled');
  assert.equal(planStatus(cancelPlan(p!, YOU, NOW)!, NOW).life, 'cancelled');
});

test('each exchange checks its own terms: split, pay out, distance, ID', () => {
  const split = buildPlan('skip', draft({ min: 4, max: 8, youIn: false, exchange: { type: 'split', amountMinor: 0, totalMinor: 24000 } }), 'grace', 'SL', NOW);
  // first in would pay the whole £240; a £60 cap does not fit yet
  assert.deepEqual(checkTake(split, joiner('a', { priceMinor: 6000 }), NOW), { code: 'PRICE_TOO_HIGH', need: 24000, max: 6000 });
  const three = { ...split, slots: [{ ...split.slots[0], filledBy: ['x', 'y', 'z'] }] };
  assert.equal(checkTake(three, joiner('a', { priceMinor: 6000 }), NOW).code, 'OK'); // £60 each at 4
  const far = { ...three, milesAway: 3 };
  assert.deepEqual(checkTake(far, joiner('a', { priceMinor: 6000, miles: 1 }), NOW), { code: 'TOO_FAR', away: 3, max: 1 });
  assert.equal(checkTake({ ...three, gate: 'id' }, joiner('a', { priceMinor: 6000 }), NOW).code, 'NEEDS_ID');
  const help = buildPlan('h', draft({ verb: 'need', jobs: ['a ladder'], exchange: { type: 'pay_out', amountMinor: 2000 } }), YOU, 'SL', NOW);
  const ask = { ...joiner('a'), role: help.slots[0].role, priceMinor: 2500 };
  assert.deepEqual(checkTake(help, ask, NOW), { code: 'ASK_TOO_HIGH', offer: 2000, ask: 2500 });
});

test('an optional job does not hold the plan back', () => {
  const p = buildPlan('o', draft({ verb: 'need', jobs: ['pickers', 'tea and biscuits'] }), YOU, 'SL', NOW);
  p.slots[1].required = false;
  assert.equal(planStatus(p, NOW).left, 1);
  const q = takeSlot(p, { ...joiner('a'), role: p.slots[0].role }, NOW).plan;
  assert.equal(q.stage, 'happening');
  assert.equal(planStatus(q, NOW).filled, 2); // pickers and organiser; tea is still open
});
