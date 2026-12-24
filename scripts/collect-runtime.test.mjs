import test from 'node:test';
import assert from 'node:assert/strict';
import { collectMode, isProduction } from '../src/lib/collect/mode.ts';
import { collectRuntime, setupStatus, notifyDeps, DEMO_STAFF_PIN } from '../src/lib/collect/runtime.ts';
import { FallbackStore, isNetworkError } from '../src/lib/collect/network.ts';
import { publicFrom, collectButton, collectionFee, feeLabel } from '../src/lib/collect/public.ts';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';

const PROD = { VERCEL_ENV: 'production', NODE_ENV: 'production' };
const PREVIEW = { VERCEL_ENV: 'preview', NODE_ENV: 'production' };

test('click & collect is off on the live site unless COLLECT_MODE says otherwise', () => {
  assert.equal(collectMode(PROD), 'off');
  assert.equal(collectMode(PREVIEW), 'preview');
  assert.equal(collectMode({ NODE_ENV: 'development' }), 'preview');
  assert.equal(collectMode({ NODE_ENV: 'production' }), 'off', 'a local production build behaves like the live site');
  assert.equal(collectMode({ NODE_ENV: 'production', COLLECT_ALLOW_DEMO: '1' }), 'preview');
  assert.equal(collectMode({ ...PROD, COLLECT_MODE: 'preview' }), 'preview');
  assert.equal(collectMode({ ...PREVIEW, COLLECT_MODE: ' OFF ' }), 'off');
  assert.equal(collectMode({ ...PROD, COLLECT_MODE: 'yes please' }), 'off', 'unknown values fall back to the safe default');
  assert.equal(isProduction(PREVIEW), false);
});

test('off means no runtime at all', () => {
  assert.equal(collectRuntime(PROD), null);
  assert.equal(collectRuntime({ ...PREVIEW, COLLECT_MODE: 'off' }), null);
});

test('a preview deployment without keys runs the labelled demo: memory store, demo PIN, no gate', () => {
  const rt = collectRuntime(PREVIEW);
  assert.equal(rt.mode, 'preview');
  assert.equal(rt.storage, 'memory');
  assert.equal(rt.staffPin, DEMO_STAFF_PIN);
  assert.equal(rt.demoPin, true);
  assert.equal(rt.gate.required, false);
  assert.equal(rt.ctx.ns, 'preview');
  assert.equal(rt.ctx.catalogue.fixture, false, 'preview links show the real approved list (owner, 24 Dec 2026)');
  assert.equal(collectRuntime({ ...PREVIEW, COLLECT_PREVIEW_CATALOGUE: 'sample' }).ctx.catalogue.fixture, true, 'the sample list is still one setting away');
  assert.equal(rt.ctx.config.firstDay, null, 'a preview link can be tried before launch day');
  assert.equal(rt.email, null);
  assert.equal(rt.whatsapp, null);
  assert.equal(rt.shopWhatsApp, '+447483423869', 'alerts go to the shop phone by default');
  assert.equal(collectRuntime(PREVIEW).ctx.store, rt.ctx.store, 'one shared demo store per server');
});

test('the demo on the live site needs a secret, has no demo PIN and sits behind the gate', () => {
  assert.equal(collectRuntime({ ...PROD, COLLECT_MODE: 'preview' }), null, 'no Redis and no secret: unavailable');
  const rt = collectRuntime({ ...PROD, COLLECT_MODE: 'preview', KV_REST_API_URL: 'https://example.upstash.io', KV_REST_API_TOKEN: 'tok' });
  assert.equal(rt.storage, 'redis');
  assert.equal(rt.staffPin, '', 'staff sign-in stays off until COLLECT_STAFF_PIN is set');
  assert.equal(rt.demoPin, false);
  assert.deepEqual(rt.gate, { required: true, password: null, opensAt: null });
  assert.ok(rt.ctx.secret && rt.ctx.secret !== 'demo-collect-secret', 'secret derived from the Redis token');
  const withPin = collectRuntime({ ...PROD, COLLECT_MODE: 'preview', WHEEL_SECRET: 'w', COLLECT_STAFF_PIN: ' 8642 ', COLLECT_GATE_PASSWORD: 'benfleet' });
  assert.equal(withPin.storage, 'memory');
  assert.equal(withPin.staffPin, '8642');
  assert.equal(withPin.ctx.secret, 'w');
  assert.deepEqual(withPin.gate, { required: true, password: 'benfleet', opensAt: null });
  assert.equal(setupStatus(withPin).gate, 'password');
});

