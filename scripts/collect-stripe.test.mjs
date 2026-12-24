import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  stripeConfigFromEnv, verifyStripeSignature, ensureWebhook, createCheckout, checkoutOutcome, StripeError, WEBHOOK_EVENTS,
  checkStripeKey, keyCheckOk,
} from '../src/lib/collect/stripe.ts';

// Made-up keys in the right shape. None of them work anywhere.
const TEST = `sk_test_${'a'.repeat(24)}`;
const LIVE = `sk_live_${'b'.repeat(24)}`;
const R_TEST = `rk_test_${'c'.repeat(24)}`;
const R_LIVE = `rk_live_${'d'.repeat(24)}`;
const cfg = (key, where) => stripeConfigFromEnv({ STRIPE_SECRET_KEY: key }, where);

test('a test order can only ever use a test key, and a real order only a live key on the live site', () => {
  // Test ordering: preview links, or a test run on the live site.
  assert.equal(cfg(TEST, { production: false, liveOrders: false })?.mode, 'test');
  assert.equal(cfg(R_TEST, { production: true, liveOrders: false })?.mode, 'test');
  assert.equal(cfg(LIVE, { production: false, liveOrders: false }), null);
  assert.equal(cfg(R_LIVE, { production: true, liveOrders: false }), null, 'a live key never pays for a test order');
  // Real orders.
  assert.equal(cfg(R_LIVE, { production: true, liveOrders: true })?.mode, 'live');
  assert.equal(cfg(LIVE, { production: true, liveOrders: true })?.mode, 'live');
  assert.equal(cfg(LIVE, { production: false, liveOrders: true }), null, 'live money only on the live site');
  assert.equal(cfg(TEST, { production: true, liveOrders: true }), null, 'a real order never runs on a test card');
  // Not a usable secret key at all.
  for (const bad of ['', `pk_live_${'e'.repeat(24)}`, 'sk_live_short', `whsec_${'f'.repeat(24)}`, `sk_live_${'g'.repeat(20)} x`]) {
    assert.equal(cfg(bad, { production: true, liveOrders: true }), null, bad);
  }
});

test('the fake Stripe address used by tests is ignored on the live site', () => {
  const env = { STRIPE_SECRET_KEY: TEST, STRIPE_API_BASE: 'http://127.0.0.1:9/' };
  assert.equal(stripeConfigFromEnv(env, { production: false, liveOrders: false }).apiBase, 'http://127.0.0.1:9');
  assert.equal(stripeConfigFromEnv(env, { production: true, liveOrders: false }).apiBase, 'https://api.stripe.com');
});

const sign = (payload, secret, t) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;

test('webhook events are only trusted with a valid signature from the last five minutes', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const t = Math.floor(now.getTime() / 1000);
  const body = '{"type":"checkout.session.completed"}';
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_one', t), ['whsec_one'], now), true);
  assert.equal(verifyStripeSignature(body, `${sign(body, 'whsec_old', t)},v1=${'0'.repeat(64)}`, ['whsec_one', 'whsec_old'], now), true);
  assert.equal(verifyStripeSignature(`${body} `, sign(body, 'whsec_one', t), ['whsec_one'], now), false, 'changed body');
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_two', t), ['whsec_one'], now), false, 'wrong secret');
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_one', t - 301), ['whsec_one'], now), false, 'too old');
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_one', t), [], now), false, 'no secret saved');
  assert.equal(verifyStripeSignature(body, null, ['whsec_one'], now), false);
  assert.equal(verifyStripeSignature(body, 'nonsense', ['whsec_one'], now), false);
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A tiny stand-in for Stripe's webhook endpoints API. */
function fakeStripe(existing = []) {
  const endpoints = existing.map(e => ({ ...e }));
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push(`${init.method} ${u.pathname}`);
    assert.match(init.headers.Authorization, /^Bearer (sk|rk)_test_/);
    if (init.method === 'GET' && u.pathname === '/v1/webhook_endpoints') return json({ data: endpoints });
    if (init.method === 'DELETE') {
      const id = u.pathname.split('/').pop();
      endpoints.splice(endpoints.findIndex(e => e.id === id), 1);
      return json({ id, deleted: true });
    }
    if (init.method === 'POST' && u.pathname === '/v1/webhook_endpoints') {
      const form = new URLSearchParams(init.body);
      const made = {
        id: `we_new_${++n}`, url: form.get('url'), status: 'enabled', metadata: { app: form.get('metadata[app]') },
        enabled_events: [...form.entries()].filter(([k]) => k.startsWith('enabled_events')).map(([, v]) => v),
      };
      endpoints.push(made);
      return json({ ...made, secret: `whsec_new_${n}` });
    }
    return json({ error: { message: 'unexpected call' } }, 400);
  };
  return { fetchImpl, endpoints, calls };
}

