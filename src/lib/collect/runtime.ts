// Server-only wiring for click & collect: picks the store, secret, staff PIN, gate and
// message providers from environment variables (Vercel → Project → Settings → Environment Variables).
//
//   COLLECT_MODE            off | preview | live (see mode.ts). Unset: off on the live site
//   KV_REST_API_URL + KV_REST_API_TOKEN
//                           Upstash Redis, added by the Vercel Marketplace integration
//                           (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN also work)
//   COLLECT_STAFF_PIN       PIN for /admin. Preview deployments fall back to the demo PIN 2468
//   COLLECT_GATE_PASSWORD   password in front of /collect (needed to run the demo on the live site)
//   COLLECT_PUBLIC_FROM     when customers can order on the live site (default launchCalendar.publicFrom;
//                           "now" opens it at once). Before then only signed-in staff can order
//   COLLECT_SECRET          signs staff and gate cookies (falls back to WHEEL_SECRET, then a key
//                           derived from the Redis token, so it rarely needs setting)
//   RESEND_API_KEY, TWILIO_* or WHATSAPP_*   email and WhatsApp (see notify/send.ts)
//   COLLECT_SHOP_WHATSAPP   number for new-order alerts (default: the shop phone; "off" disables)
//   COLLECT_SHOP_EMAIL      email copy of every new order (kept out of the code: it is private)
//   STRIPE_SECRET_KEY       card payments (see stripe.ts). A test key on Preview, a live key on Production
//   COLLECT_FEE_PENCE       collection fee per order in pence (default pickup.collectionFeePence)
//   COLLECT_VAPES_BY_CARD   1 once Stripe has approved vape sales; until then vape baskets pay in the shop
//
// Without Redis, preview mode keeps orders in this server's memory: fine for a quick look,
// but they vanish when Vercel restarts the function. Live mode never runs without Redis.
import { randomInt } from 'node:crypto';
import { MemoryStore } from '../wheel/memory-store.ts';
import { RedisStore } from '../wheel/redis-store.ts';
import { FallbackStore } from './network.ts';
import type { WheelStore } from '../wheel/store.ts';
import { normaliseEmail, normaliseUkMobile } from '../wheel/contact.ts';
import { pickup, openingHours, alcoholHours, launchCalendar } from '../../data/collect/config.ts';
import { fixtureCatalogue } from '../../data/collect/fixture.ts';
import { approvedCatalogue } from '../../data/collect/approved.ts';
import { shop } from '../shop.ts';
import { hmac } from './auth.ts';
import { liveGate } from './catalogue.ts';
import { collectMode, isProduction, type CollectMode } from './mode.ts';
import { publicFrom } from './public.ts';
import { emailConfigFromEnv, whatsappConfigFromEnv, type EmailConfig, type WhatsAppConfig } from './notify/send.ts';
import type { NotifyDeps } from './notify/index.ts';
import type { CardGateway, CollectContext, Order, PaymentSettings } from './service.ts';
import { cancelPayment, capturePayment, getPaymentIntent, stripeConfigFromEnv, StripeError, type StripeConfig } from './stripe.ts';
import { siteVapidKeys } from './push.ts';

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
  /** opensAt: the live shop is staff-only until then (see public.ts). */
  gate: { required: boolean; password: string | null; opensAt: string | null };
  /** Live mode only opens when every check passes; preview always reports ok. */
  live: { ok: boolean; reasons: string[] };
  email: EmailConfig | null;
  whatsapp: WhatsAppConfig | null;
  /** Card payments, when a Stripe key is set (test keys only on preview links). */
  stripe: StripeConfig | null;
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
    if (mode === 'preview') {
      // The demo falls back to memory if Redis can't be reached, and the set-up panel says so.
      if (g.__cocoCollectRedisDemo?.url !== url) g.__cocoCollectRedisDemo = { url, store: new FallbackStore(new RedisStore(url, token, { retries: 1 }), demoMemory()) };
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
  const catalogue = mode === 'live' && approvedCatalogue ? approvedCatalogue
    : mode === 'preview' && approvedCatalogue && env.COLLECT_PREVIEW_CATALOGUE?.trim() !== 'sample' ? approvedCatalogue
    : fixtureCatalogue;
  const ns = mode === 'live' ? 'live' : 'preview';

  // Christmas hours apply everywhere; the first collection day only on the live site, so a
  // preview link can be tried today.
  const config = { ...pickup, specialHours: launchCalendar.specialHours, ...(mode === 'live' ? { firstDay: launchCalendar.firstDay } : {}) };
  const stripe = stripeConfigFromEnv(env, { production, liveOrders: mode === 'live' });
  const feeRaw = env.COLLECT_FEE_PENCE?.trim();
  const feePence = feeRaw && /^\d{1,3}$/.test(feeRaw) ? Number(feeRaw) : config.collectionFeePence;
  const payments: PaymentSettings = {
    card: Boolean(stripe), cardMode: stripe?.mode ?? 'test',
    vapesByCard: env.COLLECT_VAPES_BY_CARD?.trim() === '1' || config.vapesByCard,
    feePence,
  };

  const ctx: CollectContext = {
    store, now, randomInt, secret, ns,
    catalogue, config, hours: openingHours, alcoholHours,
    payments, gateway: stripe ? stripeGateway(stripe, ns) : null,
  };
  const live = mode === 'live'
    ? liveGate({ catalogue, now: now(), storageReady: storage === 'redis', secretReady: Boolean(explicitSecret || token), staffPinReady: envPin.length >= 4, paused: false })
    : { ok: true, reasons: [] };

  // Before the public opening the live shop lets in signed-in staff only, for a real trial order.
  const opens = publicFrom(env);
  const staffOnlyUntil = opens && now().getTime() < opens.getTime() ? opens.toISOString() : null;

  const shopWhatsAppRaw = env.COLLECT_SHOP_WHATSAPP?.trim() ?? shop.telephone.replace(/^tel:/, '');
  const shopEmailRaw = env.COLLECT_SHOP_EMAIL?.trim() ?? '';
  return {
    mode, production, ctx, storage, staffPin, demoPin: !envPin && Boolean(staffPin),
    // A demo on the live site always sits behind a password; elsewhere only when one is set.
    gate: { required: Boolean(gatePassword) || (production && mode === 'preview') || Boolean(staffOnlyUntil), password: gatePassword, opensAt: staffOnlyUntil },
    live,
    email: emailConfigFromEnv(env, shop.email),
    whatsapp: whatsappConfigFromEnv(env),
    stripe,
    shopWhatsApp: shopWhatsAppRaw.toLowerCase() === 'off' ? null : normaliseUkMobile(shopWhatsAppRaw) ?? (/^\+\d{8,15}$/.test(shopWhatsAppRaw) ? shopWhatsAppRaw : null),
    shopEmail: shopEmailRaw ? normaliseEmail(shopEmailRaw) : null,
    assetOrigin: (env.COLLECT_ASSET_ORIGIN?.trim() || shop.url).replace(/\/$/, ''),
    publicOrigin: env.COLLECT_PUBLIC_ORIGIN?.trim().replace(/\/$/, '') || null,
  };
}

