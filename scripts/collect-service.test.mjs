import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';
import { pickup, openingHours, alcoholHours } from '../src/data/collect/config.ts';
import { fixtureCatalogue } from '../src/data/collect/fixture.ts';
import {
  createOrder, getOrder, listOrders, staffAction, cancelByCustomer, setPaused, getSettings, availableSlots,
  customerView, staffView, checkStaffPin, recordNotifications, currentRev, normaliseOrderCode, ORDER_CODE_RE,
  CODE_ALPHABET, latestOrder,
} from '../src/lib/collect/service.ts';
import { safeEqual, signSession, verifySession, signGate, verifyGate, checkGatePassword } from '../src/lib/collect/auth.ts';
import { londonTime } from '../src/lib/collect/time.ts';

function harness({ at = londonTime('2026-12-09', '10:00'), config = {} } = {}) {
  let now = at;
  let seed = 7;
  const ctx = {
    store: new MemoryStore(() => now), now: () => now, secret: 'test-secret', ns: 'preview',
    randomInt: max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; },
    catalogue: fixtureCatalogue, config: { ...pickup, ...config }, hours: openingHours, alcoholHours,
  };
  return { ctx, set: d => { now = d; }, advance: ms => { now = new Date(now.getTime() + ms); } };
}
const SLOT = '2026-12-09T12:00:00.000Z'; // 12pm–12:30pm on Wed 9 Dec
const input = (over = {}) => ({
  lines: [{ sku: 'sample-milk-semi-2pt', qty: 2 }, { sku: 'sample-bread-white-800g', qty: 1, substitute: 'similar' }],
  slotStart: SLOT, name: 'Sam Patel', mobile: '07700 900123', email: 'Sam@Example.com', note: 'Please add a bag',
  ip: '1.1.1.1', ...over,
});

test('a customer order is priced on the server, gets a readable code and starts as requested', async () => {
  const { ctx } = harness();
  const res = await createOrder(ctx, input({ lines: [{ sku: 'sample-milk-semi-2pt', qty: 2, pricePence: 1 }] }));
  assert.equal(res.ok, true);
  const { order } = res;
  assert.match(order.code, ORDER_CODE_RE);
  assert.equal(order.status, 'requested');
  assert.equal(order.totalPence, 330);
  assert.equal(order.customer.mobile, '+447700900123');
  assert.equal(order.customer.email, 'sam@example.com');
  assert.equal(order.slot.label, '12pm–12:30pm');
  assert.equal(order.test, true, 'preview orders are always test orders');
  assert.equal(order.payment, 'in-store');
  assert.deepEqual((await getOrder(ctx, order.code.toLowerCase())).code, order.code);
  assert.equal(normaliseOrderCode(`cc-${order.code.toLowerCase()}`), order.code);
});

test('details are validated: name, UK mobile, optional email, note length, payment', async () => {
  const { ctx } = harness();
  assert.equal((await createOrder(ctx, input({ name: '' }))).error, 'invalid-name');
  assert.equal((await createOrder(ctx, input({ name: '<script>' }))).error, 'invalid-name');
  assert.equal((await createOrder(ctx, input({ mobile: '01268 123456' }))).error, 'invalid-mobile');
  assert.equal((await createOrder(ctx, input({ email: 'not-an-email' }))).error, 'invalid-email');
  assert.equal((await createOrder(ctx, input({ note: 'x'.repeat(301) }))).error, 'note-too-long');
  assert.equal((await createOrder(ctx, input({ payment: 'card' }))).error, 'payment-unavailable');
  const noEmail = await createOrder(ctx, input({ email: '' }));
  assert.equal(noEmail.ok, true);
  assert.equal(noEmail.order.customer.email, null);
});

test('AT-09: an 18+ basket needs the confirmation; a basket without it never asks', async () => {
  const { ctx } = harness();
  const lager = [{ sku: 'sample-lager-4x440', qty: 1 }];
  assert.equal((await createOrder(ctx, input({ lines: lager }))).error, 'age-confirmation-required');
  const ok = await createOrder(ctx, input({ lines: lager, ageConfirmed: true }));
  assert.equal(ok.ok, true);
  assert.equal(ok.order.ageConfirmed, true);
  const plain = await createOrder(ctx, input({ ageConfirmed: false }));
  assert.equal(plain.ok, true);
  assert.equal(plain.order.ageConfirmed, false);
});