test('live mode opens on the approved list only with Redis, a secret and the staff PIN', () => {
  assert.equal(collectRuntime({ ...PROD, COLLECT_MODE: 'live', WHEEL_SECRET: 'w' }), null, 'live never runs without Redis');
  const redis = { KV_REST_API_URL: 'https://example.upstash.io', KV_REST_API_TOKEN: 'tok' };
  const noPin = collectRuntime({ ...PROD, COLLECT_MODE: 'live', ...redis });
  assert.equal(noPin.live.ok, false);
  assert.deepEqual(noPin.live.reasons, ['COLLECT_STAFF_PIN is not set']);
  const rt = collectRuntime({ ...PROD, COLLECT_MODE: 'live', ...redis, COLLECT_STAFF_PIN: '8642' });
  assert.equal(rt.ctx.ns, 'live');
  assert.equal(rt.ctx.catalogue.fixture, false);
  assert.equal(rt.ctx.config.firstDay, '2026-12-27', 'collection starts on 27 December');
  assert.equal(rt.live.ok, true, rt.live.reasons.join('; '));
  assert.equal(rt.ctx.payments.feePence, 30, '30p collection fee by default');
  assert.equal(collectRuntime({ ...PROD, COLLECT_MODE: 'live', ...redis, COLLECT_STAFF_PIN: '8642', COLLECT_FEE_PENCE: '25' }).ctx.payments.feePence, 25);
});

test('the live shop lets in signed-in staff only until the public opening, then everyone', () => {
  const base = { ...PROD, COLLECT_MODE: 'live', KV_REST_API_URL: 'https://example.upstash.io', KV_REST_API_TOKEN: 'tok', COLLECT_STAFF_PIN: '8642' };
  const before = collectRuntime({ ...base, COLLECT_PUBLIC_FROM: '2099-01-01T09:00:00Z' });
  assert.deepEqual(before.gate, { required: true, password: null, opensAt: '2099-01-01T09:00:00.000Z' });
  assert.equal(setupStatus(before).gate, 'staff-only');
  assert.equal(setupStatus(before).opensAt, '2099-01-01T09:00:00.000Z');
  const after = collectRuntime({ ...base, COLLECT_PUBLIC_FROM: '2020-01-01T09:00:00Z' });
  assert.deepEqual(after.gate, { required: false, password: null, opensAt: null });
  assert.equal(collectRuntime({ ...base, COLLECT_PUBLIC_FROM: 'now' }).gate.required, false);
  assert.equal(collectRuntime({ ...base, COLLECT_PUBLIC_FROM: 'not a date' }).gate.opensAt, publicFrom({ COLLECT_MODE: 'live' }).getTime() > Date.now() ? '2026-12-27T09:00:00.000Z' : null, 'a bad value falls back to the planned opening');
  // The planned opening: 9am UK time (GMT) on Sunday 27 December 2026.
  assert.equal(publicFrom({ COLLECT_MODE: 'live' }).toISOString(), '2026-12-27T09:00:00.000Z');
  assert.equal(publicFrom({ COLLECT_MODE: 'preview' }), null, 'a demo has no opening time');
  assert.equal(collectButton(PROD), null, 'no website button while click & collect is off');
  assert.deepEqual(collectButton({ COLLECT_MODE: 'live' }, new Date('2026-12-27T08:59:00Z')), { opensAt: '2026-12-27T09:00:00.000Z', openNow: false });
  assert.equal(collectButton({ COLLECT_MODE: 'live' }, new Date('2026-12-27T09:00:00Z')).openNow, true);
});

test('the collection fee is 30p unless COLLECT_FEE_PENCE sets a sensible number', () => {
  assert.equal(collectionFee({}), 30);
  assert.equal(collectionFee({ COLLECT_FEE_PENCE: ' 45 ' }), 45);
  assert.equal(collectionFee({ COLLECT_FEE_PENCE: '0' }), 0, 'no fee is allowed');
  for (const bad of ['abc', '-5', '1000', '0.3', '']) assert.equal(collectionFee({ COLLECT_FEE_PENCE: bad }), 30, bad);
  assert.equal(collectRuntime({ COLLECT_MODE: 'preview', COLLECT_FEE_PENCE: '45' }).ctx.payments.feePence, 45, 'orders use the same fee as the website');
  assert.equal(feeLabel(30), '30p');
  assert.equal(feeLabel(120), '£1.20');
});