/** Takes or releases a card hold on Stripe. A release that Stripe already did counts as done. */
export function stripeGateway(cfg: StripeConfig, ns: string, fetchImpl?: typeof fetch): CardGateway {
  return {
    async capture(order: Order, amountPence: number) {
      const id = order.card?.paymentIntentId;
      if (!id) return { ok: false, error: 'No card payment on this order' };
      try {
        const pi = await capturePayment(cfg, id, amountPence, `cc-capture-${ns}-${order.code}-${amountPence}`, fetchImpl);
        return { ok: true, capturedPence: pi.amount_received || amountPence };
      } catch (e) {
        if (e instanceof StripeError && e.code === 'payment_intent_unexpected_state') {
          // Charged already (an earlier try went through) or the hold has gone: ask Stripe which.
          const pi = await getPaymentIntent(cfg, id, fetchImpl).catch(() => null);
          if (pi?.status === 'succeeded') return { ok: true, capturedPence: pi.amount_received };
          if (pi?.status === 'canceled') return { ok: false, error: 'The card hold has ended, so take payment at the till' };
        }
        return { ok: false, error: e instanceof StripeError ? e.message : 'Stripe could not be reached' };
      }
    },
    async release(order: Order) {
      const id = order.card?.paymentIntentId;
      if (!id) return { ok: true };
      try {
        await cancelPayment(cfg, id, 'requested_by_customer', `cc-release-${ns}-${order.code}`, fetchImpl);
        return { ok: true };
      } catch (e) {
        if (e instanceof StripeError && e.status === 404) return { ok: true };
        if (e instanceof StripeError && e.code === 'payment_intent_unexpected_state') {
          // Already let go of (nothing is held) or, importantly, already charged.
          const pi = await getPaymentIntent(cfg, id, fetchImpl).catch(() => null);
          if (pi?.status === 'succeeded') return { ok: false, error: 'The card was already charged', capturedPence: pi.amount_received };
          if (pi && pi.status !== 'requires_capture') return { ok: true };
          return { ok: false, error: 'Stripe could not be checked' };
        }
        return { ok: false, error: e instanceof StripeError ? e.message : 'Stripe could not be reached' };
      }
    },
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
  const fallback = rt.ctx.store instanceof FallbackStore ? rt.ctx.store : null;
  const unreachable = Boolean(fallback?.degradedSince);
  return {
    mode: rt.mode,
    production: rt.production,
    storage: unreachable ? 'memory' as const : rt.storage,
    /** Redis is set up but this server couldn't reach it, so the demo is using memory. */
    storageIssue: unreachable ? 'unreachable' as const : null,
    storageError: unreachable ? fallback?.degradedCode ?? null : null,
    demoPin: rt.demoPin,
    gate: rt.gate.required ? (rt.gate.password ? 'password' : 'staff-only') : 'open',
    /** Live shop not open to customers yet: they can order from this moment. */
    opensAt: rt.gate.opensAt,
    email: rt.email ? { provider: 'resend', from: rt.email.from, sandboxSender: rt.email.from.includes('@resend.dev') } : null,
    whatsapp: wa ? { provider: wa.provider, sandbox: wa.provider === 'twilio' ? wa.sandbox : false } : null,
    shopWhatsApp: rt.shopWhatsApp ? `${rt.shopWhatsApp.slice(0, 3)} *** ***${rt.shopWhatsApp.slice(-3)}` : null,
    shopWhatsAppFull: rt.shopWhatsApp,
    shopEmail: rt.shopEmail ? `${rt.shopEmail.slice(0, 1)}***@${rt.shopEmail.split('@')[1]}` : null,
    live: rt.live,
    catalogue: { version: rt.ctx.catalogue.version, fixture: rt.ctx.catalogue.fixture, items: rt.ctx.catalogue.items.length },
    card: rt.stripe ? { provider: 'stripe', mode: rt.stripe.mode, vapes: rt.ctx.payments?.vapesByCard ?? false } : null,
    /** For phone alerts: the public half of the site's VAPID key (see push.ts). */
    push: { publicKey: siteVapidKeys(rt.ctx.secret).publicKey },
    feePence: rt.ctx.payments?.feePence ?? 0,
  };
}