test('slots must be real, in opening hours and after the lead time', async () => {
  const { ctx } = harness();
  assert.equal((await createOrder(ctx, input({ slotStart: '2026-12-09T10:30:00.000Z' }))).error, 'slot-unavailable', 'inside lead time');
  assert.equal((await createOrder(ctx, input({ slotStart: '2026-12-09T22:30:00.000Z' }))).error, 'slot-unavailable', 'after closing');
  assert.equal((await createOrder(ctx, input({ slotStart: 'tomorrow' }))).error, 'slot-unavailable');
});

test('AT-10: a double tap with the same client token creates exactly one order', async () => {
  const { ctx } = harness();
  const clientToken = 'tok_abcdefghijklmnop1234';
  const [a, b] = await Promise.all([createOrder(ctx, input({ clientToken })), createOrder(ctx, input({ clientToken }))]);
  const oks = [a, b].filter(r => r.ok);
  assert(oks.length >= 1);
  const again = await createOrder(ctx, input({ clientToken }));
  assert.equal(again.ok, true);
  assert.equal(again.created, false);
  assert.equal(again.order.code, oks[0].order.code);
  assert.equal((await listOrders(ctx)).length, 1);
});

test('a retried order gets back the order it already made, even after its slot closes or the shop pauses', async () => {
  const { ctx, advance } = harness();
  const clientToken = 'tok_retry_after_cutoff_1234';
  const first = await createOrder(ctx, input({ clientToken }));
  assert.equal(first.ok, true);
  advance(105 * 60 * 1000); // 11:45: the 12pm slot is now inside the 60-minute lead time
  assert.equal((await createOrder(ctx, input())).error, 'slot-unavailable', 'a new order for that slot is refused');
  const retry = await createOrder(ctx, input({ clientToken }));
  assert.equal(retry.ok, true);
  assert.equal(retry.created, false);
  assert.equal(retry.order.code, first.order.code);
  await setPaused(ctx, true);
  const whilePaused = await createOrder(ctx, input({ clientToken }));
  assert.equal(whilePaused.ok, true);
  assert.equal(whilePaused.order.code, first.order.code);
  assert.equal((await listOrders(ctx)).length, 1);
});

test('a generated code that starts with CC can still be looked up; only a longer CC- prefix is removed', async () => {
  const { ctx } = harness();
  const picks = ['C', 'C', '2', '3'].map(ch => CODE_ALPHABET.indexOf(ch));
  ctx.randomInt = () => picks.shift() ?? 0;
  const { order } = await createOrder(ctx, input());
  assert.equal(order.code, 'CC23');
  assert.equal((await getOrder(ctx, 'CC23'))?.code, 'CC23');
  assert.equal((await getOrder(ctx, 'cc-cc23'))?.code, 'CC23');
  assert.equal(normaliseOrderCode('CC23'), 'CC23');
  assert.equal(normaliseOrderCode('CCCC'), 'CCCC');
  assert.equal(normaliseOrderCode('CC-AB23'), 'AB23');
  assert.equal(normaliseOrderCode('CC'), null);
});

test('the staff board keeps every unfinished order, however many finished ones are newer', async () => {
  const { ctx } = harness();
  const waiting = (await createOrder(ctx, input({ ip: 'w' }))).order;
  for (const ip of ['a', 'b', 'c']) {
    const { order } = await createOrder(ctx, input({ ip }));
    for (const type of ['accept', 'start-picking', 'ready', 'collected']) {
      assert.equal((await staffAction(ctx, order.code, { type })).ok, true, type);
    }
  }
  const board = await listOrders(ctx, 2);
  assert.equal(board.length, 3, 'the waiting order plus the two newest finished ones');
  assert.equal(board.filter(o => o.status === 'collected').length, 2);
  assert.equal(board.at(-1).code, waiting.code, 'still most recent first');
  assert.equal((await latestOrder(ctx)).code, board[0].code, 'the newest order, for the test message');
});

test('paused shop refuses orders; rate limit stops floods from one address', async () => {
  const { ctx } = harness();
  await setPaused(ctx, true);
  assert.deepEqual(await getSettings(ctx), { paused: true });
  assert.equal((await createOrder(ctx, input())).error, 'paused');
  await setPaused(ctx, false);
  for (let i = 0; i < 8; i++) assert.equal((await createOrder(ctx, input({ ip: '9.9.9.9' }))).ok, true);
  assert.equal((await createOrder(ctx, input({ ip: '9.9.9.9' }))).error, 'rate-limited');
  assert.equal((await createOrder(ctx, input({ ip: '8.8.8.8' }))).ok, true);
});