function memoryKv() {
  const map = new Map();
  return { map, get: async k => map.get(k) ?? null, set: async (k, v) => { map.set(k, v); } };
}

const URL_OK = 'https://cocolocal.co.uk/api/collect/stripe/webhook';
const testCfg = cfg(R_TEST, { production: true, liveOrders: false });

test('the site sets up its own webhook once and reuses it', async () => {
  const stripe = fakeStripe();
  const kv = memoryKv();
  const first = await ensureWebhook(testCfg, URL_OK, kv, stripe.fetchImpl);
  assert.deepEqual(first, { secret: 'whsec_new_1', created: true });
  assert.equal(stripe.endpoints.length, 1);
  assert.deepEqual(stripe.endpoints[0].enabled_events, WEBHOOK_EVENTS);
  const again = await ensureWebhook(testCfg, URL_OK, kv, stripe.fetchImpl);
  assert.deepEqual(again, { secret: 'whsec_new_1', created: false });
  assert.equal(stripe.calls.filter(c => c.startsWith('POST')).length, 1, 'no second endpoint');
});

test('a webhook whose secret was lost is replaced, and nobody else\'s endpoint is touched', async () => {
  const stripe = fakeStripe([
    { id: 'we_ours', url: URL_OK, status: 'enabled', metadata: { app: 'cocolocal-collect' } },
    { id: 'we_someone_else', url: URL_OK, status: 'enabled', metadata: {} },
    { id: 'we_other_url', url: 'https://example.com/hook', status: 'enabled', metadata: { app: 'cocolocal-collect' } },
  ]);
  const made = await ensureWebhook(testCfg, URL_OK, memoryKv(), stripe.fetchImpl);
  assert.equal(made.created, true);
  assert.deepEqual(stripe.endpoints.map(e => e.id).sort(), ['we_new_1', 'we_other_url', 'we_someone_else']);
});

test('a key that may not manage webhooks fails with Stripe\'s own message', async () => {
  const fetchImpl = async () => json({ error: { type: 'invalid_request_error', message: 'The provided key does not have the required permissions for this endpoint.' } }, 403);
  await assert.rejects(ensureWebhook(testCfg, URL_OK, memoryKv(), fetchImpl), e => e instanceof StripeError && e.status === 403 && /permissions/.test(e.message));
});

