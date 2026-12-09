// Click & collect API. One catch-all route on purpose: when no Redis is connected, the demo
// keeps orders in this function's memory, so every call has to land in the same function.
// Everything answers 404 while COLLECT_MODE is off (the default on the live site).
//
// Customers (behind the preview password when one applies)
//   GET  catalogue                     sample price list, categories, limits
//   GET  slots?alcohol=1               collection times (18+ baskets: licensed hours)
//   POST orders                        place an order (pay in store)
//   GET  orders/CODE?t=TOKEN           the customer's order page
//   POST orders/CODE/cancel  {token}   cancel while not yet packed
//   POST unlock              (form)    the preview password
// Staff (cookie from the PIN)
//   POST admin/login {pin} · admin/logout
//   GET  admin/orders?since=REV        board data; "unchanged" when nothing moved
//   GET  admin/orders/CODE             one order with ready-made WhatsApp texts
//   POST admin/orders/CODE {type,...}  accept, reject, start-picking, ready, collected, no-show, line
//   POST admin/settings {paused}       pause or resume new orders
//   POST admin/test {channel,to}       send a test email or WhatsApp now
//   GET  admin/preview/CODE?kind=…     the order email as HTML, for a look without sending (CODE=SAMPLE: made-up order)
import { after, NextResponse, type NextRequest } from 'next/server';
import { collectRuntime, notifyDeps, setupStatus, type CollectRuntime } from '@/lib/collect/runtime';
import { collectMode } from '@/lib/collect/mode';
import {
  createOrder, getOrder, listOrders, latestOrder, currentRev, getSettings, setPaused, availableSlots, tokenMatches, cancelByCustomer,
  staffAction, recordNotifications, checkStaffPin, customerView, staffView, rateLimit, normaliseOrderCode,
  type CreateOrderError, type Order, type StaffAction, type LineState,
} from '@/lib/collect/service';
import {
  STAFF_COOKIE, GATE_COOKIE, STAFF_SESSION_HOURS, GATE_DAYS, signSession, verifySession, signGate, verifyGate, checkGatePassword, safeEqual,
} from '@/lib/collect/auth';
import { publicItems } from '@/lib/collect/catalogue';
import { priceBasket } from '@/lib/collect/basket';
import { nextSlot } from '@/lib/collect/slots';
import { notifyOrder, type NotifyEvent } from '@/lib/collect/notify';
import { renderOrderEmail, renderWhatsApp, waLink, type EmailKind } from '@/lib/collect/notify/render';
import { sendEmail, sendWhatsApp } from '@/lib/collect/notify/send';
import { normaliseEmail, normaliseUkMobile } from '@/lib/wheel/contact';
import { categories as shopCategories, shop } from '@/lib/shop';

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
  'rate-limited': 429, paused: 503, 'in-progress': 409, 'slot-full': 409, 'slot-unavailable': 409,
};

/** Sends the messages for an order change after the response, and logs the outcome on the order. */
function notifyLater(rt: CollectRuntime, origin: string, event: NotifyEvent, order: Order) {
  after(async () => {
    try {
      const entries = await notifyOrder(event, order, notifyDeps(rt, origin));
      await recordNotifications(rt.ctx, order.code, entries);
    } catch (error) {
      console.error('[collect] notifications failed', order.code, event, error);
    }
  });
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
      return { type: 'collected', ...(body.ageCheck === 'id-checked' || body.ageCheck === 'removed' ? { ageCheck: body.ageCheck } : {}) };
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
    return json({
      ok: true, mode: rt.mode, test: ctx.ns !== 'live' || ctx.catalogue.fixture,
      version: ctx.catalogue.version, fixture: ctx.catalogue.fixture,
      categories: shopCategories.filter(cat => used.has(cat.id)).map(cat => ({ id: cat.id, title: cat.title, image: cat.image })),
      items, paused: (await getSettings(ctx)).paused,
      limits: { maxLines: ctx.config.maxLines, maxQtyPerLine: ctx.config.maxQtyPerLine },
      shop: shopInfo(),
    });
  }

  if (a === 'slots' && !b) {
    const hasAlcohol = req.nextUrl.searchParams.get('alcohol') === '1';
    return json({ ok: true, days: await availableSlots(ctx, { hasAlcohol }) });
  }

  if (a === 'orders' && b && !c) {
    const order = await getOrder(ctx, b);
    const token = req.nextUrl.searchParams.get('t') ?? '';
    if (!order || !tokenMatches(order, token)) return notFound();
    const shopAlert = rt.whatsapp ? null : waLink(rt.shopWhatsApp, renderWhatsApp(order, 'shop-new', notifyDeps(rt, req.nextUrl.origin).render));
    return json({ ok: true, order: customerView(order, ctx.now(), ctx.hours), shop: shopInfo(), shopWhatsAppLink: shopAlert });
  }

  if (a === 'admin') {
    if (!isStaff(req, rt)) return fail('signed-out', 401, { pinSet: Boolean(rt.staffPin), demoPin: rt.demoPin });

    if (b === 'orders' && !c) {
      const since = Number(req.nextUrl.searchParams.get('since') ?? -1);
      const rev = await currentRev(ctx);
      if (since === rev) return json({ ok: true, rev, unchanged: true });
      const [orders, settings] = await Promise.all([listOrders(ctx), getSettings(ctx)]);
      return json({ ok: true, rev, now: ctx.now().toISOString(), paused: settings.paused, setup: setupStatus(rt), orders: orders.map(o => staffView(o, ctx.hours)) });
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
        ok: true, order: staffView(order, ctx.hours),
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
      if (result.created) notifyLater(rt, req.nextUrl.origin, 'created', result.order);
      return json({ ok: true, created: result.created, code: result.order.code, token: result.order.token, order: customerView(result.order, ctx.now(), ctx.hours) }, result.created ? 201 : 200);
    }

    if (b && c === 'cancel') {
      const body = await readJson(req);
      if (!(await rateLimit(ctx, 'cancel', ip, 20, 600))) return fail('rate-limited', 429);
      const result = await cancelByCustomer(ctx, b, String(body.token ?? ''));
      if (!result.ok) {
        if (result.error === 'not-found') return notFound();
        return fail(result.error, 409, { order: customerView(result.order, ctx.now(), ctx.hours) });
      }
      notifyLater(rt, req.nextUrl.origin, 'cancelled', result.order);
      return json({ ok: true, order: customerView(result.order, ctx.now(), ctx.hours) });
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
      if (!result.ok) return fail(result.error, result.error === 'not-found' ? 404 : 409, result.order ? { order: staffView(result.order, ctx.hours) } : {});
      const event = STATUS_EVENTS[result.changed];
      if (event) notifyLater(rt, req.nextUrl.origin, event, result.order);
      return json({ ok: true, order: staffView(result.order, ctx.hours) });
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