test('AT-07: with an optional cap, two customers racing for the last place: exactly one wins', async () => {
  const { ctx } = harness({ config: { ordersPerSlot: 1 } });
  const [a, b] = await Promise.all([createOrder(ctx, input({ ip: 'a' })), createOrder(ctx, input({ ip: 'b' }))]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal([a, b].find(r => !r.ok).error, 'slot-full');
  const day = (await availableSlots(ctx))[0];
  assert.equal(day.slots.find(s => s.start === SLOT).full, true);
  // AT-11: cancelling frees the place.
  const winner = [a, b].find(r => r.ok).order;
  assert.equal((await cancelByCustomer(ctx, winner.code, winner.token)).ok, true);
  assert.equal((await availableSlots(ctx))[0].slots.find(s => s.start === SLOT).full, false);
  assert.equal((await createOrder(ctx, input({ ip: 'c' }))).ok, true);
});

test('no cap by default: many orders can share a slot', async () => {
  const { ctx } = harness();
  for (const ip of ['a', 'b', 'c', 'd', 'e']) assert.equal((await createOrder(ctx, input({ ip }))).ok, true);
  assert.equal((await availableSlots(ctx))[0].slots.find(s => s.start === SLOT).full, false);
});

test('staff journey: accept → packing → ready → collected, with the customer page following along', async () => {
  const { ctx } = harness();
  const { order } = await createOrder(ctx, input());
  const rev0 = await currentRev(ctx);
  assert.equal((await staffAction(ctx, order.code, { type: 'ready' })).error, 'wrong-state', 'must accept first');
  for (const type of ['accept', 'start-picking', 'ready', 'collected']) {
    const res = await staffAction(ctx, order.code, { type });
    assert.equal(res.ok, true, type);
  }
  const done = await getOrder(ctx, order.code);
  assert.equal(done.status, 'collected');
  assert.deepEqual(done.history.map(h => h.status), ['requested', 'accepted', 'picking', 'ready', 'collected']);
  assert(done.lines.every(l => l.state === 'picked'));
  assert(await currentRev(ctx) > rev0, 'every change bumps the board revision');
  assert.equal((await staffAction(ctx, order.code, { type: 'accept' })).error, 'wrong-state');
});

test('AT-11: customers can cancel before packing starts, not after', async () => {
  const { ctx } = harness();
  const a = (await createOrder(ctx, input({ ip: 'a' }))).order;
  assert.equal((await cancelByCustomer(ctx, a.code, 'wrong-token')).error, 'not-found');
  assert.equal((await cancelByCustomer(ctx, a.code, a.token)).order.status, 'cancelled');
  const b = (await createOrder(ctx, input({ ip: 'b' }))).order;
  await staffAction(ctx, b.code, { type: 'accept' });
  await staffAction(ctx, b.code, { type: 'start-picking' });
  const late = await cancelByCustomer(ctx, b.code, b.token);
  assert.equal(late.error, 'too-late');
  assert.equal(customerView(late.order, ctx.now(), openingHours).canCancel, false);
});

test('AT-12: a ready order becomes a no-show only after the hold time (closing that day)', async () => {
  const h = harness();
  const { order } = await createOrder(h.ctx, input());
  for (const type of ['accept', 'ready']) await staffAction(h.ctx, order.code, { type });
  assert.equal((await staffAction(h.ctx, order.code, { type: 'no-show' })).error, 'too-early');
  h.set(londonTime('2026-12-09', '22:00'));
  assert.equal((await staffAction(h.ctx, order.code, { type: 'no-show' })).order.status, 'no_show');
});

test('AT-14: staff mark a line unavailable or substituted and the customer page shows it', async () => {
  const { ctx } = harness();
  const { order } = await createOrder(ctx, input());
  await staffAction(ctx, order.code, { type: 'accept' });
  assert.equal((await staffAction(ctx, order.code, { type: 'line', index: 0, state: 'unavailable' })).ok, true);
  await staffAction(ctx, order.code, { type: 'line', index: 1, state: 'substituted', note: 'Brown bread instead' });
  assert.equal((await staffAction(ctx, order.code, { type: 'line', index: 5, state: 'picked' })).error, 'bad-line');
  const view = customerView(await getOrder(ctx, order.code), ctx.now(), openingHours);
  assert.equal(view.lines[0].state, 'unavailable');
  assert.equal(view.lines[1].state, 'substituted');
  assert.equal(view.lines[1].staffNote, 'Brown bread instead');
  assert.equal(view.totalPence, 145, 'unavailable milk is not charged');
  assert.equal(view.originalTotalPence, 475);
});

test('Challenge 25 at collection: confirm ID or remove the 18+ lines (refusal recorded)', async () => {
  const { ctx } = harness();
  const lines = [{ sku: 'sample-lager-4x440', qty: 1 }, { sku: 'sample-cola-2l', qty: 1 }];
  const a = (await createOrder(ctx, input({ lines, ageConfirmed: true, ip: 'a' }))).order;
  for (const type of ['accept', 'ready']) await staffAction(ctx, a.code, { type });
  assert.equal((await staffAction(ctx, a.code, { type: 'collected' })).error, 'age-check-required');
  const removed = await staffAction(ctx, a.code, { type: 'collected', ageCheck: 'removed' });
  assert.equal(removed.order.status, 'collected');
  assert.equal(removed.order.lines[0].state, 'removed');
  assert.equal(removed.order.totalPence, 220);
  assert.match(removed.order.history.at(-1).note, /refusal recorded/);
  const b = (await createOrder(ctx, input({ lines, ageConfirmed: true, ip: 'b' }))).order;
  for (const type of ['accept', 'ready']) await staffAction(ctx, b.code, { type });
  const checked = await staffAction(ctx, b.code, { type: 'collected', ageCheck: 'id-checked' });
  assert.equal(checked.order.ageCheck.result, 'id-checked');
  assert.equal(checked.order.totalPence, 770);
});

test('rejecting an order records the reason for the customer', async () => {
  const { ctx } = harness();
  const { order } = await createOrder(ctx, input());
  const res = await staffAction(ctx, order.code, { type: 'reject', reason: 'Out of milk today, sorry' });
  assert.equal(res.order.status, 'rejected');
  assert.equal(customerView(res.order, ctx.now(), openingHours).rejectReason, 'Out of milk today, sorry');
});

test('AT-13: five wrong PINs lock staff out for 15 minutes', async () => {
  const h = harness();
  for (let i = 0; i < 4; i++) assert.deepEqual(await checkStaffPin(h.ctx, '0000', '4321', 'ip', safeEqual), { ok: false, locked: false });
  assert.deepEqual(await checkStaffPin(h.ctx, '0000', '4321', 'ip', safeEqual), { ok: false, locked: true });
  assert.deepEqual(await checkStaffPin(h.ctx, '4321', '4321', 'ip', safeEqual), { ok: false, locked: true }, 'even the right PIN while locked');
  h.advance(16 * 60e3);
  assert.deepEqual(await checkStaffPin(h.ctx, '4321', '4321', 'ip', safeEqual), { ok: true, locked: false });
});

test('signed staff sessions and preview gate cookies expire and cannot be forged', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const token = signSession('s3cret', now);
  assert(verifySession(token, 's3cret', now));
  assert(!verifySession(token, 'other', now));
  assert(!verifySession(token, 's3cret', new Date(now.getTime() + 13 * 3600e3)));
  assert(!verifySession(`${Date.now() + 1e9}.forged`, 's3cret', now));
  const gate = signGate('s3cret', now);
  assert(verifyGate(gate, 's3cret', now));
  assert(!verifySession(gate, 's3cret', now), 'a gate cookie is not a staff session');
  assert(checkGatePassword(' Coco ', 'coco'));
  assert(!checkGatePassword('', ''));
});

