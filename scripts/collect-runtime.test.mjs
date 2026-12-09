import test from 'node:test';
import assert from 'node:assert/strict';
import { collectMode, isProduction } from '../src/lib/collect/mode.ts';
import { collectRuntime, setupStatus, notifyDeps, DEMO_STAFF_PIN } from '../src/lib/collect/runtime.ts';
import { FallbackStore, isNetworkError, createLookup } from '../src/lib/collect/network.ts';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';
import dns from 'node:dns';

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
  assert.equal(rt.ctx.catalogue.fixture, true);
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
  assert.deepEqual(rt.gate, { required: true, password: null });
  assert.ok(rt.ctx.secret && rt.ctx.secret !== 'demo-collect-secret', 'secret derived from the Redis token');
  const withPin = collectRuntime({ ...PROD, COLLECT_MODE: 'preview', WHEEL_SECRET: 'w', COLLECT_STAFF_PIN: ' 8642 ', COLLECT_GATE_PASSWORD: 'benfleet' });
  assert.equal(withPin.storage, 'memory');
  assert.equal(withPin.staffPin, '8642');
  assert.equal(withPin.ctx.secret, 'w');
  assert.deepEqual(withPin.gate, { required: true, password: 'benfleet' });
  assert.equal(setupStatus(withPin).gate, 'password');
});

test('live mode stays closed while the catalogue is sample data', () => {
  assert.equal(collectRuntime({ ...PROD, COLLECT_MODE: 'live', WHEEL_SECRET: 'w' }), null, 'live never runs without Redis');
  const rt = collectRuntime({ ...PROD, COLLECT_MODE: 'live', KV_REST_API_URL: 'https://example.upstash.io', KV_REST_API_TOKEN: 'tok', COLLECT_STAFF_PIN: '8642' });
  assert.equal(rt.ctx.ns, 'live');
  assert.equal(rt.live.ok, false);
  assert(rt.live.reasons.includes('catalogue is sample data'));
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
  assert.equal(setupStatus(rt).storage, 'memory');
  assert.equal(setupStatus(rt).storageIssue, 'unreachable');
  const live = collectRuntime({ ...PROD, COLLECT_MODE: 'live', KV_REST_API_URL: 'https://fallback-test.upstash.io', KV_REST_API_TOKEN: 'tok', COLLECT_STAFF_PIN: '8642' });
  assert.equal(live.ctx.store instanceof FallbackStore, false, 'live orders are never kept in memory');
});

test('broken system name lookups fall back to other resolvers, with a cache', async () => {
  const systemCalls = [];
  let systemError = 'EBUSY';
  const system = (host, opts, cb) => {
    systemCalls.push(host);
    if (host === 'ok.example') return opts.all ? cb(null, [{ address: '192.0.2.10', family: 4 }]) : cb(null, '192.0.2.10', 4);
    if (host === 'missing.example') return cb(Object.assign(new Error('nope'), { code: 'ENOTFOUND' }));
    return cb(Object.assign(new Error('busy'), { code: systemError }));
  };
  const resolverCalls = [];
  let directWorks = false;
  const direct = async host => { resolverCalls.push(`direct:${host}`); if (!directWorks) throw new Error('direct down'); return [{ address: '192.0.2.20', family: 4 }]; };
  const overHttps = async host => { resolverCalls.push(`https:${host}`); if (host === 'nowhere.example') throw new Error('no answer'); return [{ address: '192.0.2.30', family: 4 }]; };
  let clock = 1_000;
  const lookup = createLookup(system, [direct, overHttps], () => clock);
  const ask = (host, opts = {}) => new Promise((resolve, reject) => lookup(host, opts, (err, ...rest) => (err ? reject(err) : resolve(rest))));

  assert.deepEqual(await ask('ok.example', { all: true }), [[{ address: '192.0.2.10', family: 4 }]], 'a working system lookup is untouched');
  assert.deepEqual(resolverCalls, []);
  await assert.rejects(ask('missing.example'), { code: 'ENOTFOUND' }, '"no such host" is not a broken resolver');
  assert.deepEqual(resolverCalls, []);

  assert.deepEqual(await ask('redis.example', { all: true, hints: 32 }), [[{ address: '192.0.2.30', family: 4 }]]);
  assert.deepEqual(resolverCalls, ['direct:redis.example', 'https:redis.example'], 'tries the direct resolver, then DNS over HTTPS');
  assert.deepEqual(await ask('redis.example'), ['192.0.2.30', 4], 'single-address shape');
  assert.equal(resolverCalls.length, 2, 'served from the cache');

  systemCalls.length = 0;
  directWorks = true;
  assert.deepEqual(await ask('mail.example'), ['192.0.2.20', 4]);
  assert.deepEqual(systemCalls, [], 'once broken, goes straight to the fallbacks');

  clock += 6 * 60_000;
  resolverCalls.length = 0;
  await ask('redis.example');
  assert.deepEqual(resolverCalls, ['direct:redis.example'], 'the cache expires after five minutes');

  directWorks = false;
  systemError = 'EAI_AGAIN';
  await assert.rejects(ask('nowhere.example'), { code: 'EAI_AGAIN' }, 'tries the system lookup again when every fallback fails');
  assert.deepEqual(systemCalls, ['nowhere.example']);

  systemCalls.length = 0;
  await ask('203.0.113.5').catch(() => null);
  await ask('v6.example', { family: 6 }).catch(() => null);
  assert.deepEqual(systemCalls, ['203.0.113.5', 'v6.example'], 'IP addresses and IPv6-only lookups go to the system as before');
});
