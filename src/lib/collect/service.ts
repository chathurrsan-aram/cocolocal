// Click & collect orders on top of the site's small key-value store interface
// (Upstash Redis in production, an in-memory map in tests and the labelled demo).
// Every rule is decided here on the server: prices, limits, slots, 18+ checks and states.
import type { PushSubscription } from './push.ts';
import type { KeyCheck } from './stripe.ts';
import { randomBytes } from 'node:crypto';
import type { WheelStore } from '../wheel/store.ts';
import type { DayHours, PickupConfig, WeekHours } from '../../data/collect/config.ts';
import { publicItems, type CollectCatalogue } from './catalogue.ts';
import { formatPence, priceBasket, type BasketError, type PricedLine } from './basket.ts';
import { findBookableSlot, holdUntil, listSlots } from './slots.ts';
import { normaliseEmail, normaliseUkMobile } from '../wheel/contact.ts';

export type OrderStatus =
  | 'awaiting_payment' | 'requested' | 'accepted' | 'picking' | 'ready' | 'collected'
  | 'rejected' | 'cancelled' | 'no_show' | 'expired';
export type LineState = 'pending' | 'picked' | 'unavailable' | 'substituted' | 'removed';
export type OrderLine = PricedLine & { state: LineState; staffNote?: string };
export type HistoryEntry = { at: string; status: OrderStatus | 'edited'; by: 'customer' | 'staff' | 'system'; note?: string };
export type NotificationEntry = {
  at: string; channel: 'email' | 'whatsapp' | 'push'; kind: string; to: string; ok: boolean;
  provider?: string; id?: string; error?: string; skipped?: boolean;
};
export type PaymentMethod = 'in-store' | 'card';

/**
 * A card payment on Stripe. "authorised" means the money is held on the card, not taken:
 * it is captured when the order is collected, for what was handed over, or released.
 */
export type CardPayment = {
  provider: 'stripe';
  mode: 'test' | 'live';
  status: 'pending' | 'authorised' | 'captured' | 'released' | 'expired' | 'failed';
  attempt: number;
  sessionId: string | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
  paymentIntentId: string | null;
  authorisedPence: number;
  capturedPence: number;
  checkedAt?: string;
  error?: string;
  updatedAt: string;
};

export type Order = {
  v: 1;
  code: string;
  token: string;
  ns: 'preview' | 'live';
  test: boolean;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  slot: { start: string; end: string; day: string; label: string };
  customer: { name: string; mobile: string; email: string | null; note: string | null; whatsappUpdates: boolean };
  ageConfirmed: boolean;
  payment: PaymentMethod;
  card?: CardPayment;
  lines: OrderLine[];
  /** Items still to be handed over. Older orders (before the fee) may not have it. */
  itemsPence?: number;
  /** The collection fee, charged once per order while anything is handed over. */
  feePence?: number;
  /** itemsPence + feePence: what the customer pays. */
  totalPence: number;
  originalTotalPence: number;
  itemCount: number;
  catalogueVersion: string;
  fixture: boolean;
  history: HistoryEntry[];
  notifications: NotificationEntry[];
  ageCheck?: { at: string; result: 'id-checked' | 'removed' };
  rejectReason?: string;
  place?: number;
};

/** The money side of an order, kept out of the store logic so tests can use a fake. */
export type CardGateway = {
  /** Takes amountPence from the held card. */
  capture: (order: Order, amountPence: number) => Promise<{ ok: true; capturedPence: number } | { ok: false; error: string }>;
  /**
   * Lets go of the hold, so nothing is charged. capturedPence: Stripe says the card was in fact
   * already charged (say a charge went through but its answer never arrived), so nothing may be
   * taken at the till.
   */
  release: (order: Order) => Promise<{ ok: true } | { ok: false; error: string; capturedPence?: number }>;
};

export type PaymentSettings = {
  /** Card payments are set up (a Stripe key is present for this deployment). */
  card: boolean;
  cardMode: 'test' | 'live';
  /** Baskets with vapes may be paid by card (off until Stripe has approved vape sales). */
  vapesByCard: boolean;
  feePence: number;
};

export type CollectContext = {
  store: WheelStore;
  now: () => Date;
  randomInt: (max: number) => number;
  secret: string;
  ns: 'preview' | 'live';
  catalogue: CollectCatalogue;
  config: PickupConfig;
  hours: WeekHours;
  alcoholHours: WeekHours;
  payments?: PaymentSettings;
  gateway?: CardGateway | null;
};

const DAY = 86400;
/** Personal details are kept 30 days after an order's last change (D12 proposal). */
const RETENTION_SECONDS = 30 * DAY;
const LIST_WINDOW = 300;

