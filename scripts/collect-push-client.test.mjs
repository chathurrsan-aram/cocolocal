// The staff phone's alert sign-up (src/app/admin/push-client.ts), with the browser parts faked.
import test from 'node:test';
import assert from 'node:assert/strict';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const OLD_KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
const bytes = key => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)), c => c.charCodeAt(0));

let device = null; // this browser's push subscription
let calls = [];
let made = 0;
function subscription(endpoint, key) {
  return {
    endpoint,
    options: { applicationServerKey: bytes(key).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => { calls.push('unsubscribe'); device = null; return true; },
  };
}
const registration = {
  pushManager: {
    getSubscription: async () => device,
    subscribe: async () => { calls.push('subscribe'); device = subscription(`https://push.example/${++made}`, KEY); return device; },
  },
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile', platform: 'Linux armv8l', maxTouchPoints: 5, serviceWorker: { register: async () => registration, getRegistration: async () => registration } },
});
globalThis.window = { PushManager: function PushManager() {}, matchMedia: () => ({ matches: false }) };
globalThis.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
globalThis.fetch = async (url, init) => { calls.push(`${init?.method ?? 'GET'} ${url}`); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };

const { refreshPush, enablePush, disablePush } = await import('../src/app/admin/push-client.ts');
const reset = () => { device = null; calls = []; };

test('a visit never signs a device up by itself', async () => {
  reset();
  assert.equal(await refreshPush(KEY), null);
  assert.deepEqual(calls, [], 'nothing subscribed, nothing sent to the shop');
});

test('after "Stop alerts", the next visit leaves alerts off, even with permission still granted', async () => {
  reset();
  const on = await enablePush(KEY);
  assert.equal(on.state, 'on');
  await disablePush();
  assert.equal(device, null);
  calls = [];
  assert.equal(await refreshPush(KEY), null);
  assert.deepEqual(calls, []);
});

test('a visit tells the shop again about a device that has alerts on', async () => {
  reset();
  device = subscription('https://push.example/kept', KEY);
  assert.equal(await refreshPush(KEY), 'https://push.example/kept');
  assert.deepEqual(calls, ['POST /api/collect/admin/push']);
});

test('a visit renews alerts that were made with an old site key', async () => {
  reset();
  device = subscription('https://push.example/old', OLD_KEY);
  const endpoint = await refreshPush(KEY);
  assert.notEqual(endpoint, 'https://push.example/old');
  assert.deepEqual(calls, ['unsubscribe', 'subscribe', 'POST /api/collect/admin/push']);
});

test('the "Turn on alerts" tap signs the device up', async () => {
  reset();
  const on = await enablePush(KEY);
  assert.equal(on.state, 'on');
  assert.equal(on.endpoint, device.endpoint);
  assert.deepEqual(calls, ['subscribe', 'POST /api/collect/admin/push']);
});
