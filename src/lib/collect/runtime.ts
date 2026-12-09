// Server-only wiring for click & collect: picks the store, secret, staff PIN, gate and
// message providers from environment variables (Vercel → Project → Settings → Environment Variables).
//
//   COLLECT_MODE            off | preview | live (see mode.ts). Unset: off on the live site
//   KV_REST_API_URL + KV_REST_API_TOKEN
//                           Upstash Redis, added by the Vercel Marketplace integration
//                           (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN also work)
//   COLLECT_STAFF_PIN       PIN for /admin. Preview deployments fall back to the demo PIN 2468
//   COLLECT_GATE_PASSWORD   password in front of /collect (needed to run the demo on the live site)
//   COLLECT_SECRET          signs staff and gate cookies (falls back to WHEEL_SECRET, then a key
//                           derived from the Redis token, so it rarely needs setting)
//   RESEND_API_KEY, TWILIO_* or WHATSAPP_*   email and WhatsApp (see notify/send.ts)
//   COLLECT_SHOP_WHATSAPP   number for new-order alerts (default: the shop phone; "off" disables)
//   COLLECT_SHOP_EMAIL      optional email copy of every new order
//
// Without Redis, preview mode keeps orders in this server's memory: fine for a quick look,
// but they vanish when Vercel restarts the function. Live mode never runs without Redis.
import { randomInt } from 'node:crypto';
import { MemoryStore } from '../wheel/memory-store.ts';
import { RedisStore } from '../wheel/redis-store.ts';
import { FallbackStore, preferIpv4Lookups } from './network.ts';
import type { WheelStore } from '../wheel/store.ts';
import { normaliseEmail, normaliseUkMobile } from '../wheel/contact.ts';
import { pickup, openingHours, alcoholHours } from '../../data/collect/config.ts';
import { fixtureCatalogue } from '../../data/collect/fixture.ts';
import { approvedCatalogue } from '../../data/collect/approved.ts';
import { shop } from '../shop.ts';
import { hmac } from './auth.ts';
import { liveGate } from './catalogue.ts';
import { collectMode, isProduction, type CollectMode } from './mode.ts';
import { emailConfigFromEnv, whatsappConfigFromEnv, type EmailConfig, type WhatsAppConfig } from './notify/send.ts';
import type { NotifyDeps } from './notify/index.ts';
import type { CollectContext } from './service.ts';

export const DEMO_STAFF_PIN = '2468';
type Env = Record<string, string | undefined>;

export type CollectRuntime = {
  mode: Exclude<CollectMode, 'off'>;
  production: boolean;
  ctx: CollectContext;
  storage: 'redis' | 'memory';
  /** '' means staff sign-in is switched off until COLLECT_STAFF_PIN is set. */
  staffPin: string;
  demoPin: boolean;
  gate: { required: boolean; password: string | null };
  /** Live mode only opens when every check passes; preview always reports ok. */
  live: { ok: boolean; reasons: string[] };
  email: EmailConfig | null;
  whatsapp: WhatsAppConfig | null;
  shopWhatsApp: string | null;
  shopEmail: string | null;
  assetOrigin: string;
  publicOrigin: string | null;
};

