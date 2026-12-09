// Signed cookies for click & collect: the staff session (/admin) and the preview gate.
// Same scheme as the Coco Wheel: an expiry plus an HMAC over it with a server secret.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const STAFF_COOKIE = 'coco_collect_staff';
export const GATE_COOKIE = 'coco_collect_gate';
export const STAFF_SESSION_HOURS = 12;
export const GATE_DAYS = 7;
/** Bump to sign everyone out of the preview gate at once. */
const GATE_VERSION = 1;

export function hmac(secret: string, value: string) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(hmac('cmp', a)), y = Buffer.from(hmac('cmp', b));
  return timingSafeEqual(x, y);
}

export function signSession(secret: string, now: Date, purpose = 'staff', hours = STAFF_SESSION_HOURS) {
  const expires = String(now.getTime() + hours * 3600e3);
  return `${expires}.${hmac(secret, `collect-${purpose}:${expires}`)}`;
}

export function verifySession(token: string | undefined, secret: string, now: Date, purpose = 'staff') {
  const [expires, sig] = String(token ?? '').split('.');
  if (!expires || !sig || !(Number(expires) > now.getTime())) return false;
  const expected = Buffer.from(hmac(secret, `collect-${purpose}:${expires}`));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const normalise = (password: string) => String(password ?? '').trim().toLowerCase().slice(0, 200);

/** Case-insensitive, ignores surrounding spaces. */
export function checkGatePassword(input: string, password: string) {
  return Boolean(password) && safeEqual(normalise(input), normalise(password));
}

/** The preview gate cookie: issued for the demo password or a staff sign-in, valid GATE_DAYS. */
export const signGate = (secret: string, now: Date) => signSession(secret, now, `gate-v${GATE_VERSION}`, GATE_DAYS * 24);
export const verifyGate = (token: string | undefined, secret: string, now: Date) => verifySession(token, secret, now, `gate-v${GATE_VERSION}`);
