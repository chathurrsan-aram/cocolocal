// Sign-in for Chat's price checker. One password (PRICE_CHECKER_PASSWORD) and a signed cookie
// (HMAC with PRICE_CHECKER_SECRET, or the sheet link's secret token PRICE_SHEET_TOKEN when that is unset).
// With no password or no secret the checker stays shut on the live site: no page, no data.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PC_COOKIE = 'coco_price_checker';
export const PC_DAYS = 14;
/** Bump to sign out every browser at once. */
const VERSION = 1;

export interface PcAuthConfig { password: string; secret: string; sample: boolean }

/** Password for the sample-data preview on Vercel preview links and local runs. Never used on the live site. */
export const SAMPLE_PASSWORD = 'sample-prices';

export function isProduction(env: Record<string, string | undefined> = process.env) {
  return env.VERCEL_ENV === 'production';
}

export function authConfig(env: Record<string, string | undefined> = process.env): PcAuthConfig | null {
  const password = (env.PRICE_CHECKER_PASSWORD ?? '').trim();
  const secret = (env.PRICE_CHECKER_SECRET ?? '').trim() || (env.PRICE_SHEET_TOKEN ?? '').trim();
  if (password.length >= 4 && secret.length >= 24) return { password, secret, sample: false };
  if (isProduction(env)) return null;
  return { password: SAMPLE_PASSWORD, secret: 'sample-preview-secret-not-for-the-live-site', sample: true };
}

const mac = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('base64url');

function same(a: string, b: string) {
  const x = Buffer.from(mac('pc-compare', a));
  const y = Buffer.from(mac('pc-compare', b));
  return timingSafeEqual(x, y);
}

/** Exact match, ignoring spaces at either end. */
export function checkPassword(input: unknown, cfg: PcAuthConfig) {
  return same(String(input ?? '').trim().slice(0, 300), cfg.password);
}

/** Changing the password signs everyone out too: the cookie is tied to it. */
const purpose = (cfg: PcAuthConfig) => `pc-v${VERSION}:${mac(cfg.secret, `pw:${cfg.password}`)}`;

export function signCookie(cfg: PcAuthConfig, now: Date, days = PC_DAYS) {
  const expires = String(now.getTime() + days * 864e5);
  return `${expires}.${mac(cfg.secret, `${purpose(cfg)}:${expires}`)}`;
}

export function verifyCookie(token: string | undefined, cfg: PcAuthConfig | null, now: Date) {
  if (!cfg) return false;
  const [expires, sig] = String(token ?? '').split('.');
  if (!expires || !sig || !(Number(expires) > now.getTime())) return false;
  const want = Buffer.from(mac(cfg.secret, `${purpose(cfg)}:${expires}`));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Simple per-instance brake on password guessing: 8 tries per 10 minutes per address. */
const tries = new Map<string, number[]>();
export function allowAttempt(ip: string, now = Date.now()) {
  const recent = (tries.get(ip) ?? []).filter(t => now - t < 10 * 60e3);
  if (recent.length >= 8) { tries.set(ip, recent); return false; }
  recent.push(now);
  tries.set(ip, recent);
  if (tries.size > 5000) tries.clear();
  return true;
}

/** True when a POST comes from a page on this site. Browsers send Sec-Fetch-Site, which a page can't fake; the
 *  page's no-referrer policy makes them send "Origin: null", so Origin is only a fallback for older browsers.
 *  (The sign-in cookie is SameSite=Lax as well, so other sites' posts never carry it.) */
export function isSameOrigin(header: (name: string) => string | null) {
  const site = header('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = header('origin');
  if (!origin || origin === 'null') return true;
  try { return new URL(origin).host === header('host'); } catch { return false; }
}