test('views: the customer page never sees the token or full mobile; staff never see the token', async () => {
  const { ctx } = harness();
  const { order } = await createOrder(ctx, input());
  const cv = JSON.stringify(customerView(order, ctx.now(), openingHours));
  assert(!cv.includes(order.token));
  assert(!cv.includes('+447700900123'));
  assert(!cv.includes('Patel'), 'first name only');
  const sv = staffView(order, openingHours);
  assert.equal('token' in sv, false);
  assert.equal(sv.customer.mobile, '+447700900123');
  assert.equal(sv.holdUntil, '2026-12-09T22:00:00.000Z');
  // With the catalogue, each line carries its product picture for the pick list (when it has one).
  const pictured = { ...ctx.catalogue, items: ctx.catalogue.items.map(i => (i.sku === order.lines[0].sku ? { ...i, image: '/collect/items/test.webp' } : i)) };
  const withPics = staffView(order, openingHours, undefined, pictured);
  assert.equal(withPics.lines[0].image, '/collect/items/test.webp');
  assert.equal(order.lines[0].image, undefined, 'the saved order is left as it is');
});

test('notification results are logged on the order for staff', async () => {
  const { ctx } = harness();
  const { order } = await createOrder(ctx, input());
  await recordNotifications(ctx, order.code, [{ at: ctx.now().toISOString(), channel: 'email', kind: 'received', to: 's***@example.com', ok: true, provider: 'resend' }]);
  assert.equal((await getOrder(ctx, order.code)).notifications.length, 1);
});
