// Click & collect API. One catch-all route on purpose: when no Redis is connected, the demo
// keeps orders in this function's memory, so every call has to land in the same function.
// Everything answers 404 while COLLECT_MODE is off (the default on the live site).
//
// Customers (behind the preview password when one applies)
//   GET  catalogue                     sample price list, categories, limits
//   GET  slots?alcohol=1               collection times (18+ baskets: licensed hours)
//   POST orders                        place an order (pay in store, or by card: answers with checkoutUrl)
//   GET  orders/CODE?t=TOKEN           the customer's order page (asks Stripe while a card payment is open)
//   POST orders/CODE/cancel  {token}   cancel while not yet packed
//   POST orders/CODE/pay     {token}   back to Stripe to finish paying (answers with checkoutUrl)
//   POST orders/CODE/pay-in-shop {token}  pay at the counter instead of by card
// Stripe
//   POST stripe/webhook                payment events (signed; the live site sets this up itself)
//   POST unlock              (form)    the preview password
// Staff (cookie from the PIN)
//   POST admin/login {pin} · admin/logout
//   GET  admin/orders?since=REV        board data; "unchanged" when nothing moved (&sweep=1: ask Stripe
//                                      about card payments still open first)
//   GET  admin/orders/CODE             one order with ready-made WhatsApp texts
//   POST admin/orders/CODE {type,...}  accept, reject, start-picking, ready, collected (takes the card
//                                      payment, or payAtTill), no-show, line
//   POST admin/settings {paused}       pause or resume new orders
//   POST admin/test {channel,to}       send a test email or WhatsApp now
//   GET  admin/push                    devices that get phone alerts (Web Push)
//   POST admin/push {subscription,label}  this device wants phone alerts · admin/push/remove {endpoint}
//   POST admin/push/test {endpoint?}   send a test phone alert (to one device, or all)
//   POST admin/stripe/check            what the Stripe key may do, asked without making a payment
//   GET  admin/preview/CODE?kind=…     the order email as HTML, for a look without sending (CODE=SAMPLE: made-up order)
import { after, NextResponse, type NextRequest } from 'next/server';
import { collectRuntime, notifyDeps, setupStatus, type CollectRuntime } from '@/lib/collect/runtime';
import { collectMode } from '@/lib/collect/mode';
import {
  createOrder, getOrder, listOrders, latestOrder, currentRev, getSettings, setPaused, availableSlots, tokenMatches, cancelByCustomer,
  staffAction, recordNotifications, checkStaffPin, customerView, staffView, rateLimit, normaliseOrderCode,
  attachCheckout, checkoutFailed, applyCardOutcome, payInShopInstead, cardOrdersToCheck, cardHoldEnded, sentToShop,
  listPushSubscriptions, savePushSubscription, removePushSubscriptions, readKeyCheck, saveKeyCheck,
  type CreateOrderError, type NotificationEntry, type Order, type StaffAction, type LineState,
} from '@/lib/collect/service';
import { cleanSubscription, sendPush, siteVapidKeys, type PushMessage, type PushSubscription } from '@/lib/collect/push';
import {
  createCheckout, getCheckout, expireCheckout, cancelPayment, checkoutOutcome, ensureWebhook, verifyStripeSignature, webhookStoreKey,
  checkStripeKey, type CheckoutLine, type CheckoutSession, type KeyCheck,
} from '@/lib/collect/stripe';
import { collectCategories } from '@/data/collect/categories';
import {
  STAFF_COOKIE, GATE_COOKIE, STAFF_SESSION_HOURS, GATE_DAYS, signSession, verifySession, signGate, verifyGate, checkGatePassword, safeEqual,
} from '@/lib/collect/auth';
import { publicItems } from '@/lib/collect/catalogue';
import { formatPence, priceBasket } from '@/lib/collect/basket';
import { nextSlot } from '@/lib/collect/slots';
import { dayLabel, londonDayKey } from '@/lib/collect/time';
import { notifyOrder, type NotifyEvent } from '@/lib/collect/notify';
import { renderOrderEmail, renderWhatsApp, waLink, type EmailKind } from '@/lib/collect/notify/render';
import { sendEmail, sendWhatsApp } from '@/lib/collect/notify/send';
import { normaliseEmail, normaliseUkMobile } from '@/lib/wheel/contact';
import { shop } from '@/lib/shop';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Params = { params: Promise<{ path?: string[] }> };

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: HEADERS });
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);
const notFound = () => fail('not-found', 404);

const clientIp = (req: NextRequest) =>
  (req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64);
