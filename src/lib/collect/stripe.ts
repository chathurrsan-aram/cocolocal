// Stripe card payments for click & collect, over plain fetch (no SDK).
//
//   STRIPE_SECRET_KEY   a test key (sk_test_/rk_test_) on Preview, a live key (sk_live_/rk_live_)
//                       on Production. A restricted key needs Write on Checkout Sessions,
//                       PaymentIntents and Webhook Endpoints, nothing else. The key has to match
//                       the ordering mode: a live key only works for real orders on the live site
//                       (COLLECT_MODE=live on Production), and a test key only for test ordering.
//                       Anything else switches card payments off (paying in the shop still works),
//                       so a test order can never take real money and a real order never runs on
//                       a test card.
//
// The customer pays on Stripe's own checkout page (cards, Apple Pay, Google Pay). The card is
// only authorised there: the money is taken when the order is collected, for what was actually
// handed over, and an order that is rejected, cancelled or never collected is released with no
// charge at all. The webhook (created by the server itself, see ensureWebhook) and a check when
// the customer comes back from Stripe both confirm payments, so either one is enough.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type StripeConfig = { secretKey: string; mode: 'test' | 'live'; apiBase: string };
type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

const KEY_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/;
const TIMEOUT_MS = 15000;

export function stripeConfigFromEnv(env: Env, { production, liveOrders }: { production: boolean; liveOrders: boolean }): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? '';
  if (!KEY_RE.test(secretKey)) return null;
  const mode = secretKey.includes('_live_') ? 'live' as const : 'test' as const;
  // Real money only for real orders on the live site, and real orders only with real money.
  if (mode === 'live' && !(production && liveOrders)) return null;
  if (mode === 'test' && liveOrders) return null;
  // Tests point this at a local fake. Never honoured on the live site.
  const apiBase = (!production && env.STRIPE_API_BASE?.trim().replace(/\/$/, '')) || 'https://api.stripe.com';
  return { secretKey, mode, apiBase };
}

export class StripeError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly type?: string;
  constructor(message: string, status: number, code?: string, type?: string) {
    super(message);
    this.name = 'StripeError';
    this.status = status;
    this.code = code;
    this.type = type;
  }
}

/** Stripe's form encoding: nested objects and arrays become a[b][0][c]=… */
export function stripeForm(params: Record<string, unknown>, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item && typeof item === 'object') stripeForm(item as Record<string, unknown>, `${key}[${i}]`, out);
        else out.append(`${key}[${i}]`, String(item));
      });
    } else if (typeof v === 'object') {
      stripeForm(v as Record<string, unknown>, key, out);
    } else {
      out.append(key, String(v));
    }
  }
  return out;
}

async function call<T = Record<string, unknown>>(
  cfg: StripeConfig, method: 'GET' | 'POST' | 'DELETE', path: string,
  params: Record<string, unknown> | null = null, opts: { idempotencyKey?: string; fetchImpl?: Fetch } = {},
): Promise<T> {
  const encoded = params ? stripeForm(params).toString() : '';
  const url = `${cfg.apiBase}/v1/${path}${method === 'GET' && encoded ? `?${encoded}` : ''}`;
  const res = await (opts.fetchImpl ?? fetch)(url, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey.slice(0, 255) } : {}),
    },
    body: method === 'POST' ? encoded : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string; type?: string } };
  if (!res.ok) throw new StripeError(String(data?.error?.message ?? `Stripe HTTP ${res.status}`).slice(0, 300), res.status, data?.error?.code, data?.error?.type);
  return data as T;
}

// ---------------------------------------------------------------- checkout

export type CheckoutLine = { name: string; unitPence: number; qty: number };

export type CheckoutSession = {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired' | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  expires_at: number;
  amount_total: number | null;
  livemode: boolean;
  client_reference_id: string | null;
  metadata: Record<string, string> | null;
  payment_intent: string | PaymentIntent | null;
};

export type PaymentIntent = {
  id: string;
  status: 'requires_payment_method' | 'requires_confirmation' | 'requires_action' | 'processing' | 'requires_capture' | 'canceled' | 'succeeded';
  amount: number;
  amount_capturable: number;
  amount_received: number;
  livemode: boolean;
  metadata: Record<string, string> | null;
};

