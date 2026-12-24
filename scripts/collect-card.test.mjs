import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';
import { pickup, openingHours, alcoholHours } from '../src/data/collect/config.ts';
import { fixtureCatalogue } from '../src/data/collect/fixture.ts';
import {
  createOrder, getOrder, listOrders, staffAction, cancelByCustomer, attachCheckout, applyCardOutcome, payInShopInstead,
  cardHoldEnded, sentToShop, cardOrdersToCheck, currentRev, withLock, LOCK_SECONDS,
} from '../src/lib/collect/service.ts';
import { londonTime } from '../src/lib/collect/time.ts';

const lager = fixtureCatalogue.items.find(i => i.sku === 'sample-lager-4x440');
const withVape = {
  ...fixtureCatalogue,
  items: [...fixtureCatalogue.items, { ...lager, sku: 'sample-vape-kit', name: 'Sample vape kit', packSize: '1 kit', category: 'vapes', food: false, allergens: undefined, pricePence: 599 }],
};

/** A shop with card payments on, a fake card gateway that records what it was asked to do. */
function harness({ payments = {}, gateway, catalogue = fixtureCatalogue } = {}) {
  let now = londonTime('2026-12-09', '10:00');
  let seed = 11;
  const calls = [];
  const ctx = {
    store: new MemoryStore(() => now), now: () => now, secret: 'test-secret', ns: 'preview',
    randomInt: max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; },
    catalogue, config: { ...pickup }, hours: openingHours, alcoholHours,
    payments: { card: true, cardMode: 'test', vapesByCard: false, feePence: 30, ...payments },
    gateway: gateway ?? {
      capture: async (order, amount) => { calls.push(['capture', order.code, amount]); return { ok: true, capturedPence: amount }; },
      release: async order => { calls.push(['release', order.code]); return { ok: true }; },
    },
  };
  return { ctx, calls, advance: ms => { now = new Date(now.getTime() + ms); }, at: (day, time) => { now = londonTime(day, time); } };
}
const SLOT = '2026-12-09T12:00:00.000Z';
const input = (over = {}) => ({
  lines: [{ sku: 'sample-milk-semi-2pt', qty: 2 }, { sku: 'sample-bread-white-800g', qty: 1 }],
  slotStart: SLOT, name: 'Sam Patel', mobile: '07700 900123', email: 'sam@example.com', ip: '1.1.1.1', payment: 'card', ...over,
});

