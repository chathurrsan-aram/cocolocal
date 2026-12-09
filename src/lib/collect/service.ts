// Click & collect orders on top of the site's small key-value store interface
// (Upstash Redis in production, an in-memory map in tests and the labelled demo).
// Every rule is decided here on the server: prices, limits, slots, 18+ checks and states.
import { randomBytes } from 'node:crypto';
import type { WheelStore } from '../wheel/store.ts';
import type { PickupConfig, WeekHours } from '../../data/collect/config.ts';
import { publicItems, type CollectCatalogue } from './catalogue.ts';
import { priceBasket, type BasketError, type PricedLine } from './basket.ts';
import { findBookableSlot, holdUntil, listSlots } from './slots.ts';
import { normaliseEmail, normaliseUkMobile } from '../wheel/contact.ts';

export type OrderStatus = 'requested' | 'accepted' | 'picking' | 'ready' | 'collected' | 'rejected' | 'cancelled' | 'no_show';
export type LineState = 'pending' | 'picked' | 'unavailable' | 'substituted' | 'removed';
export type OrderLine = PricedLine & { state: LineState; staffNote?: string };
export type HistoryEntry = { at: string; status: OrderStatus | 'edited'; by: 'customer' | 'staff' | 'system'; note?: string };
export type NotificationEntry = {
  at: string; channel: 'email' | 'whatsapp'; kind: string; to: string; ok: boolean;
  provider?: string; id?: string; error?: string; skipped?: boolean;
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
  payment: 'in-store';
  lines: OrderLine[];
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

const FINISHED: OrderStatus[] = ['collected', 'rejected', 'cancelled', 'no_show'];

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

async function withLock<T>(ctx: CollectContext, code: string, fn: () => Promise<T>): Promise<T> {
  const key = keys(ctx).lock(code);
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await ctx.store.set(key, '1', { nx: true, ex: 10 })) {
      try { return await fn(); } finally { await ctx.store.del(key); }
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
  | 'note-too-long' | 'age-confirmation-required' | 'slot-unavailable' | 'slot-full' | 'in-progress' | 'payment-unavailable';

export type CreateOrderResult = { ok: true; order: Order; created: boolean } | { ok: false; error: CreateOrderError; sku?: string };

const NAME_RE = /^[\p{L}\p{M}' .-]+$/u;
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
  if (input.payment && input.payment !== 'in-store') return { ok: false, error: 'payment-unavailable' };

  const basket = priceBasket(publicItems(ctx.catalogue), input.lines, { maxLines: ctx.config.maxLines });
  if (!basket.ok) return basket;
  if (basket.maxAge && input.ageConfirmed !== true) return { ok: false, error: 'age-confirmation-required' };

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
  const order: Order = {
    v: 1, code: '', token: randomBytes(24).toString('base64url'), ns: ctx.ns, test: ctx.ns !== 'live' || ctx.catalogue.fixture,
    status: 'requested', createdAt: at, updatedAt: at, slot,
    customer: { name, mobile, email, note: note || null, whatsappUpdates: input.whatsappUpdates !== false },
    ageConfirmed: Boolean(basket.maxAge && input.ageConfirmed), payment: 'in-store',
    lines, totalPence: basket.totalPence, originalTotalPence: basket.totalPence, itemCount: basket.itemCount,
    catalogueVersion: ctx.catalogue.version, fixture: ctx.catalogue.fixture,
    history: [{ at, status: 'requested', by: 'customer' }], notifications: [],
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

const CUSTOMER_CANCEL_FROM: OrderStatus[] = ['requested', 'accepted'];

export async function cancelByCustomer(ctx: CollectContext, code: string, token: string) {
  const order = await getOrder(ctx, code);
  if (!order || !tokenMatches(order, token)) return { ok: false as const, error: 'not-found' as const };
  return withLock(ctx, order.code, async () => {
    const fresh = (await getOrder(ctx, order.code))!;
    if (!CUSTOMER_CANCEL_FROM.includes(fresh.status)) return { ok: false as const, error: 'too-late' as const, order: fresh };
    const updated = await finish(ctx, fresh, 'cancelled', 'customer');
    return { ok: true as const, order: updated };
  });
}

// ---------------------------------------------------------------- staff

export type StaffAction =
  | { type: 'accept' }
  | { type: 'reject'; reason?: string }
  | { type: 'start-picking' }
  | { type: 'ready' }
  | { type: 'collected'; ageCheck?: 'id-checked' | 'removed' }
  | { type: 'no-show' }
  | { type: 'line'; index: number; state: LineState; note?: string };

export type StaffActionError = 'not-found' | 'bad-action' | 'wrong-state' | 'age-check-required' | 'too-early' | 'bad-line';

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
  order.totalPence = active.reduce((s, l) => s + l.linePence, 0);
  order.itemCount = active.reduce((s, l) => s + l.qty, 0);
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
  // A cancelled or rejected order gives its place back (the slot is still in the future).
  if ((to === 'cancelled' || to === 'rejected') && order.place !== undefined) {
    await ctx.store.del(keys(ctx).place(order.slot.start, order.place));
  }
  await save(ctx, order);
  await bumpRev(ctx);
  return order;
}

export async function staffAction(ctx: CollectContext, code: string, action: StaffAction):
  Promise<{ ok: true; order: Order; changed: OrderStatus | 'edited' } | { ok: false; error: StaffActionError; order?: Order }> {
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
    if (action.type === 'no-show' && ctx.now().getTime() < holdUntil(order.slot.day, ctx.hours).getTime()) {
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
    return { ok: true, order: await finish(ctx, order, rule.to, 'staff', note), changed: rule.to };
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
export function customerView(order: Order, now: Date, hours: WeekHours) {
  const firstName = order.customer.name.split(' ')[0];
  return {
    code: order.code, status: order.status, test: order.test,
    createdAt: order.createdAt, updatedAt: order.updatedAt,
    slot: order.slot, holdUntil: holdUntil(order.slot.day, hours).toISOString(),
    firstName,
    mobileEnding: order.customer.mobile.slice(-3),
    lines: order.lines.map(l => ({
      sku: l.sku, name: l.name, packSize: l.packSize, qty: l.qty, pricePence: l.pricePence, linePence: l.linePence,
      ageRestriction: l.ageRestriction, substitute: l.substitute, state: l.state, ...(l.staffNote ? { staffNote: l.staffNote } : {}),
    })),
    totalPence: order.totalPence, originalTotalPence: order.originalTotalPence, itemCount: order.itemCount,
    payment: order.payment, ageRestricted: order.lines.some(l => l.ageRestriction),
    canCancel: CUSTOMER_CANCEL_FROM.includes(order.status),
    rejectReason: order.rejectReason ?? null,
    history: order.history.filter(h => h.status !== 'edited').map(h => ({ at: h.at, status: h.status })),
    now: now.toISOString(),
  };
}
export type CustomerOrderView = ReturnType<typeof customerView>;

/** Everything staff need, minus the customer's access token. */
export function staffView(order: Order, hours: WeekHours) {
  const { token: _token, ...rest } = order;
  void _token;
  return { ...rest, holdUntil: holdUntil(order.slot.day, hours).toISOString() };
}
export type StaffOrderView = ReturnType<typeof staffView>;