export async function createCheckout(cfg: StripeConfig, input: {
  code: string; ns: string; lines: CheckoutLine[]; email: string | null;
  successUrl: string; cancelUrl: string; expiresAt: Date; attempt: number;
}, fetchImpl?: Fetch): Promise<CheckoutSession> {
  return call<CheckoutSession>(cfg, 'POST', 'checkout/sessions', {
    mode: 'payment',
    line_items: input.lines.map(l => ({
      quantity: l.qty,
      price_data: { currency: 'gbp', unit_amount: l.unitPence, product_data: { name: l.name.slice(0, 250) } },
    })),
    payment_method_types: ['card'],
    payment_intent_data: {
      capture_method: 'manual',
      description: `Coco Local click & collect ${input.code}`,
      metadata: { order: input.code, ns: input.ns },
      ...(input.email ? { receipt_email: input.email } : {}),
    },
    metadata: { order: input.code, ns: input.ns },
    client_reference_id: input.code,
    ...(input.email ? { customer_email: input.email } : {}),
    submit_type: 'pay',
    locale: 'en-GB',
    custom_text: {
      submit: { message: 'Your card is only charged when you collect, for what you take home. Anything we can\'t supply comes off first.' },
    },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: Math.floor(input.expiresAt.getTime() / 1000),
  }, { idempotencyKey: `cc-checkout-${input.ns}-${input.code}-${input.attempt}`, fetchImpl });
}

export function getCheckout(cfg: StripeConfig, id: string, fetchImpl?: Fetch) {
  return call<CheckoutSession>(cfg, 'GET', `checkout/sessions/${encodeURIComponent(id)}`, { expand: ['payment_intent'] }, { fetchImpl });
}

export function expireCheckout(cfg: StripeConfig, id: string, fetchImpl?: Fetch) {
  return call<CheckoutSession>(cfg, 'POST', `checkout/sessions/${encodeURIComponent(id)}/expire`, null, { fetchImpl });
}

export function getPaymentIntent(cfg: StripeConfig, id: string, fetchImpl?: Fetch) {
  return call<PaymentIntent>(cfg, 'GET', `payment_intents/${encodeURIComponent(id)}`, null, { fetchImpl });
}

export function capturePayment(cfg: StripeConfig, id: string, amountPence: number, idempotencyKey: string, fetchImpl?: Fetch) {
  return call<PaymentIntent>(cfg, 'POST', `payment_intents/${encodeURIComponent(id)}/capture`, { amount_to_capture: amountPence }, { idempotencyKey, fetchImpl });
}

export function cancelPayment(cfg: StripeConfig, id: string, reason: 'requested_by_customer' | 'abandoned', idempotencyKey: string, fetchImpl?: Fetch) {
  return call<PaymentIntent>(cfg, 'POST', `payment_intents/${encodeURIComponent(id)}/cancel`, { cancellation_reason: reason }, { idempotencyKey, fetchImpl });
}

/** What a checkout session means for the order: still paying, card held, gone or failed. */
export function checkoutOutcome(session: CheckoutSession): { state: 'open' | 'authorised' | 'captured' | 'expired' | 'failed'; paymentIntentId: string | null; amountPence: number } {
  const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const paymentIntentId = pi?.id ?? (typeof session.payment_intent === 'string' ? session.payment_intent : null);
  if (pi?.status === 'requires_capture') return { state: 'authorised', paymentIntentId, amountPence: pi.amount_capturable || pi.amount };
  if (pi?.status === 'succeeded') return { state: 'captured', paymentIntentId, amountPence: pi.amount_received || pi.amount };
  if (session.status === 'expired') return { state: 'expired', paymentIntentId, amountPence: 0 };
  if (session.status === 'complete' && pi?.status === 'canceled') return { state: 'failed', paymentIntentId, amountPence: 0 };
  return { state: 'open', paymentIntentId, amountPence: 0 };
}

// ---------------------------------------------------------------- webhook

// ---------------------------------------------------------------- key check

/** ok: allowed · missing: a restricted key without this permission · bad-key: Stripe refused the key. */
export type KeyPermission = 'ok' | 'missing' | 'bad-key' | 'unknown';
export type KeyCheck = { at: string; mode: 'test' | 'live'; checkout: KeyPermission; payments: KeyPermission; webhooks: KeyPermission };

// Writes aimed at objects that don't exist. Stripe checks a restricted key's permission for the
// endpoint first (403), and only then looks the object up (404), so a 404 means "allowed".
const KEY_PROBES = {
  checkout: ['POST', 'checkout/sessions/cs_coco_key_check/expire'],
  payments: ['POST', 'payment_intents/pi_coco_key_check/cancel'],
  webhooks: ['DELETE', 'webhook_endpoints/we_coco_key_check'],
} as const;