async function paidOrder(h, over) {
  const { order } = await createOrder(h.ctx, input(over));
  await attachCheckout(h.ctx, order.code, { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', expiresAt: '2026-12-09T10:40:00.000Z', attempt: 1 });
  const res = await applyCardOutcome(h.ctx, order.code, { sessionId: 'cs_test_1', state: 'authorised', paymentIntentId: 'pi_1', amountPence: order.totalPence });
  assert.equal(res.changed, 'paid');
  return res.order;
}

test('a card order waits for Stripe, out of sight of the shop, and the 30p fee is on the total', async () => {
  const h = harness();
  const res = await createOrder(h.ctx, input());
  assert.equal(res.ok, true);
  const { order } = res;
  assert.equal(order.status, 'awaiting_payment');
  assert.equal(order.itemsPence, 165 * 2 + 145);
  assert.equal(order.feePence, 30);
  assert.equal(order.totalPence, 165 * 2 + 145 + 30);
  assert.equal(order.card.status, 'pending');
  assert.equal(sentToShop(order), false, 'not on the staff board yet');
  assert.equal(order.test, true);

  await attachCheckout(h.ctx, order.code, { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', expiresAt: '2026-12-09T10:40:00.000Z', attempt: 1 });
  h.advance(30_000);
  assert.deepEqual(cardOrdersToCheck(await listOrders(h.ctx), h.ctx.now()).map(o => o.code), [order.code], 'the staff board asks Stripe about it');

  const rev = await currentRev(h.ctx);
  const paid = await applyCardOutcome(h.ctx, order.code, { sessionId: 'cs_test_1', state: 'authorised', paymentIntentId: 'pi_1', amountPence: order.totalPence });
  assert.equal(paid.changed, 'paid');
  assert.equal(paid.order.status, 'requested');
  assert.equal(paid.order.card.status, 'authorised');
  assert.equal(paid.order.card.authorisedPence, order.totalPence);
  assert.equal(sentToShop(paid.order), true, 'now the shop hears about it');
  assert.ok(await currentRev(h.ctx) > rev);

  // The webhook and the customer's return can both report the same payment: only the first counts.
  const repeat = await applyCardOutcome(h.ctx, order.code, { sessionId: 'cs_test_1', state: 'authorised', paymentIntentId: 'pi_1', amountPence: order.totalPence });
  assert.equal(repeat.changed, null);
  // A second, different payment for an order that is already paid is flagged so it can be let go.
  const second = await applyCardOutcome(h.ctx, order.code, { sessionId: 'cs_test_2', state: 'authorised', paymentIntentId: 'pi_2', amountPence: order.totalPence });
  assert.equal(second.changed, 'duplicate');
  assert.equal(h.calls.length, 0, 'nothing charged yet');
});

test('the card is charged at collection, only for what is handed over', async () => {
  const h = harness();
  const order = await paidOrder(h);
  await staffAction(h.ctx, order.code, { type: 'accept' });
  await staffAction(h.ctx, order.code, { type: 'line', index: 1, state: 'unavailable' });
  await staffAction(h.ctx, order.code, { type: 'ready' });
  const done = await staffAction(h.ctx, order.code, { type: 'collected' });
  assert.equal(done.ok, true);
  assert.equal(done.order.status, 'collected');
  assert.deepEqual(h.calls, [['capture', order.code, 165 * 2 + 30]], 'bread was not available, so it comes off');
  assert.equal(done.order.card.status, 'captured');
  assert.equal(done.order.card.capturedPence, 165 * 2 + 30);
});

test('18+ items refused at the counter are not charged', async () => {
  const h = harness();
  const order = await paidOrder(h, { lines: [{ sku: 'sample-milk-semi-2pt', qty: 1 }, { sku: 'sample-lager-4x440', qty: 1 }], ageConfirmed: true });
  await staffAction(h.ctx, order.code, { type: 'accept' });
  await staffAction(h.ctx, order.code, { type: 'ready' });
  assert.equal((await staffAction(h.ctx, order.code, { type: 'collected' })).error, 'age-check-required');
  const done = await staffAction(h.ctx, order.code, { type: 'collected', ageCheck: 'removed' });
  assert.equal(done.ok, true);
  assert.deepEqual(h.calls, [['capture', order.code, 165 + 30]]);
});

test('if the card cannot be charged, staff can take payment at the till instead', async () => {
  const calls = [];
  const h = harness({
    gateway: {
      capture: async () => { calls.push('capture'); return { ok: false, error: 'Your card was declined.' }; },
      release: async () => { calls.push('release'); return { ok: true }; },
    },
  });
  const order = await paidOrder(h);
  await staffAction(h.ctx, order.code, { type: 'accept' });
  await staffAction(h.ctx, order.code, { type: 'ready' });
  const failed = await staffAction(h.ctx, order.code, { type: 'collected' });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'capture-failed');
  assert.equal(failed.message, 'Your card was declined.');
  assert.equal((await getOrder(h.ctx, order.code)).status, 'ready', 'nothing changed');
  const till = await staffAction(h.ctx, order.code, { type: 'collected', payAtTill: true });
  assert.equal(till.ok, true);
  assert.equal(till.order.payment, 'in-store');
  assert.equal(till.order.card.status, 'released');
  assert.deepEqual(calls, ['capture', 'release']);
});

test('a rejected, cancelled or uncollected order lets go of the card hold', async () => {
  const h = harness();
  const rejected = await paidOrder(h);
  await staffAction(h.ctx, rejected.code, { type: 'reject', reason: 'Out of stock' });
  assert.equal((await getOrder(h.ctx, rejected.code)).card.status, 'released');

  const cancelled = await paidOrder(h, { mobile: '07700 900124', ip: '2.2.2.2' });
  const res = await cancelByCustomer(h.ctx, cancelled.code, cancelled.token);
  assert.equal(res.ok, true);
  assert.equal(res.order.card.status, 'released');

  const noShow = await paidOrder(h, { mobile: '07700 900125', ip: '3.3.3.3' });
  await staffAction(h.ctx, noShow.code, { type: 'accept' });
  await staffAction(h.ctx, noShow.code, { type: 'ready' });
  assert.equal((await staffAction(h.ctx, noShow.code, { type: 'no-show' })).error, 'too-early');
  h.at('2026-12-09', '23:30');
  assert.equal((await staffAction(h.ctx, noShow.code, { type: 'no-show' })).ok, true);
  assert.deepEqual(h.calls.map(c => c[0]), ['release', 'release', 'release']);
  assert.ok(!h.calls.some(c => c[0] === 'capture'));
});

test('an unpaid checkout can be dropped, switched to paying in the shop, or run out', async () => {
  const h = harness();
  const a = (await createOrder(h.ctx, input())).order;
  const cancel = await cancelByCustomer(h.ctx, a.code, a.token);
  assert.equal(cancel.ok, true);
  assert.equal(cancel.wasAwaitingPayment, true);
  assert.equal(h.calls.length, 0, 'nothing was held, so nothing to release');

  const b = (await createOrder(h.ctx, input({ mobile: '07700 900126', ip: '4.4.4.4' }))).order;
  await attachCheckout(h.ctx, b.code, { id: 'cs_b', url: 'https://checkout.stripe.com/c/pay/cs_b', expiresAt: '2026-12-09T10:40:00.000Z', attempt: 1 });
  const switched = await payInShopInstead(h.ctx, b.code, b.token);
  assert.equal(switched.ok, true);
  assert.equal(switched.openCheckout, 'cs_b', 'the caller closes it on Stripe');
  assert.equal(switched.order.status, 'requested');
  assert.equal(switched.order.payment, 'in-store');
  assert.equal(sentToShop(switched.order), true);
  assert.equal((await payInShopInstead(h.ctx, b.code, b.token)).error, 'too-late');

  const c = (await createOrder(h.ctx, input({ mobile: '07700 900127', ip: '5.5.5.5' }))).order;
  await attachCheckout(h.ctx, c.code, { id: 'cs_c', url: 'https://checkout.stripe.com/c/pay/cs_c', expiresAt: '2026-12-09T10:40:00.000Z', attempt: 1 });
  const old = await applyCardOutcome(h.ctx, c.code, { sessionId: 'cs_old', state: 'expired', paymentIntentId: null, amountPence: 0 });
  assert.equal(old.changed, null, 'an older checkout running out changes nothing');
  const gone = await applyCardOutcome(h.ctx, c.code, { sessionId: 'cs_c', state: 'expired', paymentIntentId: null, amountPence: 0 });
  assert.equal(gone.changed, 'expired');
  assert.equal(gone.order.status, 'expired');
  assert.equal(sentToShop(gone.order), false, 'the shop never hears about it');
});

test('a hold that ends on Stripe turns the order into pay at the till', async () => {
  const h = harness();
  const order = await paidOrder(h);
  assert.equal((await cardHoldEnded(h.ctx, order.code, 'pi_other')).card.status, 'authorised', 'another payment: ignored');
  const ended = await cardHoldEnded(h.ctx, order.code, 'pi_1');
  assert.equal(ended.payment, 'in-store');
  assert.equal(ended.card.status, 'released');
  assert.match(ended.card.error, /till/);
  assert.equal(ended.status, 'requested', 'the order carries on');
});

test('vapes are paid in the shop until card payments for them are switched on', async () => {
  const h = harness({ catalogue: withVape });
  const vape = { lines: [{ sku: 'sample-vape-kit', qty: 1 }], ageConfirmed: true };
  assert.equal((await createOrder(h.ctx, input(vape))).error, 'card-not-for-vapes');
  assert.equal((await createOrder(h.ctx, input({ ...vape, payment: 'in-store' }))).ok, true);
  const on = harness({ catalogue: withVape, payments: { vapesByCard: true } });
  assert.equal((await createOrder(on.ctx, input(vape))).order.status, 'awaiting_payment');
});

test('without card payments set up, only paying in the shop is offered', async () => {
  const h = harness({ payments: { card: false } });
  assert.equal((await createOrder(h.ctx, input())).error, 'payment-unavailable');
  const shop = await createOrder(h.ctx, input({ payment: 'in-store' }));
  assert.equal(shop.order.status, 'requested');
  assert.equal(shop.order.totalPence, 165 * 2 + 145 + 30, 'the fee applies when paying in the shop too');
});

test('when Stripe cannot confirm the hold is gone, nothing changes and the till takes nothing yet', async () => {
  let releases = 0;
  const h = harness({
    gateway: {
      // The charge may have gone through with its answer lost: nobody knows yet.
      capture: async () => ({ ok: false, error: 'Stripe could not be reached' }),
      release: async () => (++releases === 1 ? { ok: false, error: 'Stripe could not be reached' } : { ok: true }),
    },
  });
  const order = await paidOrder(h);
  await staffAction(h.ctx, order.code, { type: 'accept' });
  await staffAction(h.ctx, order.code, { type: 'ready' });
  assert.equal((await staffAction(h.ctx, order.code, { type: 'collected' })).error, 'capture-failed');
  const unsure = await staffAction(h.ctx, order.code, { type: 'collected', payAtTill: true });
  assert.equal(unsure.ok, false);
  assert.equal(unsure.error, 'release-failed');
  assert.match(unsure.message, /Couldn't release the card hold/);
  const kept = await getOrder(h.ctx, order.code);
  assert.equal(kept.status, 'ready', 'not collected');
  assert.equal(kept.payment, 'card', 'not switched to the till');
  assert.equal(kept.card.status, 'authorised', 'still held, so it can be tried again');
  const again = await staffAction(h.ctx, order.code, { type: 'collected', payAtTill: true });
  assert.equal(again.ok, true);
  assert.equal(again.order.status, 'collected');
  assert.equal(again.order.payment, 'in-store');
  assert.equal(again.order.card.status, 'released');
});

test('the board asks Stripe about the card orders it checked longest ago, never-checked first', async () => {
  const h = harness();
  const made = [];
  for (const n of [1, 2, 3]) {
    const { order } = await createOrder(h.ctx, input({ mobile: `07700 90012${n}`, ip: `${n}.${n}.${n}.${n}` }));
    await attachCheckout(h.ctx, order.code, { id: `cs_test_${n}`, url: `https://checkout.stripe.com/c/pay/cs_test_${n}`, expiresAt: '2026-12-09T10:40:00.000Z', attempt: 1 });
    made.push(order.code);
    h.advance(1000);
  }
  // The newest two were asked about a minute apart; the oldest never was.
  h.advance(60e3);
  await applyCardOutcome(h.ctx, made[2], { sessionId: 'cs_test_3', state: 'open', paymentIntentId: null, amountPence: 0 });
  h.advance(60e3);
  await applyCardOutcome(h.ctx, made[1], { sessionId: 'cs_test_2', state: 'open', paymentIntentId: null, amountPence: 0 });
  h.advance(60e3);
  const due = cardOrdersToCheck(await listOrders(h.ctx), h.ctx.now(), 20).map(o => o.code);
  assert.deepEqual(due, [made[0], made[2], made[1]]);
});

test('an order lock outlasts the slowest card step, and only its holder lets it go', async () => {
  assert.ok(LOCK_SECONDS >= 2 * 15 + 10, 'room for two Stripe calls of up to 15 seconds each');
  const h = harness();
  const store = h.ctx.store;
  const taken = [];
  const realSet = store.set.bind(store);
  store.set = async (key, value, opts) => { if (opts?.nx) taken.push({ key, ex: opts.ex }); return realSet(key, value, opts); };
  await withLock(h.ctx, 'ABCD12', async () => {
    // This holder runs past its lease, and another request takes the lock meanwhile.
    h.advance((LOCK_SECONDS + 1) * 1000);
    assert.equal(await store.set(taken[0].key, 'newer-holder', { nx: true, ex: LOCK_SECONDS }), true);
  });
  assert.equal(taken[0].ex, LOCK_SECONDS);
  assert.equal(await store.get(taken[0].key), 'newer-holder', 'the newer lock is left alone');
  await store.del(taken[0].key);
  await withLock(h.ctx, 'ABCD12', async () => {});
  assert.equal(await store.get(taken[0].key), null, 'a holder lets go of its own lock');
});

test('a card that turns out to be charged already is never charged again at the till', async () => {
  const h = harness({
    gateway: {
      capture: async () => ({ ok: false, error: 'Stripe could not be reached' }),
      release: async () => ({ ok: false, error: 'The card was already charged', capturedPence: 505 }),
    },
  });
  const order = await paidOrder(h);
  await staffAction(h.ctx, order.code, { type: 'accept' });
  await staffAction(h.ctx, order.code, { type: 'ready' });
  assert.equal((await staffAction(h.ctx, order.code, { type: 'collected' })).error, 'capture-failed');
  const done = await staffAction(h.ctx, order.code, { type: 'collected', payAtTill: true });
  assert.equal(done.ok, true);
  assert.equal(done.order.payment, 'card', 'still a card payment');
  assert.equal(done.order.card.status, 'captured');
  assert.equal(done.order.card.capturedPence, 505);
  assert.match(done.order.history.at(-1).note, /nothing to pay at the till/);
});