const keys = (ctx: CollectContext) => {
  const p = `collect:${ctx.ns}`;
  return {
    order: (code: string) => `${p}:order:${code}`,
    list: `${p}:orders`,
    idem: (token: string) => `${p}:idem:${token}`,
    place: (slot: string, n: number) => `${p}:place:${slot}:${n}`,
    paused: `${p}:paused`,
    rev: `${p}:rev`,
    lock: (code: string) => `${p}:lock:${code}`,
    rate: (name: string, who: string, window: number) => `${p}:rl:${name}:${who}:${window}`,
    staffFail: (ip: string) => `${p}:staff-fail:${ip}`,
    pushSubs: `${p}:push:subs`,
    stripeKeyCheck: `${p}:stripe:key-check`,
  };
};

// No 0/O, 1/I/L: easy to read out at the counter.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ORDER_CODE_RE = /^[2-9A-HJKMNP-Z]{4}$/;

export function normaliseOrderCode(raw: string) {
  const typed = String(raw ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  // A typed "CC-" (click & collect) prefix is fine, but a code itself can start with CC,
  // so the prefix only comes off input that is longer than a code.
  const code = typed.length > 4 && typed.startsWith('CC') ? typed.slice(2) : typed;
  return ORDER_CODE_RE.test(code) ? code : null;
}

function generateCode(randomInt: (max: number) => number) {
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export async function rateLimit(ctx: CollectContext, name: string, who: string, limit: number, windowSec = 60) {
  const window = Math.floor(ctx.now().getTime() / 1000 / windowSec);
  return (await ctx.store.incr(keys(ctx).rate(name, who, window), windowSec + 5)) <= limit;
}

async function bumpRev(ctx: CollectContext) {
  await ctx.store.incr(keys(ctx).rev, 400 * DAY);
}

export async function currentRev(ctx: CollectContext) {
  return Number((await ctx.store.get(keys(ctx).rev)) ?? 0);
}

async function save(ctx: CollectContext, order: Order) {
  await ctx.store.set(keys(ctx).order(order.code), JSON.stringify(order), { ex: RETENTION_SECONDS });
}

export async function getOrder(ctx: CollectContext, code: string): Promise<Order | null> {
  const clean = normaliseOrderCode(code);
  if (!clean) return null;
  const raw = await ctx.store.get(keys(ctx).order(clean));
  return raw ? (JSON.parse(raw) as Order) : null;
}

const FINISHED: OrderStatus[] = ['collected', 'rejected', 'cancelled', 'no_show', 'expired'];

/**
 * Most recent first: every unfinished order in the recent window, plus the newest
 * `finishedLimit` finished ones, so a busy day can't push outstanding work off the board.
 */
export async function listOrders(ctx: CollectContext, finishedLimit = 120): Promise<Order[]> {
  const codes = await ctx.store.lrange(keys(ctx).list, -LIST_WINDOW, -1);
  const unique = [...new Set(codes.reverse())];
  if (!unique.length) return [];
  const raw = await ctx.store.mget(unique.map(c => keys(ctx).order(c)));
  const orders = raw.filter((r): r is string => Boolean(r)).map(r => JSON.parse(r) as Order);
  let finished = 0;
  return orders.filter(o => !FINISHED.includes(o.status) || finished++ < finishedLimit);
}

export async function latestOrder(ctx: CollectContext): Promise<Order | null> {
  const [code] = await ctx.store.lrange(keys(ctx).list, -1, -1);
  return code ? getOrder(ctx, code) : null;
}

/**
 * Longer than anything done while holding an order's lock: the slowest is a card payment step,
 * two Stripe calls of at most 15 seconds each (see stripe.ts), so another request can never take
 * the lock and change the order while a payment is still being settled.
 */
export const LOCK_SECONDS = 60;

/** One change to an order at a time. Only the holder lets go of the lock, so an old one can't free a newer one. */
export async function withLock<T>(ctx: CollectContext, code: string, fn: () => Promise<T>): Promise<T> {
  const key = keys(ctx).lock(code);
  const token = globalThis.crypto.randomUUID();
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await ctx.store.set(key, token, { nx: true, ex: LOCK_SECONDS })) {
      try { return await fn(); } finally { if ((await ctx.store.get(key)) === token) await ctx.store.del(key); }
    }
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('Order is busy, try again');
}

// ---------------------------------------------------------------- settings

export async function getSettings(ctx: CollectContext) {
  return { paused: Boolean(await ctx.store.get(keys(ctx).paused)) };
}

export async function setPaused(ctx: CollectContext, paused: boolean) {
  if (paused) await ctx.store.set(keys(ctx).paused, ctx.now().toISOString());
  else await ctx.store.del(keys(ctx).paused);
  await bumpRev(ctx);
  return getSettings(ctx);
}

/** Slots with the optional cap applied (taken places are counted only when a cap is set). */
export async function availableSlots(ctx: CollectContext, { hasAlcohol = false } = {}) {
  const base = { config: ctx.config, hours: ctx.hours, alcoholHours: ctx.alcoholHours, hasAlcohol };
  const days = listSlots(ctx.now(), base);
  const cap = ctx.config.ordersPerSlot;
  if (cap == null) return days;
  const starts = days.flatMap(d => d.slots.map(s => s.start));
  const taken: Record<string, number> = {};
  if (starts.length) {
    const placeKeys = starts.flatMap(s => Array.from({ length: cap }, (_, i) => keys(ctx).place(s, i + 1)));
    const values = await ctx.store.mget(placeKeys);
    starts.forEach((s, si) => { taken[s] = values.slice(si * cap, si * cap + cap).filter(Boolean).length; });
  }
  return listSlots(ctx.now(), { ...base, taken });
}

// ---------------------------------------------------------------- customers

export type CreateOrderInput = {
  clientToken?: string;
  lines: unknown;
  slotStart: string;
  name: string;
  mobile: string;
  email?: string | null;
  note?: string | null;
  ageConfirmed?: boolean;
  whatsappUpdates?: boolean;
  payment?: string;
  ip: string;
};

export type CreateOrderError = BasketError | 'rate-limited' | 'paused' | 'invalid-name' | 'invalid-mobile' | 'invalid-email'
  | 'note-too-long' | 'age-confirmation-required' | 'slot-unavailable' | 'slot-full' | 'in-progress' | 'payment-unavailable'
  | 'card-not-for-vapes';

export type CreateOrderResult = { ok: true; order: Order; created: boolean } | { ok: false; error: CreateOrderError; sku?: string };

const NAME_RE = /^[\p{L}\p{M}' .-]+$/u;
const NO_CARD: PaymentSettings = { card: false, cardMode: 'test', vapesByCard: false, feePence: 0 };
export const MAX_NOTE = 300;

/** What a retried request gets: the order its token made, or "in progress" while the first copy is still running. */
async function existingOrder(ctx: CollectContext, made: string | null): Promise<CreateOrderResult> {
  const order = made && made !== 'pending' ? await getOrder(ctx, made) : null;
  return order ? { ok: true, order, created: false } : { ok: false, error: 'in-progress' };
}

export async function createOrder(ctx: CollectContext, input: CreateOrderInput): Promise<CreateOrderResult> {
  const k = keys(ctx);
  if (!(await rateLimit(ctx, 'order', input.ip, 8, 600))) return { ok: false, error: 'rate-limited' };

  // Double tap / retried request: the same client token always maps to one order. A retry gets
  // that order back before any check that can change over time (pause, slot cut-off), so a lost
  // response never leads to a refusal or a second order.
  const token = /^[A-Za-z0-9_-]{16,80}$/.test(String(input.clientToken ?? '')) ? String(input.clientToken) : null;
  const madeBefore = token ? await ctx.store.get(k.idem(token)) : null;
  if (madeBefore) return existingOrder(ctx, madeBefore);

  if ((await getSettings(ctx)).paused) return { ok: false, error: 'paused' };

  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60 || !NAME_RE.test(name)) return { ok: false, error: 'invalid-name' };
  const mobile = normaliseUkMobile(String(input.mobile ?? ''));
  if (!mobile) return { ok: false, error: 'invalid-mobile' };
  const rawEmail = String(input.email ?? '').trim();
  const email = rawEmail ? normaliseEmail(rawEmail) : null;
  if (rawEmail && !email) return { ok: false, error: 'invalid-email' };
  const note = String(input.note ?? '').trim().replace(/\s+\n/g, '\n');
  if (note.length > MAX_NOTE) return { ok: false, error: 'note-too-long' };
  const payments = ctx.payments ?? NO_CARD;
  if (input.payment && input.payment !== 'in-store' && input.payment !== 'card') return { ok: false, error: 'payment-unavailable' };
  const method: PaymentMethod = input.payment === 'card' ? 'card' : 'in-store';
  if (method === 'card' && !payments.card) return { ok: false, error: 'payment-unavailable' };

  const basket = priceBasket(publicItems(ctx.catalogue), input.lines, { maxLines: ctx.config.maxLines });
  if (!basket.ok) return basket;
  if (basket.maxAge && input.ageConfirmed !== true) return { ok: false, error: 'age-confirmation-required' };
  // Until Stripe has approved vape sales, a basket with a vape is paid in the shop.
  if (method === 'card' && !payments.vapesByCard && basket.lines.some(l => l.category === 'vapes')) return { ok: false, error: 'card-not-for-vapes' };

  const now = ctx.now();
  const slot = findBookableSlot(input.slotStart, now, {
    config: ctx.config, hours: ctx.hours, alcoholHours: ctx.alcoholHours, hasAlcohol: basket.maxAge === 18,
  });
  if (!slot) return { ok: false, error: 'slot-unavailable' };

  // Claim the token atomically, in case two copies of the same request arrive together.
  if (token && !(await ctx.store.set(k.idem(token), 'pending', { nx: true, ex: DAY }))) {
    return existingOrder(ctx, await ctx.store.get(k.idem(token)));
  }

  // Optional cap (off by default, D3): claim one numbered place atomically.
  let place: number | undefined;
  const cap = ctx.config.ordersPerSlot;
  if (cap != null) {
    for (let n = 1; n <= cap && place === undefined; n++) {
      if (await ctx.store.set(k.place(slot.start, n), 'reserving', { nx: true, ex: 3 * DAY })) place = n;
    }
    if (place === undefined) {
      if (token) await ctx.store.del(k.idem(token));
      return { ok: false, error: 'slot-full' };
    }
  }

  const at = now.toISOString();
  const lines: OrderLine[] = basket.lines.map(l => ({ ...l, state: 'pending' }));
  const feePence = payments.feePence;
  const totalPence = basket.totalPence + (basket.totalPence > 0 ? feePence : 0);
  // A card order waits for Stripe before the shop sees it; pay-in-store goes straight through.
  const status: OrderStatus = method === 'card' ? 'awaiting_payment' : 'requested';
  const order: Order = {
    v: 1, code: '', token: randomBytes(24).toString('base64url'), ns: ctx.ns,
    test: ctx.ns !== 'live' || ctx.catalogue.fixture || (method === 'card' && payments.cardMode === 'test'),
    status, createdAt: at, updatedAt: at, slot,
    customer: { name, mobile, email, note: note || null, whatsappUpdates: input.whatsappUpdates !== false },
    ageConfirmed: Boolean(basket.maxAge && input.ageConfirmed), payment: method,
    ...(method === 'card' ? {
      card: {
        provider: 'stripe' as const, mode: payments.cardMode, status: 'pending' as const, attempt: 0,
        sessionId: null, checkoutUrl: null, expiresAt: null, paymentIntentId: null, authorisedPence: 0, capturedPence: 0, updatedAt: at,
      },
    } : {}),
    lines, itemsPence: basket.totalPence, feePence, totalPence, originalTotalPence: totalPence, itemCount: basket.itemCount,
    catalogueVersion: ctx.catalogue.version, fixture: ctx.catalogue.fixture,
    history: [{ at, status, by: 'customer' }], notifications: [],
    ...(place !== undefined ? { place } : {}),
  };
  for (let attempt = 0; attempt < 30 && !order.code; attempt++) {
    const code = generateCode(ctx.randomInt);
    if (await ctx.store.set(k.order(code), JSON.stringify({ ...order, code }), { nx: true, ex: RETENTION_SECONDS })) order.code = code;
  }
  if (!order.code) {
    if (place !== undefined) await ctx.store.del(k.place(slot.start, place));
    if (token) await ctx.store.del(k.idem(token));
    throw new Error('Could not allocate an order code');
  }
  if (place !== undefined) await ctx.store.set(k.place(slot.start, place), order.code, { ex: 3 * DAY });
  await ctx.store.rpush(k.list, order.code);
  if (token) await ctx.store.set(k.idem(token), order.code, { ex: DAY });
  await bumpRev(ctx);
  return { ok: true, order, created: true };
}

export function tokenMatches(order: Order, token: string) {
  const a = Buffer.from(String(order.token)), b = Buffer.from(String(token ?? ''));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const CUSTOMER_CANCEL_FROM: OrderStatus[] = ['awaiting_payment', 'requested', 'accepted'];

/**
 * Cancelling before packing starts. A card hold is let go of (nothing is charged); an unpaid
 * checkout is returned so the caller can close it on Stripe.
 */
export async function cancelByCustomer(ctx: CollectContext, code: string, token: string) {
  const order = await getOrder(ctx, code);
  if (!order || !tokenMatches(order, token)) return { ok: false as const, error: 'not-found' as const };
  return withLock(ctx, order.code, async () => {
    const fresh = (await getOrder(ctx, order.code))!;
    if (!CUSTOMER_CANCEL_FROM.includes(fresh.status)) return { ok: false as const, error: 'too-late' as const, order: fresh };
    const wasAwaitingPayment = fresh.status === 'awaiting_payment';
    const openCheckout = wasAwaitingPayment ? fresh.card?.sessionId ?? null : null;
    if (fresh.card?.status === 'pending') { fresh.card.status = 'released'; fresh.card.checkoutUrl = null; }
    await releaseHold(ctx, fresh);
    const updated = await finish(ctx, fresh, 'cancelled', 'customer');
    // An unpaid card order never reached the shop, so nobody needs telling.
    return { ok: true as const, order: updated, openCheckout, wasAwaitingPayment };
  });
}

// ---------------------------------------------------------------- card payments

/** Lets go of a held card payment (best effort: an unused hold also lapses by itself). */
async function releaseHold(ctx: CollectContext, order: Order): Promise<{ ok: boolean; capturedPence?: number }> {
  const card = order.card;
  if (!card || card.status !== 'authorised') return { ok: true };
  const result: { ok: true } | { ok: false; error: string; capturedPence?: number } = ctx.gateway
    ? await ctx.gateway.release(order) : { ok: false, error: 'card payments are not set up here' };
  card.updatedAt = ctx.now().toISOString();
  if (result.ok) {
    card.status = 'released';
    delete card.error;
    return { ok: true };
  }
  if (result.capturedPence) {
    card.status = 'captured';
    card.capturedPence = result.capturedPence;
    card.error = `The card was already charged ${formatPence(result.capturedPence)}`;
    return { ok: false, capturedPence: result.capturedPence };
  }
  card.error = `Couldn't release the card hold: ${result.error}`.slice(0, 200);
  return { ok: false };
}

/** Saves the Stripe checkout made for an order that is waiting for payment. */
export async function attachCheckout(ctx: CollectContext, code: string, session: { id: string; url: string; expiresAt: string; attempt: number }) {
  return withLock(ctx, code, async () => {
    const order = await getOrder(ctx, code);
    if (!order || order.status !== 'awaiting_payment' || !order.card) return order;
    order.card = { ...order.card, status: 'pending', sessionId: session.id, checkoutUrl: session.url, expiresAt: session.expiresAt, attempt: session.attempt, updatedAt: ctx.now().toISOString() };
    delete order.card.error;
    await save(ctx, order);
    return order;
  });
}

/** Notes that a checkout could not be started (Stripe down or refusing), so the page can say so. */
export async function checkoutFailed(ctx: CollectContext, code: string, error: string) {
  return withLock(ctx, code, async () => {
    const order = await getOrder(ctx, code);
    if (!order?.card || order.status !== 'awaiting_payment') return order;
    order.card.error = error.slice(0, 200);
    order.card.updatedAt = ctx.now().toISOString();
    await save(ctx, order);
    return order;
  });
}

export type CardOutcome = {
  sessionId: string;
  state: 'open' | 'authorised' | 'captured' | 'expired' | 'failed';
  paymentIntentId: string | null;
  amountPence: number;
};

/**
 * Applies what Stripe says about one of an order's checkouts (from the webhook, the customer's
 * return, or a check from the staff board). changed is 'paid' the first time the card is held,
 * which is when the shop hears about the order; 'expired' when the checkout ran out unpaid;
 * 'duplicate' when a second payment arrived for an order that is already paid (the caller
 * releases it).
 */
export async function applyCardOutcome(ctx: CollectContext, code: string, outcome: CardOutcome):
  Promise<{ order: Order | null; changed: 'paid' | 'expired' | 'duplicate' | null }> {
  const existing = await getOrder(ctx, code);
  if (!existing?.card) return { order: existing, changed: null };
  return withLock(ctx, existing.code, async () => {
    const order = (await getOrder(ctx, existing.code))!;
    const card = order.card!;
    const at = ctx.now().toISOString();
    const held = outcome.state === 'authorised' || outcome.state === 'captured';
    if (order.status === 'awaiting_payment') {
      if (held) {
        card.status = outcome.state === 'captured' ? 'captured' : 'authorised';
        card.sessionId = outcome.sessionId;
        card.paymentIntentId = outcome.paymentIntentId;
        card.authorisedPence = outcome.amountPence;
        if (outcome.state === 'captured') card.capturedPence = outcome.amountPence;
        card.checkoutUrl = null;
        card.checkedAt = card.updatedAt = at;
        delete card.error;
        await finish(ctx, order, 'requested', 'customer', `Card ${outcome.state === 'captured' ? 'paid' : 'held'}: ${formatPence(outcome.amountPence)}`);
        return { order, changed: 'paid' };
      }
      if (outcome.state === 'expired' && outcome.sessionId === card.sessionId) {
        card.status = 'expired';
        card.checkoutUrl = null;
        card.checkedAt = card.updatedAt = at;
        await finish(ctx, order, 'expired', 'system', 'Card payment was not finished');
        return { order, changed: 'expired' };
      }
      card.checkedAt = at;
      await save(ctx, order);
      return { order, changed: null };
    }
    if (held && outcome.paymentIntentId && outcome.paymentIntentId !== card.paymentIntentId) return { order, changed: 'duplicate' };
    return { order, changed: null };
  });
}

/** The customer chose to pay at the counter after starting a card payment. */
export async function payInShopInstead(ctx: CollectContext, code: string, token: string) {
  const order = await getOrder(ctx, code);
  if (!order || !tokenMatches(order, token)) return { ok: false as const, error: 'not-found' as const };
  return withLock(ctx, order.code, async () => {
    const fresh = (await getOrder(ctx, order.code))!;
    if (fresh.status !== 'awaiting_payment') return { ok: false as const, error: 'too-late' as const, order: fresh };
    const openCheckout = fresh.card?.sessionId ?? null;
    fresh.payment = 'in-store';
    if (fresh.card) { fresh.card.status = 'released'; fresh.card.checkoutUrl = null; fresh.card.updatedAt = ctx.now().toISOString(); }
    const updated = await finish(ctx, fresh, 'requested', 'customer', 'Paying in the shop instead of by card');
    return { ok: true as const, order: updated, openCheckout };
  });
}

/**
 * Stripe let go of a held card by itself (the hold ran out, or someone cancelled it on the
 * Stripe dashboard). The order carries on, paid at the till; staff see why.
 */
export async function cardHoldEnded(ctx: CollectContext, code: string, paymentIntentId: string) {
  const existing = await getOrder(ctx, code);
  if (!existing?.card) return existing;
  return withLock(ctx, existing.code, async () => {
    const order = (await getOrder(ctx, existing.code))!;
    const card = order.card!;
    if (card.paymentIntentId !== paymentIntentId || card.status !== 'authorised' || FINISHED.includes(order.status)) return order;
    const at = ctx.now().toISOString();
    card.status = 'released';
    card.error = 'The card hold ended on Stripe, so take payment at the till';
    card.updatedAt = at;
    order.payment = 'in-store';
    order.updatedAt = at;
    order.history.push({ at, status: 'edited', by: 'system', note: 'Card hold ended: pay at the till' });
    await save(ctx, order);
    await bumpRev(ctx);
    return order;
  });
}

/** True once the shop has been told about the order (card orders: after the card was held). */
export function sentToShop(order: Order) {
  return order.history.some(h => h.status === 'requested');
}

/** Unpaid card orders worth asking Stripe about (not checked in the last `minAgeSec`). */
/** Card orders still open on Stripe and not asked about lately, the longest-unchecked first (never checked before all). */
export function cardOrdersToCheck(orders: Order[], now: Date, minAgeSec = 20) {
  const checked = (o: Order) => (o.card?.checkedAt ? Date.parse(o.card.checkedAt) : 0);
  return orders.filter(o => o.status === 'awaiting_payment' && o.card?.sessionId
    && (!o.card.checkedAt || now.getTime() - Date.parse(o.card.checkedAt) > minAgeSec * 1000))
    .sort((a, b) => checked(a) - checked(b));
}

// ---------------------------------------------------------------- staff

export type StaffAction =
  | { type: 'accept' }
  | { type: 'reject'; reason?: string }
  | { type: 'start-picking' }
  | { type: 'ready' }
  /** payAtTill: the held card couldn't be charged (or the customer prefers), so they pay at the till. */
  | { type: 'collected'; ageCheck?: 'id-checked' | 'removed'; payAtTill?: boolean }
  | { type: 'no-show' }
  | { type: 'line'; index: number; state: LineState; note?: string };

export type StaffActionError = 'not-found' | 'bad-action' | 'wrong-state' | 'age-check-required' | 'too-early' | 'bad-line' | 'capture-failed' | 'release-failed';

const NEXT: Record<string, { from: OrderStatus[]; to: OrderStatus }> = {
  accept: { from: ['requested'], to: 'accepted' },
  reject: { from: ['requested', 'accepted', 'picking'], to: 'rejected' },
  'start-picking': { from: ['accepted'], to: 'picking' },
  ready: { from: ['accepted', 'picking'], to: 'ready' },
  collected: { from: ['ready'], to: 'collected' },
  'no-show': { from: ['ready'], to: 'no_show' },
};

const ACTIVE_LINE = (l: OrderLine) => l.state !== 'unavailable' && l.state !== 'removed';

function totals(order: Order) {
  const active = order.lines.filter(ACTIVE_LINE);
  order.itemsPence = active.reduce((s, l) => s + l.linePence, 0);
  order.itemCount = active.reduce((s, l) => s + l.qty, 0);
  order.totalPence = order.itemsPence + (order.itemsPence > 0 ? order.feePence ?? 0 : 0);
}

/** The fee as charged now: nothing when nothing is left to hand over. */
export function feeNow(order: Order) {
  const items = order.itemsPence ?? order.totalPence;
  return items > 0 ? order.feePence ?? 0 : 0;
}

/** 18+ lines that will still be handed over (not unavailable or already removed). */
export function activeAgeLines(order: Order) {
  return order.lines.filter(l => ACTIVE_LINE(l) && l.ageRestriction);
}

async function finish(ctx: CollectContext, order: Order, to: OrderStatus, by: HistoryEntry['by'], note?: string) {
  const at = ctx.now().toISOString();
  order.status = to;
  order.updatedAt = at;
  order.history.push({ at, status: to, by, ...(note ? { note } : {}) });
  // A cancelled, rejected or unpaid order gives its place back (the slot is still in the future).
  if ((to === 'cancelled' || to === 'rejected' || to === 'expired') && order.place !== undefined) {
    await ctx.store.del(keys(ctx).place(order.slot.start, order.place));
  }
  await save(ctx, order);
  await bumpRev(ctx);
  return order;
}

export async function staffAction(ctx: CollectContext, code: string, action: StaffAction):
  Promise<{ ok: true; order: Order; changed: OrderStatus | 'edited' } | { ok: false; error: StaffActionError; order?: Order; message?: string }> {
  const existing = await getOrder(ctx, code);
  if (!existing) return { ok: false, error: 'not-found' };
  return withLock(ctx, existing.code, async () => {
    const order = (await getOrder(ctx, existing.code))!;
    if (action.type === 'line') {
      if (!['accepted', 'picking', 'ready'].includes(order.status)) return { ok: false, error: 'wrong-state', order };
      const line = order.lines[action.index];
      if (!line || !['pending', 'picked', 'unavailable', 'substituted'].includes(action.state)) return { ok: false, error: 'bad-line', order };
      line.state = action.state;
      const note = String(action.note ?? '').trim().slice(0, 120);
      if (note) line.staffNote = note; else delete line.staffNote;
      totals(order);
      const at = ctx.now().toISOString();
      order.updatedAt = at;
      if (action.state === 'unavailable' || action.state === 'substituted') {
        order.history.push({ at, status: 'edited', by: 'staff', note: `${line.name}: ${action.state === 'unavailable' ? 'not available' : `substituted${note ? ` (${note})` : ''}`}` });
      }
      await save(ctx, order);
      await bumpRev(ctx);
      return { ok: true, order, changed: 'edited' };
    }
    const rule = NEXT[action.type];
    if (!rule) return { ok: false, error: 'bad-action', order };
    if (!rule.from.includes(order.status)) return { ok: false, error: 'wrong-state', order };
    if (action.type === 'no-show' && ctx.now().getTime() < holdUntil(order.slot.day, ctx.hours, ctx.config.specialHours).getTime()) {
      return { ok: false, error: 'too-early', order };
    }
    let note: string | undefined;
    if (action.type === 'reject') {
      note = String(action.reason ?? '').trim().slice(0, 200) || undefined;
      if (note) order.rejectReason = note;
    }
    if (action.type === 'collected' && activeAgeLines(order).length) {
      // Challenge 25 at the counter for whoever collects. No ID: the 18+ lines are not sold.
      if (action.ageCheck !== 'id-checked' && action.ageCheck !== 'removed') return { ok: false, error: 'age-check-required', order };
      order.ageCheck = { at: ctx.now().toISOString(), result: action.ageCheck };
      if (action.ageCheck === 'removed') {
        for (const l of activeAgeLines(order)) l.state = 'removed';
        totals(order);
        note = '18+ items removed: no ID at collection (refusal recorded)';
      } else {
        note = 'ID checked for 18+ items (Challenge 25)';
      }
    }
    if (action.type === 'ready' || action.type === 'collected') {
      for (const l of order.lines) if (l.state === 'pending') l.state = 'picked';
    }
    if (action.type === 'collected' && order.card?.status === 'authorised') {
      // The money is taken now, for what is handed over (18+ items refused at the counter are off).
      const card = order.card;
      if (action.payAtTill) {
        const released = await releaseHold(ctx, order);
        if (released.capturedPence) {
          // Never charge twice: the card already paid, so the till takes nothing.
          note = [note, `Card already charged ${formatPence(released.capturedPence)}: nothing to pay at the till`].filter(Boolean).join('. ');
        } else if (!released.ok) {
          // Stripe couldn't say whether the hold is gone, so the card may still be charged (say an
          // earlier charge went through but its answer was lost). Change nothing: try again shortly.
          return { ok: false, error: 'release-failed', order: (await getOrder(ctx, existing.code))!, message: card.error ?? 'Stripe could not be reached' };
        } else {
          order.payment = 'in-store';
          note = [note, 'Card hold released: paid at the till'].filter(Boolean).join('. ');
        }
      } else if (order.totalPence <= 0) {
        await releaseHold(ctx, order);
      } else {
        if (!ctx.gateway) return { ok: false, error: 'capture-failed', order: (await getOrder(ctx, existing.code))!, message: 'Card payments are not set up on this site' };
        const amount = Math.min(order.totalPence, card.authorisedPence || order.totalPence);
        const result = await ctx.gateway.capture(order, amount);
        if (!result.ok) return { ok: false, error: 'capture-failed', order: (await getOrder(ctx, existing.code))!, message: result.error };
        card.status = 'captured';
        card.capturedPence = result.capturedPence;
        card.updatedAt = ctx.now().toISOString();
        delete card.error;
        note = [note, `Card charged ${formatPence(result.capturedPence)}`].filter(Boolean).join('. ');
      }
    }
    if ((action.type === 'reject' || action.type === 'no-show') && order.card?.status === 'authorised') await releaseHold(ctx, order);
    return { ok: true, order: await finish(ctx, order, rule.to, 'staff', note), changed: rule.to };
  });
}

// ---------------------------------------------------------------- Stripe key check

/** The last check of what the Stripe key may do (see stripe.ts checkStripeKey), for the set-up panel. */
export async function readKeyCheck(ctx: CollectContext): Promise<KeyCheck | null> {
  const raw = await ctx.store.get(keys(ctx).stripeKeyCheck);
  try {
    return raw ? (JSON.parse(raw) as KeyCheck) : null;
  } catch {
    return null;
  }
}

export async function saveKeyCheck(ctx: CollectContext, check: KeyCheck) {
  await ctx.store.set(keys(ctx).stripeKeyCheck, JSON.stringify(check), { ex: 30 * DAY });
}

// ---------------------------------------------------------------- staff phone alerts (Web Push)

const MAX_PUSH_DEVICES = 10;
const PUSH_LOCK = 'push-subs';

/** Phones and tablets that asked for new-order alerts, oldest first. */
export async function listPushSubscriptions(ctx: CollectContext): Promise<PushSubscription[]> {
  const raw = await ctx.store.get(keys(ctx).pushSubs);
  try {
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Adds (or refreshes) one device. The oldest drop off past ten, so the list can't grow forever. */
export async function savePushSubscription(ctx: CollectContext, sub: PushSubscription) {
  return withLock(ctx, PUSH_LOCK, async () => {
    const list = (await listPushSubscriptions(ctx)).filter(s => s.endpoint !== sub.endpoint);
    list.push({ ...sub, addedAt: ctx.now().toISOString() });
    const kept = list.slice(-MAX_PUSH_DEVICES);
    await ctx.store.set(keys(ctx).pushSubs, JSON.stringify(kept));
    return kept;
  });
}

export async function removePushSubscriptions(ctx: CollectContext, endpoints: string[]) {
  if (!endpoints.length) return listPushSubscriptions(ctx);
  return withLock(ctx, PUSH_LOCK, async () => {
    const list = (await listPushSubscriptions(ctx)).filter(s => !endpoints.includes(s.endpoint));
    await ctx.store.set(keys(ctx).pushSubs, JSON.stringify(list));
    return list;
  });
}

export async function recordNotifications(ctx: CollectContext, code: string, entries: NotificationEntry[]) {
  if (!entries.length) return;
  await withLock(ctx, code, async () => {
    const order = await getOrder(ctx, code);
    if (!order) return;
    order.notifications = [...order.notifications, ...entries].slice(-40);
    await save(ctx, order);
    await bumpRev(ctx);
  });
}

export async function checkStaffPin(ctx: CollectContext, pin: string, expected: string, ip: string, safeEqual: (a: string, b: string) => boolean) {
  // Reserve the attempt atomically before comparing, so a parallel burst still gets only five guesses.
  const failKey = keys(ctx).staffFail(ip);
  const attempt = await ctx.store.incr(failKey, 15 * 60);
  if (attempt > 5) return { ok: false, locked: true };
  if (expected && safeEqual(String(pin ?? ''), expected)) {
    await ctx.store.del(failKey);
    return { ok: true, locked: false };
  }
  return { ok: false, locked: attempt >= 5 };
}

// ---------------------------------------------------------------- views

/** What the customer's order page may show: no token, no full mobile, no staff log. */
export function customerView(order: Order, now: Date, hours: WeekHours, special?: Record<string, DayHours | null>) {
  const firstName = order.customer.name.split(' ')[0];
  return {
    code: order.code, status: order.status, test: order.test,
    createdAt: order.createdAt, updatedAt: order.updatedAt,
    slot: order.slot, holdUntil: holdUntil(order.slot.day, hours, special).toISOString(),
    firstName,
    mobileEnding: order.customer.mobile.slice(-3),
    lines: order.lines.map(l => ({
      sku: l.sku, name: l.name, packSize: l.packSize, qty: l.qty, pricePence: l.pricePence, linePence: l.linePence,
      ageRestriction: l.ageRestriction, substitute: l.substitute, state: l.state, ...(l.staffNote ? { staffNote: l.staffNote } : {}),
    })),
    totalPence: order.totalPence, originalTotalPence: order.originalTotalPence, itemCount: order.itemCount,
    itemsPence: order.itemsPence ?? order.totalPence, feePence: feeNow(order),
    payment: order.payment, ageRestricted: order.lines.some(l => l.ageRestriction),
    card: order.card ? {
      status: order.card.status, mode: order.card.mode, authorisedPence: order.card.authorisedPence, capturedPence: order.card.capturedPence,
      problem: order.status === 'awaiting_payment' && order.card.error ? 'start-failed' as const : null,
    } : null,
    canCancel: CUSTOMER_CANCEL_FROM.includes(order.status),
    rejectReason: order.rejectReason ?? null,
    history: order.history.filter(h => h.status !== 'edited').map(h => ({ at: h.at, status: h.status })),
    now: now.toISOString(),
  };
}
export type CustomerOrderView = ReturnType<typeof customerView>;

/** Everything staff need, minus the customer's access token. */
const pictureMaps = new WeakMap<CollectCatalogue, Map<string, string>>();
/** The product picture for each item code, so the pick list shows what to look for on the shelf. */
function pictureOf(catalogue: CollectCatalogue | undefined, sku: string): string | undefined {
  if (!catalogue) return undefined;
  let map = pictureMaps.get(catalogue);
  if (!map) {
    map = new Map(catalogue.items.filter(i => i.image).map(i => [i.sku, i.image as string]));
    pictureMaps.set(catalogue, map);
  }
  return map.get(sku);
}

export function staffView(order: Order, hours: WeekHours, special?: Record<string, DayHours | null>, catalogue?: CollectCatalogue) {
  const { token: _token, ...rest } = order;
  void _token;
  const card = order.card ? { ...order.card, checkoutUrl: null } : undefined;
  const lines = order.lines.map(l => {
    const image = pictureOf(catalogue, l.sku);
    return image ? { ...l, image } : l;
  });
  return { ...rest, lines, card, itemsPence: order.itemsPence ?? order.totalPence, feePence: feeNow(order), holdUntil: holdUntil(order.slot.day, hours, special).toISOString() };
}
export type StaffOrderView = ReturnType<typeof staffView>;