/**
 * What the key may do, found without creating, changing or charging anything, so it is safe on
 * the live account: opening payment pages (Checkout Sessions: Write), taking or releasing card
 * holds (PaymentIntents: Write) and the payment backup (Webhook Endpoints: Write).
 */
export async function checkStripeKey(cfg: StripeConfig, now = new Date(), fetchImpl?: Fetch): Promise<KeyCheck> {
  const probe = async ([method, path]: readonly ['POST' | 'DELETE', string]): Promise<KeyPermission> => {
    try {
      await call(cfg, method, path, null, { fetchImpl });
      return 'unknown';
    } catch (e) {
      if (!(e instanceof StripeError)) return 'unknown';
      if (e.status === 404 || e.code === 'resource_missing') return 'ok';
      if (e.status === 403) return 'missing';
      if (e.status === 401) return 'bad-key';
      return 'unknown';
    }
  };
  const [checkout, payments, webhooks] = await Promise.all([probe(KEY_PROBES.checkout), probe(KEY_PROBES.payments), probe(KEY_PROBES.webhooks)]);
  return { at: now.toISOString(), mode: cfg.mode, checkout, payments, webhooks };
}

export function keyCheckOk(check: KeyCheck | null) {
  return Boolean(check && check.checkout === 'ok' && check.payments === 'ok' && check.webhooks === 'ok');
}

export const WEBHOOK_EVENTS = ['checkout.session.completed', 'checkout.session.expired', 'payment_intent.canceled'];

/** Where the webhook's signing secret is kept, per Stripe mode and webhook address. */
export function webhookStoreKey(cfg: StripeConfig, url: string) {
  return `collect:stripe:webhook:${cfg.mode}:${createHash('sha256').update(url).digest('hex').slice(0, 16)}`;
}

/**
 * Makes sure Stripe sends payment events to this site, so nobody has to set up a webhook by hand.
 * The signing secret only comes back when an endpoint is created, so it is kept in the store;
 * an endpoint whose secret we no longer have is replaced.
 */
export async function ensureWebhook(cfg: StripeConfig, url: string, kv: {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<unknown>;
}, fetchImpl?: Fetch): Promise<{ secret: string; created: boolean }> {
  const storeKey = webhookStoreKey(cfg, url);
  const saved = await kv.get(storeKey);
  const list = await call<{ data: { id: string; url: string; status: string; metadata?: Record<string, string> }[] }>(cfg, 'GET', 'webhook_endpoints', { limit: 100 }, { fetchImpl });
  const ours = list.data.filter(e => e.url === url);
  if (saved) {
    const { id, secret } = JSON.parse(saved) as { id: string; secret: string };
    if (ours.some(e => e.id === id && e.status === 'enabled')) return { secret, created: false };
  }
  // Replace only endpoints this site made for this exact URL.
  for (const e of ours) {
    if (e.metadata?.app === 'cocolocal-collect') await call(cfg, 'DELETE', `webhook_endpoints/${encodeURIComponent(e.id)}`, null, { fetchImpl });
  }
  const made = await call<{ id: string; secret: string }>(cfg, 'POST', 'webhook_endpoints', {
    url, enabled_events: WEBHOOK_EVENTS, description: 'Coco Local click & collect (created by the website)',
    metadata: { app: 'cocolocal-collect' },
  }, { fetchImpl });
  await kv.set(storeKey, JSON.stringify({ id: made.id, secret: made.secret }));
  return { secret: made.secret, created: true };
}

/** Checks a Stripe-Signature header (v1 scheme) against the raw body. */
export function verifyStripeSignature(payload: string, header: string | null, secrets: string[], now: Date, toleranceSec = 300) {
  if (!header || !secrets.length) return false;
  const parts = header.split(',').map(p => p.trim().split('=') as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v).filter(v => /^[0-9a-f]{64}$/.test(v ?? ''));
  if (!Number.isFinite(t) || !signatures.length) return false;
  if (Math.abs(now.getTime() / 1000 - t) > toleranceSec) return false;
  for (const secret of secrets) {
    const expected = createHmac('sha256', secret).update(`${t}.${payload}`).digest();
    for (const sig of signatures) {
      const given = Buffer.from(sig, 'hex');
      if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
    }
  }
  return false;
}
