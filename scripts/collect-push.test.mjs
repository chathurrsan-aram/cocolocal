import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createPublicKey, verify } from 'node:crypto';
import {
  encryptPayload, decryptPayload, vapidKeys, siteVapidKeys, vapidAuthorization, cleanSubscription, allowedPushEndpoint, sendPush,
} from '../src/lib/collect/push.ts';
import { MemoryStore } from '../src/lib/wheel/memory-store.ts';
import { listPushSubscriptions, savePushSubscription, removePushSubscriptions } from '../src/lib/collect/service.ts';

const b = s => Buffer.from(s, 'base64url');

// The worked example in RFC 8291, section 5.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const rfcSub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: RFC.uaPublic, auth: RFC.auth } };

test('push messages are encrypted exactly as in RFC 8291\'s worked example', () => {
  const out = encryptPayload(Buffer.from(RFC.plaintext), rfcSub, { salt: b(RFC.salt), senderPrivate: b(RFC.asPrivate) });
  assert.equal(out.toString('base64url'), RFC.message);
  assert.equal(decryptPayload(b(RFC.message), b(RFC.uaPrivate), b(RFC.auth)).toString(), RFC.plaintext);
});

test('a fresh message every time, and only the right phone can read it', () => {
  const phone = createECDH('prime256v1');
  phone.generateKeys();
  const auth = Buffer.alloc(16, 7);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: phone.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const text = JSON.stringify({ title: 'New order AB23', body: 'Sam · Today 12pm–12:30pm · £5.05' });
  const one = encryptPayload(Buffer.from(text), sub), two = encryptPayload(Buffer.from(text), sub);
  assert.notEqual(one.toString('hex'), two.toString('hex'));
  assert.equal(decryptPayload(one, phone.getPrivateKey(), auth).toString(), text);
  assert.throws(() => decryptPayload(one, phone.getPrivateKey(), Buffer.alloc(16, 8)));
  assert.throws(() => encryptPayload(Buffer.alloc(5000), sub), /too long/);
});

test('the VAPID key comes from the site secret and signs a token push services accept', () => {
  const keys = vapidKeys('secret-one');
  assert.equal(keys.publicKey, vapidKeys('secret-one').publicKey, 'same secret, same key');
  assert.notEqual(keys.publicKey, vapidKeys('secret-two').publicKey);
  assert.equal(siteVapidKeys('secret-one').publicKey, keys.publicKey);
  assert.equal(b(keys.publicKey).length, 65);
  const now = new Date('2026-12-27T09:00:00Z');
  const header = vapidAuthorization('https://web.push.apple.com/QGz8', keys, 'https://cocolocal.co.uk', now);
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(b(h)), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(JSON.parse(b(p)), { aud: 'https://web.push.apple.com', exp: Date.parse('2026-12-27T21:00:00Z') / 1000, sub: 'https://cocolocal.co.uk' });
  const pub = b(keys.publicKey);
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.equal(verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, b(s)), true);
});

test('only real push services and well-formed keys are stored', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com/QGz8', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) assert.equal(allowedPushEndpoint(ok), true, ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evil.test/push.apple.com', 'https://fcm.googleapis.com:8443/x', 'https://u@fcm.googleapis.com/x', 'not a url']) assert.equal(allowedPushEndpoint(bad), false, bad);
  const clean = cleanSubscription({ ...rfcSub, expirationTime: null }, 'Android phone <b>');
  assert.deepEqual(clean, { ...rfcSub, label: 'Android phone b' });
  assert.equal(cleanSubscription({ ...rfcSub, keys: { ...rfcSub.keys, auth: 'short' } }), null);
  assert.equal(cleanSubscription({ ...rfcSub, keys: { ...rfcSub.keys, p256dh: Buffer.alloc(65, 5).toString('base64url') } }), null, 'not an uncompressed P-256 point');
  assert.equal(cleanSubscription({ ...rfcSub, endpoint: 'https://example.com/push' }), null);
  assert.equal(cleanSubscription(null), null);
});

test('sending: 201 is delivered, 404 and 410 mean the phone turned alerts off', async () => {
  const keys = vapidKeys('s');
  const seen = [];
  const reply = status => async (url, init) => { seen.push({ url, init }); return new Response('', { status }); };
  const message = { kind: 'shop-new', title: 'New order AB23', body: 'Sam', tag: 'collect-AB23', url: '/admin?order=AB23', code: 'AB23' };
  const opts = f => ({ keys, subject: 'https://cocolocal.co.uk', now: new Date(), fetchImpl: f });
  assert.deepEqual(await sendPush(rfcSub, message, opts(reply(201))), { ok: true, status: 201, gone: false });
  const { init } = seen[0];
  assert.equal(init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(init.headers.TTL, '3600');
  assert.equal(init.headers.Urgency, 'high');
  assert.match(init.headers.Authorization, /^vapid t=/);
  const plain = decryptPayload(Buffer.from(init.body), b(RFC.uaPrivate), b(RFC.auth));
  assert.deepEqual(JSON.parse(plain), message);
  assert.equal((await sendPush(rfcSub, message, opts(reply(410)))).gone, true);
  assert.equal((await sendPush(rfcSub, message, opts(reply(404)))).gone, true);
  const busy = await sendPush(rfcSub, message, opts(reply(429)));
  assert.equal(busy.ok, false);
  assert.equal(busy.gone, false);
  assert.equal((await sendPush({ ...rfcSub, endpoint: 'https://evil.test/x' }, message, opts(reply(201)))).ok, false);
});

test('staff devices are kept per site, at most ten, without duplicates', async () => {
  const ctx = { store: new MemoryStore(() => new Date()), now: () => new Date('2026-12-27T09:00:00Z'), ns: 'live' };
  const sub = n => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: rfcSub.keys, label: `Phone ${n}` });
  await savePushSubscription(ctx, sub(1));
  await savePushSubscription(ctx, sub(1));
  assert.equal((await listPushSubscriptions(ctx)).length, 1);
  for (let n = 2; n <= 12; n++) await savePushSubscription(ctx, sub(n));
  const list = await listPushSubscriptions(ctx);
  assert.equal(list.length, 10);
  assert.equal(list[0].label, 'Phone 3', 'the oldest drop off');
  assert.equal(list[0].addedAt, '2026-12-27T09:00:00.000Z');
  await removePushSubscriptions(ctx, [sub(3).endpoint, sub(12).endpoint]);
  assert.deepEqual((await listPushSubscriptions(ctx)).map(s => s.label), ['Phone 4', 'Phone 5', 'Phone 6', 'Phone 7', 'Phone 8', 'Phone 9', 'Phone 10', 'Phone 11']);
  assert.equal((await listPushSubscriptions({ ...ctx, ns: 'preview' })).length, 0, 'test devices are separate');
});
