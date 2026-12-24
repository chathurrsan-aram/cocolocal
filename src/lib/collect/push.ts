// Web Push for the staff phone: the new-order alert that still arrives when the phone is locked
// or the orders screen is closed. Standard Web Push (RFC 8030) with VAPID sign-in (RFC 8292) and
// aes128gcm encryption (RFC 8291), on node:crypto and fetch, so there is no npm dependency.
//
// The VAPID key pair is worked out from the site's own secret, so nothing extra has to be set in
// Vercel. If that secret ever changes, phones are asked to turn alerts on again (the staff screen
// notices the new key and re-subscribes by itself when it is next opened).
//
// What the phone does with an alert is up to the phone: Android plays the notification sound even
// when locked; an iPhone only gets alerts from the Home Screen app (iOS 16.4 or later) and follows
// its silent switch and Focus settings.
import { createCipheriv, createDecipheriv, createECDH, createHmac, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

export type PushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** A name the staff screen shows, such as "Android phone". */
  label?: string;
  addedAt?: string;
};

export type PushResult = { ok: boolean; status: number; gone: boolean; error?: string };

const b64url = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString('base64url');
const fromB64url = (s: string) => Buffer.from(s, 'base64url');

// Push services the staff phones really use. Anything else is refused, so a stored address can
// never make the server call somewhere unexpected.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function allowedPushEndpoint(endpoint: string) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && endpoint.length <= 1000 && PUSH_HOSTS.some(re => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** Checks a subscription from the browser (PushSubscription.toJSON()) before it is stored. */
export function cleanSubscription(raw: unknown, label?: unknown): PushSubscription | null {
  const s = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!s || typeof s.endpoint !== 'string' || !allowedPushEndpoint(s.endpoint)) return null;
  const p256dh = typeof s.keys?.p256dh === 'string' ? s.keys.p256dh : '';
  const auth = typeof s.keys?.auth === 'string' ? s.keys.auth : '';
  if (!/^[A-Za-z0-9_-]{80,100}={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]{20,24}={0,2}$/.test(auth)) return null;
  const key = fromB64url(p256dh), secret = fromB64url(auth);
  if (key.length !== 65 || key[0] !== 4 || secret.length !== 16) return null;
  const name = typeof label === 'string' ? label.replace(/[^\p{L}\p{N} ,.'()-]/gu, '').trim().slice(0, 40) : '';
  return { endpoint: s.endpoint, keys: { p256dh: b64url(key), auth: b64url(secret) }, ...(name ? { label: name } : {}) };
}

// ---------------------------------------------------------------- VAPID

export type VapidKeys = { publicKey: string; privateKey: ReturnType<typeof createPrivateKey> };

/** The site's VAPID key pair, the same every time for the same secret. */
export function vapidKeys(secret: string): VapidKeys {
  for (let round = 0; round < 8; round++) {
    const d = createHmac('sha256', secret).update(`coco-collect-vapid-v1:${round}`).digest();
    const ecdh = createECDH('prime256v1');
    try {
      ecdh.setPrivateKey(d);
    } catch {
      continue; // not a valid P-256 key (about one chance in four billion): try the next one
    }
    const pub = ecdh.getPublicKey();
    const privateKey = createPrivateKey({
      key: { kty: 'EC', crv: 'P-256', d: b64url(d), x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)) },
      format: 'jwk',
    });
    return { publicKey: b64url(pub), privateKey };
  }
  throw new Error('Could not make a VAPID key');
}

const keyCache = new Map<string, VapidKeys>();

/** vapidKeys, worked out once per server. */
export function siteVapidKeys(secret: string) {
  let keys = keyCache.get(secret);
  if (!keys) {
    keys = vapidKeys(secret);
    keyCache.set(secret, keys);
  }
  return keys;
}

/** The Authorization header for one push service (RFC 8292). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now: Date) {
  const enc = (o: object) => b64url(Buffer.from(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: subject };
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc(claims)}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

// ---------------------------------------------------------------- encryption (RFC 8291)

const RECORD_SIZE = 4096;

/**
 * Encrypts one message for one browser. salt and senderPrivate are only passed by tests (to
 * match the RFC's worked example); normally both are fresh random values for every message.
 */
export function encryptPayload(plaintext: Buffer, sub: PushSubscription, opts: { salt?: Buffer; senderPrivate?: Buffer } = {}) {
  const uaPublic = fromB64url(sub.keys.p256dh);
  const authSecret = fromB64url(sub.keys.auth);
  const sender = createECDH('prime256v1');
  if (opts.senderPrivate) sender.setPrivateKey(opts.senderPrivate); else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const shared = sender.computeSecret(uaPublic);
  const salt = opts.salt ?? randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  if (plaintext.length + 1 + 16 > RECORD_SIZE - 86) throw new Error('Push message too long');
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/** The browser's side of RFC 8291, for tests: turns an encrypted message back into text. */
export function decryptPayload(message: Buffer, uaPrivate: Buffer, authSecret: Buffer) {
  const salt = message.subarray(0, 16);
  const idLen = message[20];
  const asPublic = message.subarray(21, 21 + idLen);
  const ua = createECDH('prime256v1');
  ua.setPrivateKey(uaPrivate);
  const shared = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const data = message.subarray(21 + idLen);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(data.subarray(data.length - 16));
  const padded = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (padded[end] !== 2) throw new Error('Bad padding');
  return padded.subarray(0, end);
}

// ---------------------------------------------------------------- sending

export type PushMessage = { title: string; body: string; tag: string; url: string; code?: string; kind: string };

/** Sends one alert to one phone. gone: the phone has turned alerts off, so forget it. */
export async function sendPush(sub: PushSubscription, message: PushMessage, opts: {
  keys: VapidKeys; subject: string; now: Date; ttlSec?: number; fetchImpl?: typeof fetch;
}): Promise<PushResult> {
  if (!allowedPushEndpoint(sub.endpoint)) return { ok: false, status: 0, gone: true, error: 'Not a known push service' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidAuthorization(sub.endpoint, opts.keys, opts.subject, opts.now),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttlSec ?? 3600),
        Urgency: 'high',
      },
      body: new Uint8Array(encryptPayload(Buffer.from(JSON.stringify(message)), sub)),
      signal: AbortSignal.timeout(9000),
    });
    if (res.status === 201 || res.status === 200 || res.status === 202) return { ok: true, status: res.status, gone: false };
    const text = (await res.text().catch(() => '')).slice(0, 160);
    return { ok: false, status: res.status, gone: res.status === 404 || res.status === 410, error: `HTTP ${res.status}${text ? `: ${text}` : ''}` };
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: e instanceof Error ? (e.name === 'TimeoutError' ? 'timed out' : e.message).slice(0, 160) : 'failed' };
  }
}