test('the checkout only holds the card, in pounds, with the order on it', async () => {
  let sent;
  const fetchImpl = async (url, init) => { sent = { url, init }; return json({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', status: 'open', payment_status: 'unpaid', payment_intent: null }); };
  const session = await createCheckout(testCfg, {
    code: 'AB23', ns: 'preview', email: 'sam@example.com', attempt: 1,
    lines: [{ name: 'Milk', unitPence: 165, qty: 2 }, { name: 'Collection fee', unitPence: 30, qty: 1 }],
    successUrl: 'https://x.test/ok', cancelUrl: 'https://x.test/back', expiresAt: new Date('2026-12-27T10:40:00Z'),
  }, fetchImpl);
  assert.equal(session.id, 'cs_test_1');
  assert.equal(new URL(sent.url).pathname, '/v1/checkout/sessions');
  assert.equal(sent.init.headers['Idempotency-Key'], 'cc-checkout-preview-AB23-1');
  const form = new URLSearchParams(sent.init.body);
  assert.equal(form.get('mode'), 'payment');
  assert.equal(form.get('payment_method_types[0]'), 'card');
  assert.equal(form.get('payment_intent_data[capture_method]'), 'manual');
  assert.equal(form.get('line_items[0][price_data][currency]'), 'gbp');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '165');
  assert.equal(form.get('line_items[0][quantity]'), '2');
  assert.equal(form.get('line_items[1][price_data][product_data][name]'), 'Collection fee');
  assert.equal(form.get('metadata[order]'), 'AB23');
  assert.equal(form.get('payment_intent_data[metadata][ns]'), 'preview');
  assert.equal(form.get('customer_email'), 'sam@example.com');
  assert.equal(form.get('expires_at'), String(Date.parse('2026-12-27T10:40:00Z') / 1000));
});

test('what a checkout means for the order', () => {
  const pi = (status, extra = {}) => ({ id: 'pi_1', status, amount: 360, amount_capturable: 0, amount_received: 0, livemode: false, metadata: null, ...extra });
  assert.deepEqual(checkoutOutcome({ id: 'cs', url: null, status: 'complete', payment_status: 'unpaid', payment_intent: pi('requires_capture', { amount_capturable: 360 }) }), { state: 'authorised', paymentIntentId: 'pi_1', amountPence: 360 });
  assert.deepEqual(checkoutOutcome({ id: 'cs', url: null, status: 'complete', payment_status: 'paid', payment_intent: pi('succeeded', { amount_received: 360 }) }), { state: 'captured', paymentIntentId: 'pi_1', amountPence: 360 });
  assert.equal(checkoutOutcome({ id: 'cs', url: null, status: 'expired', payment_status: 'unpaid', payment_intent: null }).state, 'expired');
  assert.equal(checkoutOutcome({ id: 'cs', url: 'https://checkout.stripe.com/x', status: 'open', payment_status: 'unpaid', payment_intent: null }).state, 'open');
  assert.equal(checkoutOutcome({ id: 'cs', url: null, status: 'complete', payment_status: 'unpaid', payment_intent: pi('canceled') }).state, 'failed');
});

test('the card gateway asks Stripe what happened before calling a charge or a release done', async () => {
  const { stripeGateway } = await import('../src/lib/collect/runtime.ts');
  const order = { code: 'AB23', card: { paymentIntentId: 'pi_1' } };
  const stripe = (piStatus, failWith) => async (url, init) => {
    const path = new URL(url).pathname;
    if (init.method === 'GET' && path === '/v1/payment_intents/pi_1') return json({ id: 'pi_1', status: piStatus, amount: 505, amount_capturable: 0, amount_received: piStatus === 'succeeded' ? 505 : 0 });
    if (failWith) return json({ error: { code: failWith.code, message: failWith.message } }, failWith.status);
    return json({ id: 'pi_1', status: path.endsWith('/capture') ? 'succeeded' : 'canceled', amount: 505, amount_received: path.endsWith('/capture') ? 400 : 0 });
  };
  const unexpected = { status: 400, code: 'payment_intent_unexpected_state', message: 'This PaymentIntent could not be captured because it has a status of succeeded.' };
  const gw = (piStatus, failWith) => stripeGateway(testCfg, 'preview', stripe(piStatus, failWith));

  assert.deepEqual(await gw('requires_capture').capture(order, 400), { ok: true, capturedPence: 400 });
  assert.deepEqual(await gw('succeeded', unexpected).capture(order, 400), { ok: true, capturedPence: 505 }, 'an earlier try went through');
  assert.equal((await gw('canceled', unexpected).capture(order, 400)).ok, false);
  assert.deepEqual(await gw('requires_capture').release(order), { ok: true });
  assert.deepEqual(await gw('canceled', unexpected).release(order), { ok: true }, 'already let go of');
  const charged = await gw('succeeded', unexpected).release(order);
  assert.equal(charged.ok, false);
  assert.equal(charged.capturedPence, 505, 'already charged: the till must not take money too');
  assert.deepEqual(await gw('canceled', { status: 404, code: 'resource_missing', message: 'No such payment_intent' }).release(order), { ok: true });
  assert.equal((await stripeGateway(testCfg, 'preview', async () => { throw new TypeError('fetch failed'); }).capture(order, 400)).ok, false);
});

test('the key check asks about objects that don\'t exist, so it never creates or charges anything', async () => {
  const cfg = { secretKey: 'rk_live_x', mode: 'live', apiBase: 'https://api.stripe.com' };
  const calls = [];
  const stripe = answers => async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    const [status, error] = answers(new URL(url).pathname);
    return new Response(JSON.stringify({ error }), { status });
  };
  const missing = { type: 'invalid_request_error', code: 'resource_missing', message: 'No such object' };
  const now = new Date('2026-12-25T10:00:00Z');
  const allowed = await checkStripeKey(cfg, now, stripe(() => [404, missing]));
  assert.deepEqual(allowed, { at: now.toISOString(), mode: 'live', checkout: 'ok', payments: 'ok', webhooks: 'ok' });
  assert.equal(keyCheckOk(allowed), true);
  assert.deepEqual(calls.sort(), [
    'DELETE /v1/webhook_endpoints/we_coco_key_check',
    'POST /v1/checkout/sessions/cs_coco_key_check/expire',
    'POST /v1/payment_intents/pi_coco_key_check/cancel',
  ]);

  // A restricted key without Webhook Endpoints: Write.
  const noWebhooks = await checkStripeKey(cfg, now, stripe(path => path.includes('webhook')
    ? [403, { type: 'invalid_request_error', message: 'The provided key does not have the required permissions for this endpoint' }]
    : [404, missing]));
  assert.deepEqual([noWebhooks.checkout, noWebhooks.payments, noWebhooks.webhooks], ['ok', 'ok', 'missing']);
  assert.equal(keyCheckOk(noWebhooks), false);

  const revoked = await checkStripeKey(cfg, now, stripe(() => [401, { type: 'invalid_request_error', message: 'Invalid API Key provided' }]));
  assert.deepEqual([revoked.checkout, revoked.payments, revoked.webhooks], ['bad-key', 'bad-key', 'bad-key']);
  const offline = await checkStripeKey(cfg, now, async () => { throw new Error('offline'); });
  assert.equal(offline.checkout, 'unknown');
  assert.equal(keyCheckOk(null), false);
});