test('baskets with vapes can be paid by card unless COLLECT_VAPES_BY_CARD is 0', () => {
  assert.equal(collectRuntime({ COLLECT_MODE: 'preview' }).ctx.payments.vapesByCard, true);
  assert.equal(collectRuntime({ COLLECT_MODE: 'preview', COLLECT_VAPES_BY_CARD: ' 0 ' }).ctx.payments.vapesByCard, false);
  assert.equal(collectRuntime({ COLLECT_MODE: 'preview', COLLECT_VAPES_BY_CARD: '1' }).ctx.payments.vapesByCard, true);
});

test('providers, alert numbers and links come from the environment', () => {
  const rt = collectRuntime({
    ...PREVIEW, RESEND_API_KEY: 're_x', WHATSAPP_TOKEN: 'EAA', WHATSAPP_PHONE_NUMBER_ID: '123',
    COLLECT_SHOP_EMAIL: ' Shop@Example.com ', COLLECT_PUBLIC_ORIGIN: 'https://demo.example/',
  });
  assert.equal(rt.email.provider, 'resend');
  assert.equal(rt.whatsapp.provider, 'meta');
  assert.equal(rt.shopEmail, 'shop@example.com');
  const status = setupStatus(rt);
  assert.equal(status.shopEmail, 's***@example.com');
  assert.equal(status.shopWhatsApp, '+44 *** ***869');
  assert.equal(JSON.stringify(status).includes('re_x'), false, 'no keys in the status');
  assert.equal(JSON.stringify(status).includes('EAA'), false);
  const deps = notifyDeps(rt, 'https://ignored.example');
  assert.equal(deps.render.origin, 'https://demo.example');
  assert.equal(deps.render.assetOrigin, 'https://cocolocal.co.uk');
  assert.equal(collectRuntime({ ...PREVIEW, COLLECT_SHOP_WHATSAPP: 'off' }).shopWhatsApp, null);
  assert.equal(notifyDeps(collectRuntime(PREVIEW), 'https://branch.example').render.origin, 'https://branch.example');
});

const unreachable = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo EBUSY x.upstash.io'), { code: 'EBUSY' }) });

test('network errors are told apart from answers the server gave', () => {
  assert.equal(isNetworkError(unreachable()), true);
  assert.equal(isNetworkError(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })), true);
  assert.equal(isNetworkError(new Error('ERR wrong number of arguments')), false);
  assert.equal(isNetworkError(null), false);
});

test('the demo keeps working in memory when Redis cannot be reached', async () => {
  let primaryCalls = 0;
  const broken = new Proxy({}, { get: () => async () => { primaryCalls++; throw unreachable(); } });
  const logs = [];
  const store = new FallbackStore(broken, new MemoryStore(), msg => logs.push(msg));
  assert.equal(store.degradedSince, null);
  assert.equal(await store.set('k', 'v'), true, 'falls back to memory');
  assert.ok(store.degradedSince);
  assert.equal(store.degradedCode, 'EBUSY');
  assert.equal(await store.get('k'), 'v');
  assert.equal(await store.incr('n', 60), 1);
  assert.equal(primaryCalls, 1, 'stops asking Redis once it is unreachable');
  assert.equal(logs.length, 1);

  const answering = new Proxy({}, { get: () => async () => { throw new Error('WRONGTYPE'); } });
  const strict = new FallbackStore(answering, new MemoryStore(), () => {});
  await assert.rejects(strict.get('k'), /WRONGTYPE/, 'real Redis errors still surface');
  assert.equal(strict.degradedSince, null);
});

test('preview with Redis uses the fallback store and reports when Redis is unreachable', async () => {
  const env = { ...PREVIEW, KV_REST_API_URL: 'https://fallback-test.upstash.io', KV_REST_API_TOKEN: 'tok' };
  const rt = collectRuntime(env);
  assert.equal(rt.storage, 'redis');
  assert.ok(rt.ctx.store instanceof FallbackStore);
  assert.equal(collectRuntime(env).ctx.store, rt.ctx.store, 'one store per server, so the switch sticks');
  assert.equal(setupStatus(rt).storageIssue, null);
  rt.ctx.store.degradedSince = new Date().toISOString();
  rt.ctx.store.degradedCode = 'ENOTFOUND';
  assert.equal(setupStatus(rt).storage, 'memory');
  assert.equal(setupStatus(rt).storageIssue, 'unreachable');
  assert.equal(setupStatus(rt).storageError, 'ENOTFOUND');
  const live = collectRuntime({ ...PROD, COLLECT_MODE: 'live', KV_REST_API_URL: 'https://fallback-test.upstash.io', KV_REST_API_TOKEN: 'tok', COLLECT_STAFF_PIN: '8642' });
  assert.equal(live.ctx.store instanceof FallbackStore, false, 'live orders are never kept in memory');
});