export function collectRuntime(env: Env = process.env): CollectRuntime | null {
  const mode = collectMode(env);
  if (mode === 'off') return null;
  const production = isProduction(env);
  const now = () => new Date();

  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  let store: WheelStore;
  let storage: CollectRuntime['storage'];
  const g = globalThis as unknown as { __cocoCollectDemo?: MemoryStore; __cocoCollectRedisDemo?: { url: string; store: FallbackStore } };
  const demoMemory = () => (g.__cocoCollectDemo ??= new MemoryStore(now));
  if (url && token) {
    // See network.ts: Vercel has been failing IPv4+IPv6 lookups for the Redis host.
    if (env.VERCEL) preferIpv4Lookups();
    if (mode === 'preview') {
      // The demo falls back to memory if Redis can't be reached, and the set-up panel says so.
      if (g.__cocoCollectRedisDemo?.url !== url) g.__cocoCollectRedisDemo = { url, store: new FallbackStore(new RedisStore(url, token), demoMemory()) };
      store = g.__cocoCollectRedisDemo.store;
    } else {
      store = new RedisStore(url, token);
    }
    storage = 'redis';
  } else if (mode === 'preview') {
    store = demoMemory();
    storage = 'memory';
  } else {
    return null;
  }

  const explicitSecret = env.COLLECT_SECRET?.trim() || env.WHEEL_SECRET?.trim() || '';
  const secret = explicitSecret || (token ? hmac(token, 'coco-collect-secret-v1') : '') || (production ? '' : 'demo-collect-secret');
  if (!secret) return null;

  const envPin = env.COLLECT_STAFF_PIN?.trim() ?? '';
  const staffPin = envPin || (production ? '' : DEMO_STAFF_PIN);
  const gatePassword = env.COLLECT_GATE_PASSWORD?.trim() || null;
  const catalogue = mode === 'live' && approvedCatalogue ? approvedCatalogue : fixtureCatalogue;

  const ctx: CollectContext = {
    store, now, randomInt, secret, ns: mode === 'live' ? 'live' : 'preview',
    catalogue, config: pickup, hours: openingHours, alcoholHours,
  };
  const live = mode === 'live'
    ? liveGate({ catalogue, now: now(), storageReady: storage === 'redis', secretReady: Boolean(explicitSecret || token), staffPinReady: envPin.length >= 4, paused: false })
    : { ok: true, reasons: [] };

  const shopWhatsAppRaw = env.COLLECT_SHOP_WHATSAPP?.trim() ?? shop.telephone.replace(/^tel:/, '');
  const shopEmailRaw = env.COLLECT_SHOP_EMAIL?.trim() ?? '';
  return {
    mode, production, ctx, storage, staffPin, demoPin: !envPin && Boolean(staffPin),
    // A demo on the live site always sits behind a password; elsewhere only when one is set.
    gate: { required: Boolean(gatePassword) || (production && mode === 'preview'), password: gatePassword },
    live,
    email: emailConfigFromEnv(env, shop.email),
    whatsapp: whatsappConfigFromEnv(env),
    shopWhatsApp: shopWhatsAppRaw.toLowerCase() === 'off' ? null : normaliseUkMobile(shopWhatsAppRaw) ?? (/^\+\d{8,15}$/.test(shopWhatsAppRaw) ? shopWhatsAppRaw : null),
    shopEmail: shopEmailRaw ? normaliseEmail(shopEmailRaw) : null,
    assetOrigin: (env.COLLECT_ASSET_ORIGIN?.trim() || shop.url).replace(/\/$/, ''),
    publicOrigin: env.COLLECT_PUBLIC_ORIGIN?.trim().replace(/\/$/, '') || null,
  };
}

/** Notification settings for one request: links point back at the deployment that took the order. */
export function notifyDeps(rt: CollectRuntime, requestOrigin: string): NotifyDeps {
  return {
    email: rt.email, whatsapp: rt.whatsapp, shopWhatsApp: rt.shopWhatsApp, shopEmail: rt.shopEmail,
    render: { origin: rt.publicOrigin ?? requestOrigin, assetOrigin: rt.assetOrigin, shop },
    now: rt.ctx.now,
  };
}

/** What the staff screen shows under "Set-up": no secrets, just what is switched on. */
export function setupStatus(rt: CollectRuntime) {
  const wa = rt.whatsapp;
  const unreachable = rt.ctx.store instanceof FallbackStore && Boolean(rt.ctx.store.degradedSince);
  return {
    mode: rt.mode,
    production: rt.production,
    storage: unreachable ? 'memory' as const : rt.storage,
    /** Redis is set up but this server couldn't reach it, so the demo is using memory. */
    storageIssue: unreachable ? 'unreachable' as const : null,
    demoPin: rt.demoPin,
    gate: rt.gate.required ? (rt.gate.password ? 'password' : 'staff-only') : 'open',
    email: rt.email ? { provider: 'resend', from: rt.email.from, sandboxSender: rt.email.from.includes('@resend.dev') } : null,
    whatsapp: wa ? { provider: wa.provider, sandbox: wa.provider === 'twilio' ? wa.sandbox : false } : null,
    shopWhatsApp: rt.shopWhatsApp ? `${rt.shopWhatsApp.slice(0, 3)} *** ***${rt.shopWhatsApp.slice(-3)}` : null,
    shopWhatsAppFull: rt.shopWhatsApp,
    shopEmail: rt.shopEmail ? `${rt.shopEmail.slice(0, 1)}***@${rt.shopEmail.split('@')[1]}` : null,
    live: rt.live,
    catalogue: { version: rt.ctx.catalogue.version, fixture: rt.ctx.catalogue.fixture, items: rt.ctx.catalogue.items.length },
  };
}
