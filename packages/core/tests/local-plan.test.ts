// @vitest-environment node
// Adapted from the upstream Enough tests. See src/local/LICENSE.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { advance, checkTake, fromAgg, leaveSlot, planStatus, takeSlot } from '../src/local/match';
import type { Agg, Ask, Plan, Pledge } from '../src/local/match';

const NOW = Date.UTC(2026, 11, 10, 16, 20);
const day = (d: number, h = 9) => new Date(Date.UTC(2026, 11, d, h)).toISOString();

function toyDrive(): Plan {
  return {
    id: 'toy-drive', mode: 'crew', title: 'Store 40 boxes for the St Giles toy drive', ownerId: 'grace', area: 'South London',
    span: { from: day(12), to: day(20, 18) },
    pay: { priceMinor: 6000, swap: true },
    deadline: day(11, 18),
    slots: [
      { id: 'holder', role: 'Holder', need: 1, filledBy: [] },
      { id: 'mover', role: 'Mover', need: 1, filledBy: ['tunde'] },
      { id: 'connector', role: 'Connector', need: 1, filledBy: ['grace'] },
    ],
    stage: 'open',
  };
}

const edem = (over: Partial<Ask> = {}): Ask => ({
  personId: 'you', role: 'Holder', span: { from: day(12, 0), to: day(20, 23) }, priceMinor: 6000, swap: false, ...over,
});

test('a crew counts roles, not people', () => {
  const s = planStatus(toyDrive(), NOW);
  assert.equal(s.filled, 2);
  assert.equal(s.total, 3);
  assert.deepEqual(s.missing, [{ role: 'Holder', label: 'Holder', short: 1 }]);
  assert.equal(s.happening, false);
});

test('filling role by role: the last role makes it happen', () => {
  let p = toyDrive();
  p.slots[0].filledBy = [];
  p.slots[1].filledBy = [];
  p = takeSlot(p, edem({ personId: 'tunde', role: 'Mover' }), NOW).plan;
  assert.equal(planStatus(p, NOW).filled, 2); // mover and connector
  assert.equal(p.stage, 'open');
  const r = takeSlot(p, edem(), NOW);
  assert.equal(r.reason.code, 'OK');
  assert.equal(r.plan.stage, 'happening');
  assert.equal(planStatus(r.plan, NOW).happening, true);
  assert.deepEqual(planStatus(r.plan, NOW).missing, []);
});

test('a role that is already filled is refused', () => {
  assert.equal(checkTake(toyDrive(), edem({ role: 'Mover' }), NOW).code, 'ROLE_FULL');
  assert.equal(checkTake(toyDrive(), edem({ role: 'Maker' }), NOW).code, 'ROLE_NOT_IN_PLAN');
});

test('one person holds one slot in a plan', () => {
  const p = takeSlot(toyDrive(), edem(), NOW).plan;
  const again = checkTake(p, edem({ role: 'Connector' }), NOW);
  assert.deepEqual(again, { code: 'ALREADY_IN', role: 'Holder' });
  assert.equal(checkTake(toyDrive(), edem({ personId: 'tunde' }), NOW).code, 'ALREADY_IN');
});

test('terms that do not fit: days and money', () => {
  assert.equal(checkTake(toyDrive(), edem({ span: { from: day(13), to: day(20, 18) } }), NOW).code, 'TIME_DOES_NOT_FIT');
  assert.deepEqual(checkTake(toyDrive(), edem({ priceMinor: 8000 }), NOW), { code: 'ASK_TOO_HIGH', offer: 6000, ask: 8000 });
  // the plan takes a swap, so a higher ask with a swap still fits
  assert.equal(checkTake(toyDrive(), edem({ priceMinor: 8000, swap: true }), NOW).code, 'OK');
  const cashOnly = { ...toyDrive(), pay: { priceMinor: 6000, swap: false } };
  assert.equal(checkTake(cashOnly, edem({ priceMinor: 8000, swap: true }), NOW).code, 'ASK_TOO_HIGH');
});