/** Cross-site POSTs are refused: the Origin, when sent, must be this deployment. */
const sameOrigin = (req: NextRequest) => {
  const origin = req.headers.get('origin');
  return !origin || origin === req.nextUrl.origin;
};
const cookie = (maxAge: number) => ({ httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/', maxAge });

const isStaff = (req: NextRequest, rt: CollectRuntime) =>
  verifySession(req.cookies.get(STAFF_COOKIE)?.value, rt.ctx.secret, rt.ctx.now(), 'staff');
const gateOpen = (req: NextRequest, rt: CollectRuntime) =>
  !rt.gate.required || verifyGate(req.cookies.get(GATE_COOKIE)?.value, rt.ctx.secret, rt.ctx.now()) || isStaff(req, rt);

async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') ?? 0) > 32_000) return {};
  const body = await req.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

const ORDER_ERROR_STATUS: Partial<Record<CreateOrderError, number>> = {
  'rate-limited': 429, paused: 503, 'in-progress': 409, 'slot-full': 409, 'slot-unavailable': 409, 'payment-unavailable': 409,
  'card-not-for-vapes': 409,
};

/** Sends the messages for an order change after the response, and logs the outcome on the order. */
function notifyLater(rt: CollectRuntime, origin: string, event: NotifyEvent, order: Order) {
  after(async () => {
    try {
      const [entries, pushed] = await Promise.all([
        notifyOrder(event, order, notifyDeps(rt, origin)),
        event === 'created' || event === 'cancelled' ? pushToStaff(rt, staffAlert(event, order, rt.ctx.now())) : [],
      ]);
      await recordNotifications(rt.ctx, order.code, [...entries, ...pushed]);
    } catch (error) {
      console.error('[collect] notifications failed', order.code, event, error);
    }
  });
}

// ---------------------------------------------------------------- phone alerts (Web Push)

/** What the staff phone shows on its lock screen. First name only. */
function staffAlert(event: 'created' | 'cancelled', order: Order, now: Date): PushMessage {
  const first = order.customer.name.split(' ')[0];
  const when = `${dayLabel(order.slot.day, now)} ${order.slot.label}`;
  const base = { tag: `collect-${order.code}`, url: `/admin?order=${order.code}`, code: order.code };
  if (event === 'cancelled') {
    return { ...base, kind: 'shop-cancelled', title: `Order ${order.code} cancelled`, body: `${first} cancelled the order for ${when}. No need to pack it.` };
  }
  const pay = order.payment === 'card' ? 'card held' : 'pay in store';
  const age = order.lines.some(l => l.ageRestriction) ? ' · 18+' : '';
  return { ...base, kind: 'shop-new', title: `New order ${order.code}`, body: `${first} · ${when} · ${formatPence(order.totalPence)} · ${pay}${age}` };
}

/** Sends an alert to every staff device; forgets devices whose alerts were turned off. */
async function pushToStaff(rt: CollectRuntime, message: PushMessage, only?: PushSubscription[]): Promise<NotificationEntry[]> {
  const subs = only ?? await listPushSubscriptions(rt.ctx);
  if (!subs.length) return [];
  const keys = siteVapidKeys(rt.ctx.secret);
  const results = await Promise.all(subs.map(sub => sendPush(sub, message, { keys, subject: shop.url, now: rt.ctx.now() })));
  const gone = subs.filter((_, i) => results[i].gone).map(sub => sub.endpoint);
  if (gone.length) await removePushSubscriptions(rt.ctx, gone);
  const sent = results.filter(r => r.ok).length;
  const firstError = results.find(r => !r.ok)?.error;
  return [{
    at: rt.ctx.now().toISOString(), channel: 'push', kind: message.kind, to: `${subs.length} staff device${subs.length === 1 ? '' : 's'}`,
    ok: sent > 0, provider: 'web-push', ...(sent < subs.length && firstError ? { error: `${sent} of ${subs.length} sent. ${firstError}`.slice(0, 200) } : {}),
  }];
}

// ---------------------------------------------------------------- card payments

/** Stripe's shortest checkout is 30 minutes; a little over, so a slow clock never trips it. */
const CHECKOUT_MINUTES = 31;

/**
 * Where Stripe sends payment events. Only the live site gets a webhook: preview links sit behind
 * Vercel's login, which Stripe can't pass, so there the order page and the staff board ask
 * Stripe instead (they do on the live site too, so a lost event never loses an order).
 */
function webhookUrl(rt: CollectRuntime) {
  return rt.production ? `${rt.publicOrigin ?? shop.url}/api/collect/stripe/webhook` : null;
}

const WEBHOOK_RETRY_MS = 10 * 60_000;

function ensureWebhookLater(rt: CollectRuntime) {
  const url = webhookUrl(rt);
  const stripe = rt.stripe;
  if (!stripe || !url) return;
  const g = globalThis as unknown as { __cocoStripeWebhook?: string; __cocoStripeWebhookNext?: Record<string, number> };
  const key = `${stripe.mode}:${url}`;
  if (g.__cocoStripeWebhook === key) return;
  // After a failure (say the key may not manage webhooks) wait before asking Stripe again,
  // and never run two set-ups at once from this server.
  const next = (g.__cocoStripeWebhookNext ??= {});
  if (Date.now() < (next[key] ?? 0)) return;
  next[key] = Date.now() + WEBHOOK_RETRY_MS;
  after(async () => {
    // One set-up at a time across all of the site's servers, so Stripe never ends up with two endpoints.
    const lock = `${webhookStoreKey(stripe, url)}:lock`;
    if (!(await rt.ctx.store.set(lock, '1', { nx: true, ex: 60 }))) { next[key] = Date.now() + 60_000; return; }
    try {
      const { created } = await ensureWebhook(stripe, url, { get: k => rt.ctx.store.get(k), set: (k, v) => rt.ctx.store.set(k, v) });
      g.__cocoStripeWebhook = key;
      delete next[key];
      if (created) console.log('[collect] Stripe webhook created for', url);
    } catch (error) {
      console.error('[collect] Stripe webhook set-up failed, trying again in 10 minutes', error);
    } finally {
      await rt.ctx.store.del(lock).catch(() => undefined);
    }
  });
}

const KEY_CHECK_EVERY_MS = 6 * 3600_000;

/** Runs the Stripe key check (no payment, see stripe.ts) now and keeps the answer for the set-up panel. */
async function runKeyCheck(rt: CollectRuntime): Promise<KeyCheck | null> {
  if (!rt.stripe) return null;
  const check = await checkStripeKey(rt.stripe, rt.ctx.now());
  await saveKeyCheck(rt.ctx, check);
  // In the logs, so a missing permission shows up before a customer finds it. Never the key itself.
  console.log(`[collect] Stripe ${check.mode} key check: checkout ${check.checkout}, payments ${check.payments}, webhooks ${check.webhooks}`);
  return check;
}

/** When the staff board loads: check the key now and then (at most every 6 hours from each server). */
function keyCheckLater(rt: CollectRuntime) {
  const stripe = rt.stripe;
  if (!stripe) return;
  const g = globalThis as unknown as { __cocoStripeKeyCheck?: Record<string, number> };
  const next = (g.__cocoStripeKeyCheck ??= {});
  if (Date.now() < (next[stripe.mode] ?? 0)) return;
  next[stripe.mode] = Date.now() + KEY_CHECK_EVERY_MS;
  after(async () => {
    try {
      const last = await readKeyCheck(rt.ctx);
      if (last && last.mode === stripe.mode && Date.now() - Date.parse(last.at) < KEY_CHECK_EVERY_MS) return;
      await runKeyCheck(rt);
    } catch (error) {
      next[stripe.mode] = Date.now() + WEBHOOK_RETRY_MS;
      console.error('[collect] Stripe key check failed', error);
    }
  });
}

/** What goes on Stripe's checkout page: the items still on the order, then the collection fee. */
function checkoutLines(order: Order): CheckoutLine[] {
  const lines: CheckoutLine[] = order.lines
    .filter(l => l.state !== 'unavailable' && l.state !== 'removed')
    .map(l => ({ name: `${l.name} (${l.packSize})`, unitPence: l.pricePence, qty: l.qty }));
  if (lines.length && (order.feePence ?? 0) > 0) lines.push({ name: 'Collection fee', unitPence: order.feePence!, qty: 1 });
  return lines;
}

/** Opens a new Stripe checkout for an order waiting for card payment. */
async function startCheckout(rt: CollectRuntime, origin: string, order: Order): Promise<{ url: string } | { error: string }> {
  if (!rt.stripe || !order.card) return { error: 'Card payments are not set up' };
  const attempt = (order.card.attempt ?? 0) + 1;
  const back = `${rt.publicOrigin ?? origin}/collect/order/${order.code}?t=${encodeURIComponent(order.token)}`;
  try {
    const session = await createCheckout(rt.stripe, {
      code: order.code, ns: rt.ctx.ns, lines: checkoutLines(order), email: order.customer.email,
      successUrl: `${back}&paid=1&session={CHECKOUT_SESSION_ID}`, cancelUrl: `${back}&back=1`,
      expiresAt: new Date(rt.ctx.now().getTime() + CHECKOUT_MINUTES * 60e3), attempt,
    });
    if (!session.url) throw new Error('Stripe sent no checkout link');
    await attachCheckout(rt.ctx, order.code, { id: session.id, url: session.url, expiresAt: new Date(session.expires_at * 1000).toISOString(), attempt });
    ensureWebhookLater(rt);
    return { url: session.url };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Stripe could not be reached';
    console.error('[collect] checkout failed', order.code, message);
    await checkoutFailed(rt.ctx, order.code, message);
    return { error: message };
  }
}

/** Applies a Stripe checkout session to its order: paid (tell the shop), expired, or still open. */
async function applySession(rt: CollectRuntime, origin: string, session: CheckoutSession) {
  const code = normaliseOrderCode(session.metadata?.order ?? '');
  if (!code || session.metadata?.ns !== rt.ctx.ns) return null;
  const outcome = checkoutOutcome(session);
  const result = await applyCardOutcome(rt.ctx, code, { sessionId: session.id, ...outcome });
  if (result.changed === 'paid' && result.order) notifyLater(rt, origin, 'created', result.order);
  if (result.changed === 'duplicate' && outcome.paymentIntentId && rt.stripe) {
    // A second payment for an order that is already paid for (or now paid in the shop): give it back.
    await cancelPayment(rt.stripe, outcome.paymentIntentId, 'requested_by_customer', `cc-release-dup-${outcome.paymentIntentId}`)
      .catch(error => console.error('[collect] could not release a duplicate payment', code, error));
  }
  return result.order;
}

/** Asks Stripe about one of an order's checkouts. Stripe being down leaves the order as it is. */
async function syncCheckout(rt: CollectRuntime, origin: string, order: Order, sessionId = order.card?.sessionId ?? null) {
  if (!rt.stripe || !sessionId) return order;
  try {
    return (await applySession(rt, origin, await getCheckout(rt.stripe, sessionId))) ?? order;
  } catch (error) {
    console.error('[collect] checkout check failed', order.code, error);
    return order;
  }
}

/** Closes a checkout nobody should pay any more. If it was paid meanwhile, that payment is given back. */
async function closeCheckout(rt: CollectRuntime, origin: string, order: Order, sessionId: string | null) {
  if (!rt.stripe || !sessionId) return;
  try { await expireCheckout(rt.stripe, sessionId); }
  catch { await syncCheckout(rt, origin, order, sessionId); }
}

/** The checkout link for an order still waiting for card payment: the open one, or a new one. */
async function checkoutFor(rt: CollectRuntime, origin: string, order: Order): Promise<{ order: Order; url: string | null; error?: string }> {
  const card = order.card;
  if (order.status !== 'awaiting_payment' || !card || !rt.stripe) return { order, url: null };
  if (card.sessionId) {
    const synced = await syncCheckout(rt, origin, order);
    if (synced.status !== 'awaiting_payment') return { order: synced, url: null };
    const left = Date.parse(synced.card?.expiresAt ?? '') - rt.ctx.now().getTime();
    if (synced.card?.checkoutUrl && left > 5 * 60e3) return { order: synced, url: synced.card.checkoutUrl };
    // Nearly out of time: close the old checkout first, so the order can never be paid twice.
    try { await expireCheckout(rt.stripe, card.sessionId); }
    catch {
      const again = await syncCheckout(rt, origin, synced);
      if (again.status !== 'awaiting_payment') return { order: again, url: null };
    }
  }
  const started = await startCheckout(rt, origin, order);
  const fresh = (await getOrder(rt.ctx, order.code)) ?? order;
  return 'url' in started ? { order: fresh, url: started.url } : { order: fresh, url: null, error: started.error };
}

/** Card orders still open on Stripe, asked about from the staff board (at most a few per poll). */
async function sweepCardOrders(rt: CollectRuntime, origin: string) {
  const due = cardOrdersToCheck(await listOrders(rt.ctx), rt.ctx.now(), 20).slice(0, 6);
  await Promise.all(due.map(o => syncCheckout(rt, origin, o)));
}

function shopInfo() {
  return { name: shop.name, address: shop.address, phone: shop.phone, telephone: shop.telephone, directions: shop.directions, hours: shop.hours.map(h => ({ days: h.days, time: h.time })) };
}

/** A made-up order for test messages when there are no orders yet. */
function sampleOrder(rt: CollectRuntime): Order {
  const items = publicItems(rt.ctx.catalogue);
  const basket = priceBasket(items, [{ sku: items[0].sku, qty: 2 }, { sku: items[Math.min(4, items.length - 1)].sku, qty: 1 }]);
  const now = rt.ctx.now();
  const slot = nextSlot(now, { config: rt.ctx.config, hours: rt.ctx.hours }) ?? { start: now.toISOString(), end: now.toISOString(), day: now.toISOString().slice(0, 10), label: 'today' };
  const lines = basket.ok ? basket.lines.map(l => ({ ...l, state: 'pending' as const })) : [];
  const total = lines.reduce((s, l) => s + l.linePence, 0);
  return {
    v: 1, code: 'TEST', token: 'test', ns: rt.ctx.ns, test: true, status: 'requested', createdAt: now.toISOString(), updatedAt: now.toISOString(),
    slot: { start: slot.start, end: slot.end, day: slot.day, label: slot.label },
    customer: { name: 'Test Customer', mobile: rt.shopWhatsApp ?? '+447700900000', email: null, note: null, whatsappUpdates: false },
    ageConfirmed: false, payment: 'in-store', lines, totalPence: total, originalTotalPence: total,
    itemCount: lines.reduce((s, l) => s + l.qty, 0), catalogueVersion: rt.ctx.catalogue.version, fixture: true,
    history: [{ at: now.toISOString(), status: 'requested', by: 'system' }], notifications: [],
  };
}

const LINE_STATES: LineState[] = ['pending', 'picked', 'unavailable', 'substituted'];

function parseAction(body: Record<string, unknown>): StaffAction | null {
  switch (body.type) {
    case 'accept': case 'start-picking': case 'ready': case 'no-show': return { type: body.type };
    case 'reject': return { type: 'reject', reason: typeof body.reason === 'string' ? body.reason : undefined };
    case 'collected':
      return {
        type: 'collected', ...(body.ageCheck === 'id-checked' || body.ageCheck === 'removed' ? { ageCheck: body.ageCheck } : {}),
        ...(body.payAtTill === true ? { payAtTill: true } : {}),
      };
    case 'line': {
      const index = Number(body.index), state = body.state as LineState;
      if (!Number.isInteger(index) || index < 0 || !LINE_STATES.includes(state)) return null;
      return { type: 'line', index, state, ...(typeof body.note === 'string' ? { note: body.note } : {}) };
    }
    default: return null;
  }
}

const STATUS_EVENTS: Partial<Record<string, NotifyEvent>> = { accepted: 'accepted', ready: 'ready', rejected: 'rejected' };

// ---------------------------------------------------------------- handlers

async function handleGet(req: NextRequest, rt: CollectRuntime, path: string[]) {
  const { ctx } = rt;
  const [a, b, c] = path;

  // Browsing sits behind the preview password; an order page only needs its own secret link.
  if (a === 'catalogue' || a === 'slots') {
    if (!gateOpen(req, rt)) return fail('locked', 401);
    if (rt.mode === 'live' && !rt.live.ok) return fail('not-ready', 503);
  }

  if (a === 'catalogue' && !b) {
    const items = publicItems(ctx.catalogue);
    const used = new Set<string>(items.map(i => i.category));
    const payments = ctx.payments;
    const today = londonDayKey(ctx.now());
    return json({
      ok: true, mode: rt.mode, test: ctx.ns !== 'live' || ctx.catalogue.fixture,
      version: ctx.catalogue.version, fixture: ctx.catalogue.fixture,
      categories: collectCategories.filter(cat => used.has(cat.id)).map(cat => ({ id: cat.id, title: cat.title })),
      items, paused: (await getSettings(ctx)).paused,
      limits: { maxLines: ctx.config.maxLines, maxQtyPerLine: ctx.config.maxQtyPerLine },
      payments: {
        card: Boolean(payments?.card), cardTest: payments?.cardMode === 'test', vapesByCard: Boolean(payments?.vapesByCard),
        feePence: payments?.feePence ?? 0,
      },
      opensOn: ctx.config.firstDay && today < ctx.config.firstDay ? ctx.config.firstDay : null,
      shop: shopInfo(),
    });
  }

  if (a === 'slots' && !b) {
    const hasAlcohol = req.nextUrl.searchParams.get('alcohol') === '1';
    return json({ ok: true, days: await availableSlots(ctx, { hasAlcohol }) });
  }

  if (a === 'orders' && b && !c) {
    let order = await getOrder(ctx, b);
    const token = req.nextUrl.searchParams.get('t') ?? '';
    if (!order || !tokenMatches(order, token)) return notFound();
    if (order.status === 'awaiting_payment' && order.card?.sessionId) {
      // Back from Stripe, or still waiting: ask Stripe (at most every few seconds).
      const back = req.nextUrl.searchParams.get('session');
      const session = back && /^cs_[A-Za-z0-9_]{10,200}$/.test(back) ? back : null;
      const checked = Date.parse(order.card.checkedAt ?? '');
      if (session || !Number.isFinite(checked) || ctx.now().getTime() - checked > 6000) {
        order = await syncCheckout(rt, req.nextUrl.origin, order, session ?? order.card.sessionId);
      }
    }
    const shopAlert = rt.whatsapp || !sentToShop(order) ? null : waLink(rt.shopWhatsApp, renderWhatsApp(order, 'shop-new', notifyDeps(rt, req.nextUrl.origin).render));
    return json({ ok: true, order: customerView(order, ctx.now(), ctx.hours, ctx.config.specialHours), shop: shopInfo(), shopWhatsAppLink: shopAlert });
  }

  if (a === 'admin') {
    if (!isStaff(req, rt)) return fail('signed-out', 401, { pinSet: Boolean(rt.staffPin), demoPin: rt.demoPin });

    if (b === 'orders' && !c) {
      if (rt.stripe && req.nextUrl.searchParams.get('sweep') === '1') await sweepCardOrders(rt, req.nextUrl.origin);
      const since = Number(req.nextUrl.searchParams.get('since') ?? -1);
      const rev = await currentRev(ctx);
      if (since === rev) return json({ ok: true, rev, unchanged: true });
      const [orders, settings, keyCheck] = await Promise.all([listOrders(ctx), getSettings(ctx), rt.stripe ? readKeyCheck(ctx) : null]);
      ensureWebhookLater(rt);
      keyCheckLater(rt);
      // Card orders reach the board once the card is held; unpaid ones stay off it.
      const board = orders.filter(sentToShop);
      return json({
        ok: true, rev, now: ctx.now().toISOString(), paused: settings.paused, setup: setupStatus(rt),
        orders: board.map(o => staffView(o, ctx.hours, ctx.config.specialHours, ctx.catalogue)),
        awaitingPayment: orders.filter(o => o.status === 'awaiting_payment').length,
        keyCheck: keyCheck && rt.stripe && keyCheck.mode === rt.stripe.mode ? keyCheck : null,
      });
    }

    if (b === 'push' && !c) {
      const subs = await listPushSubscriptions(ctx);
      return json({
        ok: true, publicKey: siteVapidKeys(ctx.secret).publicKey,
        devices: subs.map(sub => ({ endpoint: sub.endpoint, label: sub.label ?? 'Device', addedAt: sub.addedAt ?? null })),
      });
    }

    if (b === 'orders' && c) {
      const order = await getOrder(ctx, c);
      if (!order) return notFound();
      const render = notifyDeps(rt, req.nextUrl.origin).render;
      const message = (kind: 'accepted' | 'ready' | 'rejected') => {
        const text = renderWhatsApp(order, kind, render);
        return { text, link: waLink(order.customer.mobile, text) };
      };
      const shopText = renderWhatsApp(order, 'shop-new', render);
      return json({
        ok: true, order: staffView(order, ctx.hours, ctx.config.specialHours, ctx.catalogue),
        whatsapp: { shop: { text: shopText, link: waLink(rt.shopWhatsApp, shopText) }, accepted: message('accepted'), ready: message('ready'), rejected: message('rejected') },
      });
    }

    if (b === 'preview' && c) {
      const order = c === 'SAMPLE' ? sampleOrder(rt) : await getOrder(ctx, c);
      if (!order) return notFound();
      const kinds: EmailKind[] = ['received', 'accepted', 'ready', 'rejected', 'cancelled', 'shop-new', 'test'];
      const kind = kinds.find(k => k === req.nextUrl.searchParams.get('kind')) ?? 'received';
      const { html } = renderOrderEmail(order, kind, notifyDeps(rt, req.nextUrl.origin).render);
      return new NextResponse(html, {
        headers: {
          ...HEADERS, 'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        },
      });
    }
  }
  return notFound();
}

async function handlePost(req: NextRequest, rt: CollectRuntime, path: string[]) {
  const { ctx } = rt;
  const [a, b, c] = path;
  const ip = clientIp(req);

  // The preview password arrives as a plain form post, so it works without JavaScript.
  if (a === 'unlock' && !b) {
    const back = (to: string) => NextResponse.redirect(new URL(to, req.url), 303);
    if (!sameOrigin(req)) return back('/collect/unlock?error=1');
    if (!rt.gate.required) return back('/collect');
    if (!(await rateLimit(ctx, 'unlock', ip, 10, 60))) return back('/collect/unlock?error=busy');
    const form = await req.formData().catch(() => null);
    if (!rt.gate.password || !checkGatePassword(String(form?.get('password') ?? ''), rt.gate.password)) return back('/collect/unlock?error=1');
    const res = back('/collect');
    res.cookies.set(GATE_COOKIE, signGate(ctx.secret, ctx.now()), cookie(GATE_DAYS * 86400));
    return res;
  }

  // Stripe's payment events: signed with the secret Stripe gave when the site made the webhook.
  if (a === 'stripe' && b === 'webhook' && !c) {
    const url = webhookUrl(rt);
    if (!rt.stripe || !url) return notFound();
    if (Number(req.headers.get('content-length') ?? 0) > 512_000) return fail('too-large', 413);
    const payload = await req.text();
    const saved = await ctx.store.get(webhookStoreKey(rt.stripe, url));
    const secret = saved ? String((JSON.parse(saved) as { secret?: string }).secret ?? '') : '';
    if (!verifyStripeSignature(payload, req.headers.get('stripe-signature'), secret ? [secret] : [], ctx.now())) return fail('bad-signature', 400);
    const event = JSON.parse(payload) as { type?: string; data?: { object?: { id?: string; metadata?: Record<string, string> | null } } };
    const object = event.data?.object;
    const code = normaliseOrderCode(object?.metadata?.order ?? '');
    if (!object?.id || !code || object.metadata?.ns !== ctx.ns) return json({ ok: true, ignored: true });
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') {
      const order = await getOrder(ctx, code);
      if (order) await syncCheckout(rt, req.nextUrl.origin, order, object.id);
    } else if (event.type === 'payment_intent.canceled') {
      await cardHoldEnded(ctx, code, object.id);
    }
    return json({ ok: true });
  }

  if (!sameOrigin(req)) return fail('forbidden', 403);

  if (a === 'orders') {
    if (!b) {
      if (!gateOpen(req, rt)) return fail('locked', 401);
      if (rt.mode === 'live' && !rt.live.ok) return fail('not-ready', 503);
      const body = await readJson(req);
      const result = await createOrder(ctx, {
        clientToken: typeof body.clientToken === 'string' ? body.clientToken : undefined,
        lines: body.lines, slotStart: String(body.slotStart ?? ''),
        name: String(body.name ?? ''), mobile: String(body.mobile ?? ''),
        email: typeof body.email === 'string' ? body.email : null, note: typeof body.note === 'string' ? body.note : null,
        ageConfirmed: body.ageConfirmed === true, whatsappUpdates: body.whatsappUpdates !== false,
        payment: typeof body.payment === 'string' ? body.payment : undefined, ip,
      });
      if (!result.ok) return fail(result.error, ORDER_ERROR_STATUS[result.error] ?? 400, result.sku ? { sku: result.sku } : {});
      let order = result.order;
      let checkoutUrl: string | null = null;
      if (order.status === 'awaiting_payment') {
        // A card order goes to Stripe first; the shop hears about it once the card is held.
        ({ order, url: checkoutUrl } = await checkoutFor(rt, req.nextUrl.origin, order));
      } else if (result.created) {
        notifyLater(rt, req.nextUrl.origin, 'created', order);
      }
      return json({
        ok: true, created: result.created, code: order.code, token: order.token, checkoutUrl,
        order: customerView(order, ctx.now(), ctx.hours, ctx.config.specialHours),
      }, result.created ? 201 : 200);
    }

    if (b && (c === 'pay' || c === 'pay-in-shop')) {
      const body = await readJson(req);
      if (!(await rateLimit(ctx, 'pay', ip, 30, 600))) return fail('rate-limited', 429);
      const token = String(body.token ?? '');
      const order = await getOrder(ctx, b);
      if (!order || !tokenMatches(order, token)) return notFound();
      const view = (o: Order) => customerView(o, ctx.now(), ctx.hours, ctx.config.specialHours);
      if (c === 'pay') {
        const result = await checkoutFor(rt, req.nextUrl.origin, order);
        if (!result.url && result.order.status === 'awaiting_payment') return fail('payment-unavailable', 503, { order: view(result.order) });
        return json({ ok: true, checkoutUrl: result.url, order: view(result.order) });
      }
      const result = await payInShopInstead(ctx, order.code, token);
      if (!result.ok) return result.error === 'not-found' ? notFound() : fail(result.error, 409, { order: view(result.order) });
      await closeCheckout(rt, req.nextUrl.origin, result.order, result.openCheckout);
      notifyLater(rt, req.nextUrl.origin, 'created', result.order);
      return json({ ok: true, order: view(result.order) });
    }

    if (b && c === 'cancel') {
      const body = await readJson(req);
      if (!(await rateLimit(ctx, 'cancel', ip, 20, 600))) return fail('rate-limited', 429);
      const result = await cancelByCustomer(ctx, b, String(body.token ?? ''));
      if (!result.ok) {
        if (result.error === 'not-found') return notFound();
        return fail(result.error, 409, { order: customerView(result.order, ctx.now(), ctx.hours, ctx.config.specialHours) });
      }
      await closeCheckout(rt, req.nextUrl.origin, result.order, result.openCheckout);
      if (!result.wasAwaitingPayment) notifyLater(rt, req.nextUrl.origin, 'cancelled', result.order);
      return json({ ok: true, order: customerView(result.order, ctx.now(), ctx.hours, ctx.config.specialHours) });
    }
    return notFound();
  }

  if (a === 'admin' && b === 'login') {
    if (!rt.staffPin) return fail('pin-not-set', 503);
    const body = await readJson(req);
    const check = await checkStaffPin(ctx, String(body.pin ?? '').trim(), rt.staffPin, ip, safeEqual);
    if (!check.ok) return fail(check.locked ? 'locked' : 'wrong-pin', check.locked ? 429 : 401);
    const res = json({ ok: true });
    res.cookies.set(STAFF_COOKIE, signSession(ctx.secret, ctx.now(), 'staff'), cookie(STAFF_SESSION_HOURS * 3600));
    // Signing in on the staff screen also opens the customer side of a password-protected demo.
    if (rt.gate.required) res.cookies.set(GATE_COOKIE, signGate(ctx.secret, ctx.now()), cookie(GATE_DAYS * 86400));
    return res;
  }

  if (a === 'admin' && b === 'logout') {
    const res = json({ ok: true });
    res.cookies.set(STAFF_COOKIE, '', cookie(0));
    return res;
  }

  if (a === 'admin') {
    if (!isStaff(req, rt)) return fail('signed-out', 401);
    const body = await readJson(req);

    if (b === 'orders' && c) {
      const action = parseAction(body);
      if (!action) return fail('bad-action', 400);
      const result = await staffAction(ctx, c, action);
      if (!result.ok) {
        return fail(result.error, result.error === 'not-found' ? 404 : 409, {
          ...(result.order ? { order: staffView(result.order, ctx.hours, ctx.config.specialHours, ctx.catalogue) } : {}),
          ...(result.message ? { message: result.message } : {}),
        });
      }
      const event = STATUS_EVENTS[result.changed];
      if (event) notifyLater(rt, req.nextUrl.origin, event, result.order);
      return json({ ok: true, order: staffView(result.order, ctx.hours, ctx.config.specialHours, ctx.catalogue) });
    }

    if (b === 'push') {
      if (!c) {
        const sub = cleanSubscription(body.subscription, body.label);
        if (!sub) return fail('bad-subscription', 400);
        if (!(await rateLimit(ctx, 'push-add', ip, 20, 600))) return fail('rate-limited', 429);
        // The browser swapped this device's push address (admin-sw.js): keep its name, drop the old one.
        const replaces = typeof body.replaces === 'string' && body.replaces !== sub.endpoint ? body.replaces : null;
        if (replaces) {
          const old = (await listPushSubscriptions(ctx)).find(s => s.endpoint === replaces);
          if (old?.label) sub.label = old.label;
          await removePushSubscriptions(ctx, [replaces]);
        }
        return json({ ok: true, devices: (await savePushSubscription(ctx, sub)).length });
      }
      if (c === 'remove') return json({ ok: true, devices: (await removePushSubscriptions(ctx, [String(body.endpoint ?? '')])).length });
      if (c === 'test') {
        if (!(await rateLimit(ctx, 'push-test', ip, 6, 60))) return fail('rate-limited', 429);
        const all = await listPushSubscriptions(ctx);
        const only = body.endpoint ? all.filter(sub => sub.endpoint === body.endpoint) : all;
        if (!only.length) return fail('no-devices', 404);
        const [entry] = await pushToStaff(rt, { kind: 'test', title: 'Test alert from Coco Local', body: 'New-order alerts are working on this device.', tag: 'collect-test', url: '/admin' }, only);
        return json({ ok: true, result: { ok: entry.ok, error: entry.error ?? null } });
      }
      return notFound();
    }

    if (b === 'stripe' && c === 'check') {
      if (!rt.stripe) return fail('card-not-set-up', 503);
      if (!(await rateLimit(ctx, 'stripe-check', ip, 6, 600))) return fail('rate-limited', 429);
      return json({ ok: true, keyCheck: await runKeyCheck(rt) });
    }

    if (b === 'settings' && !c) {
      if (typeof body.paused !== 'boolean') return fail('bad-request', 400);
      return json({ ok: true, ...(await setPaused(ctx, body.paused)) });
    }

    if (b === 'test' && !c) {
      if (!(await rateLimit(ctx, 'test', ip, 6, 60))) return fail('rate-limited', 429);
      const deps = notifyDeps(rt, req.nextUrl.origin);
      const latest = await latestOrder(ctx);
      const order = latest ?? sampleOrder(rt);
      if (body.channel === 'email') {
        if (!rt.email) return fail('email-not-set-up', 503);
        const to = normaliseEmail(String(body.to ?? ''));
        if (!to) return fail('invalid-email', 400);
        const msg = renderOrderEmail(order, 'test', deps.render);
        return json({ ok: true, result: await sendEmail(rt.email, { to, ...msg }) });
      }
      if (body.channel === 'whatsapp') {
        if (!rt.whatsapp) return fail('whatsapp-not-set-up', 503);
        const raw = String(body.to ?? '').trim();
        const to = raw ? normaliseUkMobile(raw) : rt.shopWhatsApp;
        if (!to) return fail('invalid-mobile', 400);
        return json({ ok: true, result: await sendWhatsApp(rt.whatsapp, to, renderWhatsApp(order, 'test', deps.render)) });
      }
      return fail('bad-request', 400);
    }
  }
  return notFound();
}

async function route(req: NextRequest, { params }: Params, method: 'GET' | 'POST') {
  const rt = collectRuntime();
  if (!rt) {
    // Off: the feature simply isn't there. On but missing storage or a secret: unavailable.
    return collectMode() === 'off' ? notFound() : fail('unavailable', 503);
  }
  const path = ((await params).path ?? []).map(p => p.slice(0, 40));
  if (path[1] && (path[0] === 'orders' || path[1] === 'orders' || path[1] === 'preview')) {
    const index = path[0] === 'orders' ? 1 : 2;
    if (path[index] && path[index] !== 'SAMPLE') {
      const code = normaliseOrderCode(path[index]);
      if (!code) return notFound();
      path[index] = code;
    }
  }
  try {
    return method === 'GET' ? await handleGet(req, rt, path) : await handlePost(req, rt, path);
  } catch (error) {
    console.error('[collect] request failed', method, path.join('/'), error);
    return fail('server-error', 500);
  }
}

export const GET = (req: NextRequest, ctx: Params) => route(req, ctx, 'GET');
export const POST = (req: NextRequest, ctx: Params) => route(req, ctx, 'POST');