test('the deadline passing closes an unfilled plan', () => {
  const late = Date.parse(day(11, 18));
  const s = planStatus(toyDrive(), late);
  assert.equal(s.closed, true);
  assert.equal(checkTake(toyDrive(), edem(), late).code, 'CLOSED');
  // a plan that filled before the deadline stays happening
  const p = takeSlot(toyDrive(), edem(), NOW).plan;
  assert.equal(planStatus(p, late).closed, false);
  assert.equal(planStatus(p, late).happening, true);
});

test('a failed take leaves the plan as it was', () => {
  const p = toyDrive();
  const r = takeSlot(p, edem({ role: 'Mover' }), NOW);
  assert.equal(r.plan, p);
  assert.deepEqual(p.slots[0].filledBy, []);
});

test('shared steps run in order once it is happening', () => {
  assert.equal(advance(toyDrive(), 'happening'), null);
  let p: Plan | null = takeSlot(toyDrive(), edem(), NOW).plan;
  assert.equal(advance(p, 'handover'), null);
  for (const s of ['confirmed', 'handover', 'done'] as const) {
    p = advance(p!, s);
    assert.equal(p?.stage, s);
  }
  assert.equal(leaveSlot(p!, 'you'), p);
});

test('leaving an open plan frees the slot', () => {
  const p = takeSlot({ ...toyDrive(), slots: [...toyDrive().slots, { id: 'b', role: 'Backer', need: 1, filledBy: [] }] }, edem(), NOW).plan;
  const q = leaveSlot(p, 'you');
  assert.deepEqual(planStatus(q, NOW).missing.map((m) => m.role), ['Holder', 'Backer']);
});

test('a join plan uses the same model: many slots of one kind', () => {
  const p: Plan = {
    ...toyDrive(), id: 'chairs', mode: 'join', pay: { priceMinor: 1800, swap: false },
    slots: [{ id: 'join', role: 'Joiner', need: 3, filledBy: ['a', 'b'] }],
  };
  const s = planStatus(p, NOW);
  assert.equal(s.filled, 2);
  assert.equal(s.total, 3);
  assert.equal(checkTake(p, edem({ role: 'Joiner', priceMinor: 1500 }), NOW).code, 'PRICE_TOO_HIGH');
  const r = takeSlot(p, edem({ role: 'Joiner', priceMinor: 1800 }), NOW);
  assert.equal(r.plan.stage, 'happening');
});

test('a matched Join aggregate shows as 7 of 8 in the shared model', () => {
  const iso = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 13, h, m)).toISOString();
  const windows = Array.from({ length: 8 }, (_, i) => ({ id: 'w' + i, startsAt: iso(9 + Math.floor(i / 2), (i % 2) * 30), endsAt: iso(9 + Math.floor(i / 2), (i % 2) * 30 + 30) }));
  const pledges: Pledge[] = windows.slice(0, 7).map((w, i) => ({
    participantId: 'n' + i, maxPriceMinor: 1800, windowIds: [w.id], firstSavedAt: new Date(NOW - 1e6 + i).toISOString(), updatedAt: '', status: 'active',
  }));
  const agg: Agg = {
    proposal: { slug: 't', title: 'T', kind: 'appointment', area: '', item: '', unitLabel: '', providerName: '', providerNoun: '', where: '', groupNoun: '', personNoun: '' },
    windows,
    offer: { id: 'o', version: 1, priceMinor: 1800, currency: 'GBP', minParticipants: 8, closesAt: new Date(NOW + 864e5).toISOString(), status: 'open' },
    slots: windows.map((w) => ({ id: 's' + w.id, offerId: 'o', windowId: w.id, capacity: 1 })),
    pledges,
    reservations: [],
  };
  const s = planStatus(fromAgg(agg, NOW), NOW);
  assert.equal(s.mode, 'join');
  assert.equal(s.filled, 7);
  assert.equal(s.total, 8);
  assert.equal(s.happening, false);
});
