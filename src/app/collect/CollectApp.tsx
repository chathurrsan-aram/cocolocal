'use client';
// The customer side of click & collect: browse, basket, collection time, details, review.
// The basket lives in this browser (localStorage); the server re-prices and re-checks
// everything when the order is placed, so nothing here is trusted.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ShoppingBasket, Search, X, Plus, Minus, ChevronLeft, Clock, MapPin, Store, CreditCard, Banknote, Trash2, Info,
  ShieldCheck, ArrowRight, Check, LoaderCircle, Pause, Phone, CalendarClock, ChevronRight, Lock,
} from 'lucide-react';
import type { PublicItem } from '@/lib/collect/catalogue';
import { formatPence } from '@/lib/collect/basket';
import { normaliseEmail, normaliseUkMobile } from '@/lib/wheel/contact';
import { ItemPicture, CATEGORY_SHORT } from './ItemIcon';
import { BASKET_KEY, DETAILS_KEY, ORDERS_KEY } from './keys';

type ShopInfo = { name: string; address: string; phone: string; telephone: string; directions: string; hours: { days: string; time: string }[] };
type Category = { id: string; title: string };
type Payments = { card: boolean; cardTest: boolean; vapesByCard: boolean; feePence: number };
type Catalogue = {
  test: boolean; fixture: boolean; version: string; categories: Category[]; items: PublicItem[]; paused: boolean;
  limits: { maxLines: number; maxQtyPerLine: number }; shop: ShopInfo;
  payments?: Payments; opensOn?: string | null;
};
type PayChoice = 'card' | 'in-store';
type Slot = { start: string; end: string; day: string; label: string; full: boolean };
type SlotDay = { day: string; label: string; slots: Slot[]; closed?: boolean };
type Substitute = 'none' | 'similar';
type Line = { sku: string; qty: number; substitute: Substitute };
type Step = 'shop' | 'basket' | 'time' | 'details' | 'review';
type Details = { name: string; mobile: string; email: string; note: string; whatsappUpdates: boolean; ageConfirmed: boolean };
type FieldErrors = Partial<Record<keyof Details, string>>;

const STEPS: Step[] = ['shop', 'basket', 'time', 'details', 'review'];
const CHECKOUT: { step: Step; label: string }[] = [
  { step: 'basket', label: 'Basket' }, { step: 'time', label: 'Time' }, { step: 'details', label: 'Details' }, { step: 'review', label: 'Review' },
];
const NAME_RE = /^[\p{L}\p{M}' .-]+$/u;

const SERVER_ERRORS: Record<string, { message: string; step?: Step; field?: keyof Details }> = {
  'invalid-name': { message: 'Please enter your name using letters only.', step: 'details', field: 'name' },
  'invalid-mobile': { message: 'Please enter a UK mobile number, like 07700 900123.', step: 'details', field: 'mobile' },
  'invalid-email': { message: 'That email address doesn’t look right.', step: 'details', field: 'email' },
  'note-too-long': { message: 'Please keep the note under 300 characters.', step: 'details', field: 'note' },
  'age-confirmation-required': { message: 'Please confirm the person collecting is 18 or over, or remove the 18+ items.', step: 'details', field: 'ageConfirmed' },
  'slot-unavailable': { message: 'That collection time has just gone. Please pick another one.', step: 'time' },
  'slot-full': { message: 'That collection time has just filled up. Please pick another one.', step: 'time' },
  'unknown-item': { message: 'One item is no longer available, so we’ve taken it out of your basket.', step: 'basket' },
  'over-limit': { message: 'One item is over the limit per order. Please lower the quantity.', step: 'basket' },
  'bad-quantity': { message: 'Please check the quantities in your basket.', step: 'basket' },
  'too-many-lines': { message: 'That’s more different items than one order can hold.', step: 'basket' },
  empty: { message: 'Your basket is empty.', step: 'shop' },
  'payment-unavailable': { message: 'Card payments aren’t working right now. Please choose to pay in store, or try again in a minute.', step: 'details' },
  'card-not-for-vapes': { message: 'Baskets with vapes are paid in store for now, so please choose to pay when you collect.', step: 'details' },
  'not-ready': { message: 'Click & collect isn’t taking orders yet. Please try again later, or pop in.' },
  paused: { message: 'The shop has paused new orders for a little while. Please try again soon, or give us a call.' },
  'rate-limited': { message: 'That’s a lot of orders from one connection. Please wait a few minutes and try again.' },
};

/** "Sunday 27 December" for a London day key like 2026-12-27. */
function dayName(day: string) {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' });
}

const readStep = (): Step => {
  const h = window.location.hash.replace(/^#\/?/, '');
  return (STEPS as string[]).includes(h) ? (h as Step) : 'shop';
};

function newToken() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID().replace(/-/g, '');
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

function validate(d: Details, needsAge: boolean): FieldErrors {
  const e: FieldErrors = {};
  const name = d.name.trim();
  if (!name) e.name = 'Please enter your name.';
  else if (name.length > 60 || !NAME_RE.test(name)) e.name = 'Please use letters only (up to 60).';
  if (!d.mobile.trim()) e.mobile = 'Please enter your mobile number.';
  else if (!normaliseUkMobile(d.mobile)) e.mobile = 'Please enter a UK mobile number, like 07700 900123.';
  if (d.email.trim() && !normaliseEmail(d.email)) e.email = 'That email address doesn’t look right.';
  if (d.note.length > 300) e.note = 'Please keep the note under 300 characters.';
  if (needsAge && !d.ageConfirmed) e.ageConfirmed = 'Please confirm, or take the 18+ items out of your basket.';
  return e;
}

const FIELD_LABELS: Record<keyof Details, string> = {
  name: 'Name', mobile: 'Mobile', email: 'Email', note: 'Note for the shop', whatsappUpdates: 'WhatsApp updates', ageConfirmed: '18+ confirmation',
};

/** "30p" in sentences (prices in lists stay £0.30). */
const feeWords = (pence: number) => (pence < 100 ? `${pence}p` : formatPence(pence));

export default function CollectApp() {
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [restored, setRestored] = useState(false);
  const [step, setStep] = useState<Step>('shop');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [openSku, setOpenSku] = useState<string | null>(null);
  const [days, setDays] = useState<SlotDay[] | null>(null);
  const [slotsError, setSlotsError] = useState(false);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [details, setDetails] = useState<Details>({ name: '', mobile: '', email: '', note: '', whatsappUpdates: false, ageConfirmed: false });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [recent, setRecent] = useState<{ code: string; token: string } | null>(null);
  const [pay, setPay] = useState<PayChoice | null>(null);
  const clientToken = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // ------------------------------------------------------------ data
  useEffect(() => {
    let alive = true;
    fetch('/api/collect/catalogue', { cache: 'no-store' })
      .then(async res => {
        if (res.status === 401) { window.location.href = '/collect/unlock'; return; }
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok || !data.ok) { setLoadError(data.error === 'not-ready' ? 'not-ready' : 'error'); return; }
        setCat(data as Catalogue);
      })
      .catch(() => alive && setLoadError('network'));
    return () => { alive = false; };
  }, []);

  const bySku = useMemo(() => new Map((cat?.items ?? []).map(i => [i.sku, i])), [cat]);

  useEffect(() => {
    if (!cat || restored) return;
    try {
      const saved = JSON.parse(localStorage.getItem(BASKET_KEY) ?? 'null');
      if (Array.isArray(saved?.lines)) {
        setLines(saved.lines
          .filter((l: Line) => bySku.has(l?.sku))
          .map((l: Line) => ({ sku: l.sku, qty: Math.max(1, Math.min(Math.floor(Number(l.qty)) || 1, bySku.get(l.sku)!.maxPerOrder)), substitute: l.substitute === 'none' ? 'none' : 'similar' })));
      }
      const d = JSON.parse(localStorage.getItem(DETAILS_KEY) ?? 'null');
      if (d && typeof d === 'object') setDetails(prev => ({ ...prev, name: String(d.name ?? ''), mobile: String(d.mobile ?? ''), email: String(d.email ?? '') }));
      const orders = JSON.parse(localStorage.getItem(ORDERS_KEY) ?? '[]');
      const last = Array.isArray(orders) ? orders[0] : null;
      if (last?.code && last?.token && Date.now() - Number(last.at ?? 0) < 2 * 864e5) setRecent({ code: last.code, token: last.token });
    } catch { /* a broken saved basket just starts empty */ }
    setRestored(true);
  }, [cat, restored, bySku]);

  useEffect(() => {
    if (restored) localStorage.setItem(BASKET_KEY, JSON.stringify({ lines, at: Date.now() }));
  }, [lines, restored]);


  const priced = useMemo(() => lines.flatMap(line => {
    const item = bySku.get(line.sku);
    return item ? [{ line, item }] : [];
  }), [lines, bySku]);
  const total = priced.reduce((s, x) => s + x.item.pricePence * x.line.qty, 0);
  const count = priced.reduce((s, x) => s + x.line.qty, 0);
  const hasAlcohol = priced.some(x => x.item.ageRestriction === 18);
  const hasVape = priced.some(x => x.item.category === 'vapes');
  const paused = Boolean(cat?.paused);
  const opensOn = cat?.opensOn ?? null;
  const blocked = paused || Boolean(opensOn);
  const payments: Payments = cat?.payments ?? { card: false, cardTest: false, vapesByCard: false, feePence: 0 };
  const fee = total > 0 ? payments.feePence : 0;
  const grand = total + fee;
  const cardAllowed = payments.card && (!hasVape || payments.vapesByCard);
  const payment: PayChoice = cardAllowed && pay !== 'in-store' ? 'card' : 'in-store';
  // A changed basket, time, details or payment is a different order: a fresh token for the next submit.
  useEffect(() => { clientToken.current = null; }, [lines, slot, details, payment]);

  const loadSlots = useCallback(async () => {
    try {
      const res = await fetch(`/api/collect/slots${hasAlcohol ? '?alcohol=1' : ''}`, { cache: 'no-store' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
      setDays(data.days as SlotDay[]);
      setSlotsError(false);
    } catch {
      setSlotsError(true);
    }
  }, [hasAlcohol]);

  useEffect(() => { if (cat) void loadSlots(); }, [cat, loadSlots]);

  useEffect(() => {
    if (slot && days && !days.some(d => d.slots.some(s => s.start === slot.start && !s.full))) setSlot(null);
  }, [days, slot]);

  // ------------------------------------------------------------ navigation (hash steps, so Back works)
  const go = useCallback((next: Step, replace = false) => {
    const url = next === 'shop' ? window.location.pathname : `${window.location.pathname}#/${next}`;
    if (replace) window.history.replaceState(null, '', url); else window.history.pushState(null, '', url);
    setStep(next);
    setFormError(null);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const sync = () => setStep(readStep());
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
  }, []);

  useEffect(() => {
    if (!cat || !restored) return;
    if (step !== 'shop' && lines.length === 0) go('shop', true);
    else if ((step === 'details' || step === 'review') && !slot) go('time', true);
  }, [step, lines.length, slot, cat, restored, go]);

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    heading.current?.focus();
  }, [step]);

  // ------------------------------------------------------------ basket
  const setLine = useCallback((sku: string, qty: number, substitute?: Substitute) => {
    const item = bySku.get(sku);
    if (!item) return;
    setLines(prev => {
      const existing = prev.find(l => l.sku === sku);
      const clamped = Math.max(0, Math.min(qty, item.maxPerOrder));
      if (!clamped) return prev.filter(l => l.sku !== sku);
      if (existing) return prev.map(l => (l.sku === sku ? { ...l, qty: clamped, substitute: substitute ?? l.substitute } : l));
      if (prev.length >= (cat?.limits.maxLines ?? 30)) return prev;
      return [...prev, { sku, qty: clamped, substitute: substitute ?? 'similar' }];
    });
    const before = lines.find(l => l.sku === sku)?.qty ?? 0;
    const after = Math.max(0, Math.min(qty, item.maxPerOrder));
    setAnnounce(after === 0 ? `Removed ${item.name}` : after > before ? `${item.name}: ${after} in basket` : `${item.name}: ${after} in basket`);
  }, [bySku, cat, lines]);

  const qtyOf = (sku: string) => lines.find(l => l.sku === sku)?.qty ?? 0;

  // ------------------------------------------------------------ checkout
  const continueFromDetails = (e: FormEvent) => {
    e.preventDefault();
    const found = validate(details, hasAlcohol);
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError('Please check the details below.');
      requestAnimationFrame(() => document.getElementById('cc-error-summary')?.focus());
      return;
    }
    go('review');
  };

  const placeOrder = async () => {
    if (placing || !slot) return;
    setPlacing(true);
    setFormError(null);
    clientToken.current ??= newToken();
    try {
      const res = await fetch('/api/collect/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientToken: clientToken.current, lines, slotStart: slot.start,
          name: details.name, mobile: details.mobile, email: details.email || null, note: details.note || null,
          ageConfirmed: hasAlcohol ? details.ageConfirmed : false, whatsappUpdates: details.whatsappUpdates, payment,
        }),
      });
      if (res.status === 401) { window.location.href = '/collect/unlock'; return; }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        localStorage.removeItem(BASKET_KEY);
        localStorage.setItem(DETAILS_KEY, JSON.stringify({ name: details.name, mobile: details.mobile, email: details.email }));
        try {
          const orders = JSON.parse(localStorage.getItem(ORDERS_KEY) ?? '[]');
          const next = [{ code: data.code, token: data.token, at: Date.now() }, ...(Array.isArray(orders) ? orders : []).filter((o: { code: string }) => o.code !== data.code)].slice(0, 10);
          localStorage.setItem(ORDERS_KEY, JSON.stringify(next));
        } catch { /* the link in the URL still works */ }
        // Card orders go on to Stripe's secure page; the order page picks up from there.
        window.location.href = data.checkoutUrl || `/collect/order/${data.code}?t=${encodeURIComponent(data.token)}&new=1`;
        return;
      }
      if (data.error === 'in-progress') {
        setTimeout(() => { setPlacing(false); void placeOrder(); }, 1200);
        return;
      }
      const known = SERVER_ERRORS[data.error] ?? { message: 'Something went wrong placing your order. Please try again.' };
      if (data.error === 'unknown-item' && data.sku) setLines(prev => prev.filter(l => l.sku !== data.sku));
      if (known.step === 'time') { setSlot(null); void loadSlots(); }
      if (known.step && known.step !== step) go(known.step);
      if (known.field) setErrors({ [known.field]: known.message });
      setFormError(known.message);
      if (data.error === 'paused') setCat(c => (c ? { ...c, paused: true } : c));
      if (data.error === 'card-not-for-vapes' || data.error === 'payment-unavailable') setPay('in-store');
    } catch {
      setFormError('We couldn’t reach the shop. Check your connection and try again.');
    } finally {
      setPlacing(false);
    }
  };

  // ------------------------------------------------------------ render
  if (loadError) return <Shell><Problem kind={loadError} /></Shell>;
  if (!cat) return <Shell><Loading /></Shell>;

  const openItem = openSku ? bySku.get(openSku) ?? null : null;
  const inCheckout = step !== 'shop';
  const firstSlot = days?.flatMap(d => d.slots.filter(s => !s.full).map(s => ({ ...s, dayLabel: d.label })))[0] ?? null;

  return (
    <Shell
      header={
        <header className="cc-top">
          <div className="cc-top-in">
            <a className="cc-brand" href="/collect" onClick={e => { e.preventDefault(); go('shop'); }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/wheel/logo-640.png" alt="Coco Local" width={150} height={21} />
              <span>Click &amp; collect</span>
            </a>
            <button type="button" className="cc-basket-btn" onClick={() => go('basket')} disabled={!count}
              aria-label={count ? `Basket: ${count} item${count === 1 ? '' : 's'}, ${formatPence(total)}` : 'Basket is empty'}>
              <ShoppingBasket size={20} aria-hidden="true" />
              <span className="cc-basket-count">{count}</span>
              <span className="cc-basket-total">{formatPence(total)}</span>
            </button>
          </div>
          {cat.test && (
            <p className="cc-demo" role="note">
              {cat.fixture
                ? <><strong>Demo</strong> Sample items and prices. Nothing to pay. Orders go to the shop’s demo screen.</>
                : <><strong>Test site</strong> Real items and prices, but card payments are in test mode and nothing is charged.</>}
            </p>
          )}
        </header>
      }
      shop={cat.shop}
    >
      <p className="cc-sr" aria-live="polite">{announce}</p>

      {opensOn && !paused && (
        <div className="cc-banner cc-banner-info cc-banner-soon" role="status">
          <CalendarClock size={18} aria-hidden="true" />
          <span>Click &amp; collect opens on <strong>{dayName(opensOn)}</strong>. Have a look around: you can order from then.</span>
        </div>
      )}

      {paused && (
        <div className="cc-banner cc-banner-warn" role="status">
          <Pause size={18} aria-hidden="true" />
          <span>We’re not taking click &amp; collect orders right now. You can still browse, or call us on <a href={cat.shop.telephone}>{cat.shop.phone}</a>.</span>
        </div>
      )}

      {step === 'shop' && (
        <div className="cc-shop">
          <div className="cc-shop-main">
            {recent && (
              <a className="cc-banner cc-banner-info" href={`/collect/order/${recent.code}?t=${encodeURIComponent(recent.token)}`}>
                <Check size={18} aria-hidden="true" />
                <span>Your order <strong>{recent.code}</strong>: see how it’s going</span>
                <ArrowRight size={16} aria-hidden="true" className="cc-push" />
              </a>
            )}
            <section className="cc-hero" aria-labelledby="cc-title">
              <div className="cc-hero-text">
                <p className="cc-eyebrow">Click &amp; collect at 210 High Road</p>
                <h1 id="cc-title" ref={heading} tabIndex={-1}>Order now, <span>collect</span> from the counter</h1>
                <p>Pick your shopping, choose a time and we’ll have it bagged at the counter. {payments.card ? 'Pay online or in store' : 'Pay in store when you collect'}{payments.feePence ? `, with a ${feeWords(payments.feePence)} collection fee per order.` : '.'}</p>
                <p className="cc-hero-next">
                  <Clock size={18} aria-hidden="true" />
                  {opensOn ? <span>First collections: <strong>{dayName(opensOn)}</strong></span>
                    : firstSlot ? <span>Next collection: <strong>{firstSlot.dayLabel.toLowerCase() === 'today' ? 'today' : firstSlot.dayLabel}, {firstSlot.label}</strong></span>
                    : days ? <span>No collection times left today. Call us on <a href={cat.shop.telephone}>{cat.shop.phone}</a></span>
                    : <span>Loading collection times…</span>}
                </p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="cc-hero-img" src="/images/home/hero-shopfront-02-800.webp" width={800} height={600} alt="The Coco Local shopfront on High Road" />
            </section>

            <div className="cc-finder">
              <label className="cc-search">
                <Search size={18} aria-hidden="true" />
                <span className="cc-sr">Search the shop</span>
                <input type="search" placeholder={cat.fixture ? 'Search milk, bread, cat food…' : `Search ${cat.items.length.toLocaleString('en-GB')} products: Coke, Haribo, milk…`} value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" />
                {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"><X size={16} /></button>}
              </label>
              <div className="cc-chips" role="group" aria-label="Categories">
                {[{ id: 'all', label: 'Everything' }, ...cat.categories.map(c => ({ id: c.id, label: CATEGORY_SHORT[c.id] ?? c.title }))].map(c => (
                  <button key={c.id} type="button" className="cc-chip" aria-pressed={category === c.id} onClick={() => { setCategory(c.id); setQuery(''); }}>{c.label}</button>
                ))}
              </div>
            </div>

            <Catalogue items={cat.items} categories={cat.categories} query={query} category={category} sample={cat.fixture}
              qtyOf={qtyOf} onOpen={setOpenSku} onQty={setLine} disabled={paused}
              onCategory={id => { setCategory(id); setQuery(''); document.querySelector('.cc-finder')?.scrollIntoView({ block: 'start' }); }} />
          </div>

          <aside className="cc-side" aria-label="Your basket">
            <BasketSummary priced={priced} total={total} fee={fee} count={count} onQty={setLine}
              payNote={payments.card ? 'Pay online or in store' : 'Pay in store when you collect'}
              action={<button type="button" className="cc-btn cc-btn-primary cc-btn-block" disabled={!count || blocked} onClick={() => go('basket')}>{opensOn ? `Ordering opens ${dayName(opensOn).split(' ')[0]}` : 'Check out'} <ArrowRight size={18} aria-hidden="true" /></button>} />
          </aside>

          {count > 0 && (
            <div className="cc-bar">
              <button type="button" className="cc-btn cc-btn-primary cc-btn-block" onClick={() => go('basket')} disabled={blocked}>
                <ShoppingBasket size={20} aria-hidden="true" />
                <span>View basket</span>
                <span className="cc-bar-meta">{count} item{count === 1 ? '' : 's'} · {formatPence(total)}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {inCheckout && (
        <div className="cc-checkout">
          <div className="cc-checkout-head">
            <button type="button" className="cc-back" onClick={() => window.history.back()}><ChevronLeft size={18} aria-hidden="true" /> Back</button>
            <ol className="cc-steps" aria-label="Checkout steps">
              {CHECKOUT.map((s, i) => {
                const index = CHECKOUT.findIndex(c => c.step === step);
                return <li key={s.step} aria-current={s.step === step ? 'step' : undefined} data-done={i < index || undefined}><span>{i < index ? <Check size={12} aria-hidden="true" /> : i + 1}</span>{s.label}</li>;
              })}
            </ol>
          </div>

          {formError && step !== 'details' && <div className="cc-alert" role="alert"><Info size={18} aria-hidden="true" /><span>{formError}</span></div>}

          {step === 'basket' && (
            <section aria-labelledby="cc-step-title">
              <h1 id="cc-step-title" ref={heading} tabIndex={-1}>Your basket</h1>
              <ul className="cc-lines">
                {priced.map(({ line, item }) => (
                  <li key={line.sku} className="cc-line">
                    <ItemPicture item={item} size="sm" />
                    <div className="cc-line-text">
                      <p className="cc-line-name">{item.name}{item.ageRestriction ? <span className="cc-age">18+</span> : null}</p>
                      <p className="cc-line-meta">{item.packSize} · {formatPence(item.pricePence)} each</p>
                      <label className="cc-line-sub">
                        <span>If out of stock:</span>
                        <select value={line.substitute} onChange={e => setLine(line.sku, line.qty, e.target.value as Substitute)}>
                          <option value="similar">similar item is fine</option>
                          <option value="none">leave it out</option>
                        </select>
                      </label>
                    </div>
                    <div className="cc-line-end">
                      <strong>{formatPence(item.pricePence * line.qty)}</strong>
                      <Stepper qty={line.qty} max={item.maxPerOrder} label={item.name} onChange={q => setLine(line.sku, q)} />
                    </div>
                  </li>
                ))}
              </ul>
              <Totals count={count} items={total} fee={fee} sample={cat.fixture} />
              {hasAlcohol && <p className="cc-note"><ShieldCheck size={18} aria-hidden="true" /><span>Your basket has 18+ items. Whoever collects shows photo ID if they look under 25 (Challenge 25).</span></p>}
              <p className="cc-note cc-note-soft"><Banknote size={18} aria-hidden="true" /><span>{payments.card
                ? 'Pay now by card, or in store when you collect. Anything we can’t supply comes off what you pay.'
                : 'You pay in store when you collect, by card or cash. Anything we can’t supply comes off what you pay.'}</span></p>
              <div className="cc-actions">
                <button type="button" className="cc-btn cc-btn-primary cc-btn-block" onClick={() => go('time')} disabled={blocked}>Choose a collection time <ArrowRight size={18} aria-hidden="true" /></button>
                <button type="button" className="cc-btn cc-btn-ghost cc-btn-block" onClick={() => go('shop')}>Keep shopping</button>
              </div>
            </section>
          )}

          {step === 'time' && (
            <TimePicker days={days} error={slotsError} slot={slot} onPick={s => { setSlot(s); setFormError(null); }} onRetry={loadSlots}
              hasAlcohol={hasAlcohol} heading={heading}
              onContinue={() => go('details')} paused={blocked} />
          )}

          {step === 'details' && (
            <section aria-labelledby="cc-step-title">
              <h1 id="cc-step-title" ref={heading} tabIndex={-1}>Your details</h1>
              <p className="cc-lead">So we know whose order it is, and can reach you if something’s out of stock.</p>
              {formError && Object.keys(errors).length > 0 && (
                <div id="cc-error-summary" className="cc-alert" role="alert" tabIndex={-1}>
                  <Info size={18} aria-hidden="true" />
                  <div><p>{formError}</p><ul>{(Object.keys(errors) as (keyof Details)[]).map(k => <li key={k}><a href={`#cc-f-${k}`}>{FIELD_LABELS[k]}: {errors[k]}</a></li>)}</ul></div>
                </div>
              )}
              {formError && Object.keys(errors).length === 0 && <div className="cc-alert" role="alert"><Info size={18} aria-hidden="true" /><span>{formError}</span></div>}
              <form className="cc-form" onSubmit={continueFromDetails} noValidate>
                <Field id="name" label="Your name" error={errors.name}>
                  <input id="cc-f-name" value={details.name} autoComplete="name" maxLength={60} required
                    aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? 'cc-e-name' : undefined}
                    onChange={e => setDetails(d => ({ ...d, name: e.target.value }))} />
                </Field>
                <Field id="mobile" label="Mobile number" hint="We’ll only call if there’s a problem with your order." error={errors.mobile}>
                  <input id="cc-f-mobile" value={details.mobile} type="tel" inputMode="tel" autoComplete="tel" maxLength={20} required
                    aria-invalid={errors.mobile ? true : undefined} aria-describedby={errors.mobile ? 'cc-e-mobile cc-h-mobile' : 'cc-h-mobile'}
                    onChange={e => setDetails(d => ({ ...d, mobile: e.target.value }))} />
                </Field>
                <Field id="email" label="Email (optional)" hint="For your order confirmation and updates." error={errors.email}>
                  <input id="cc-f-email" value={details.email} type="email" inputMode="email" autoComplete="email" maxLength={254}
                    aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? 'cc-e-email cc-h-email' : 'cc-h-email'}
                    onChange={e => setDetails(d => ({ ...d, email: e.target.value }))} />
                </Field>
                <Field id="note" label="Note for the shop (optional)" hint={`${300 - details.note.length} characters left`} error={errors.note}>
                  <textarea id="cc-f-note" value={details.note} rows={3} maxLength={300}
                    aria-invalid={errors.note ? true : undefined} aria-describedby={errors.note ? 'cc-e-note cc-h-note' : 'cc-h-note'}
                    placeholder="For example: I’ll be a bit late, please keep it for me"
                    onChange={e => setDetails(d => ({ ...d, note: e.target.value }))} />
                </Field>
                <label className="cc-check">
                  <input type="checkbox" checked={details.whatsappUpdates} onChange={e => setDetails(d => ({ ...d, whatsappUpdates: e.target.checked }))} />
                  <span>Also send me updates on WhatsApp</span>
                </label>
                {hasAlcohol && (
                  <div className={`cc-check cc-check-age${errors.ageConfirmed ? ' is-error' : ''}`}>
                    <input id="cc-f-ageConfirmed" type="checkbox" checked={details.ageConfirmed}
                      aria-invalid={errors.ageConfirmed ? true : undefined} aria-describedby={errors.ageConfirmed ? 'cc-e-ageConfirmed' : undefined}
                      onChange={e => setDetails(d => ({ ...d, ageConfirmed: e.target.checked }))} />
                    <label htmlFor="cc-f-ageConfirmed">
                      <strong>The person collecting is 18 or over</strong>
                      <span>We follow Challenge 25: bring photo ID if you look under 25. Without it we keep the 18+ items back and you don’t pay for them.</span>
                    </label>
                    {errors.ageConfirmed && <p id="cc-e-ageConfirmed" className="cc-field-error">{errors.ageConfirmed}</p>}
                  </div>
                )}
                <fieldset className="cc-pay">
                  <legend>How you’ll pay</legend>
                  {payments.card && (
                    <label className={`cc-pay-option${payment === 'card' ? ' is-selected' : ''}${cardAllowed ? '' : ' is-disabled'}`}>
                      <input type="radio" name="payment" value="card" checked={payment === 'card'} disabled={!cardAllowed} onChange={() => setPay('card')} />
                      <CreditCard size={22} aria-hidden="true" />
                      <span>
                        <strong>Pay now by card</strong>
                        <span>{cardAllowed
                          ? 'Card, Apple Pay or Google Pay. We hold the amount and only take it when you collect, for what you take home.'
                          : 'Baskets with vapes are paid in store for now.'}</span>
                      </span>
                    </label>
                  )}
                  <label className={`cc-pay-option${payment === 'in-store' ? ' is-selected' : ''}`}>
                    <input type="radio" name="payment" value="in-store" checked={payment === 'in-store'} onChange={() => setPay('in-store')} />
                    <Store size={22} aria-hidden="true" />
                    <span><strong>Pay in store when you collect</strong><span>Card or cash at the till.</span></span>
                  </label>
                  {payments.feePence > 0 && <p className="cc-pay-fee">A {feeWords(payments.feePence)} collection fee is added to every order, however you pay.</p>}
                </fieldset>
                <button type="submit" className="cc-btn cc-btn-primary cc-btn-block">Review your order <ArrowRight size={18} aria-hidden="true" /></button>
                <p className="cc-fineprint">We use your details only for this order. <Link href="/collect/privacy">How we look after them</Link></p>
              </form>
            </section>
          )}

          {step === 'review' && slot && (
            <section aria-labelledby="cc-step-title">
              <h1 id="cc-step-title" ref={heading} tabIndex={-1}>Check and place your order</h1>
              <div className="cc-review-card cc-review-when">
                <Clock size={22} aria-hidden="true" />
                <div>
                  <p className="cc-review-label">Collect</p>
                  <p className="cc-review-big">{days?.find(d => d.day === slot.day)?.label ?? slot.day}, {slot.label}</p>
                  <p className="cc-review-small"><MapPin size={14} aria-hidden="true" /> {cat.shop.address}</p>
                </div>
                <button type="button" className="cc-link" onClick={() => go('time')}>Change</button>
              </div>
              <div className="cc-review-card">
                <div className="cc-review-row"><p className="cc-review-label">Items</p><button type="button" className="cc-link" onClick={() => go('basket')}>Change</button></div>
                <ul className="cc-review-items">
                  {priced.map(({ line, item }) => (
                    <li key={line.sku}><span>{line.qty} × {item.name}{item.ageRestriction ? ' (18+)' : ''}<small>{item.packSize}{line.substitute === 'similar' ? ' · similar item OK' : ' · leave out if none'}</small></span><strong>{formatPence(item.pricePence * line.qty)}</strong></li>
                  ))}
                </ul>
                <Totals items={total} fee={fee} sample={cat.fixture} />
              </div>
              <div className="cc-review-card">
                <div className="cc-review-row"><p className="cc-review-label">Your details</p><button type="button" className="cc-link" onClick={() => go('details')}>Change</button></div>
                <p>{details.name.trim()}<br />{details.mobile.trim()}{details.email.trim() ? <><br />{details.email.trim()}</> : null}</p>
                {!details.email.trim() && <p className="cc-review-small">No email given: you’ll see updates on the order page instead.</p>}
                {details.note.trim() && <p className="cc-review-small">Note: “{details.note.trim()}”</p>}
              </div>
              <div className="cc-review-card cc-review-pay">
                {payment === 'card' ? <CreditCard size={22} aria-hidden="true" /> : <Store size={22} aria-hidden="true" />}
                <div>
                  <div className="cc-review-row"><p className="cc-review-label">Payment</p><button type="button" className="cc-link" onClick={() => go('details')}>Change</button></div>
                  {payment === 'card'
                    ? <p>Pay now by card. {formatPence(grand)} is held on your card and only taken when you collect, for what you take home.</p>
                    : <p>Pay in store when you collect, by card or cash.</p>}
                </div>
              </div>
              {cat.fixture && <p className="cc-note cc-note-demo"><Info size={18} aria-hidden="true" /><span>This is a demo: the items and prices are samples and nothing is charged. The shop will see your order on its demo screen.</span></p>}
              {!cat.fixture && cat.test && payment === 'card' && payments.cardTest && (
                <p className="cc-note cc-note-demo"><Info size={18} aria-hidden="true" /><span>Test mode: pay with card number 4242 4242 4242 4242, any future expiry date and any 3-digit code. Nothing is charged.</span></p>
              )}
              <button type="button" className="cc-btn cc-btn-primary cc-btn-block cc-btn-big" onClick={placeOrder} disabled={placing || blocked} aria-busy={placing || undefined}>
                {placing
                  ? <><LoaderCircle size={20} className="cc-spin" aria-hidden="true" /> {payment === 'card' ? 'Opening secure payment…' : 'Placing your order…'}</>
                  : payment === 'card' ? <><Lock size={18} aria-hidden="true" /> Pay securely · {formatPence(grand)}</> : <>Place order · {formatPence(grand)}</>}
              </button>
              {payment === 'card' && <p className="cc-fineprint cc-fineprint-pay">You’ll pay on Stripe’s secure page, then come straight back here.</p>}
              <p className="cc-fineprint">By placing the order you agree we can use your details to prepare it and contact you about it. We keep them for 30 days.</p>
            </section>
          )}
        </div>
      )}

      {openItem && (
        <ItemSheet item={openItem} qty={qtyOf(openItem.sku)} substitute={lines.find(l => l.sku === openItem.sku)?.substitute ?? 'similar'}
          phone={cat.shop.phone} telephone={cat.shop.telephone}
          onClose={() => setOpenSku(null)} onSave={(q, s) => { setLine(openItem.sku, q, s); setOpenSku(null); }} disabled={paused} />
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- pieces

function Shell({ children, header, shop }: { children: ReactNode; header?: ReactNode; shop?: ShopInfo }) {
  return (
    <div className="cc-app">
      {header ?? (
        <header className="cc-top"><div className="cc-top-in"><a className="cc-brand" href="/collect">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/wheel/logo-640.png" alt="Coco Local" width={150} height={21} /><span>Click &amp; collect</span></a></div></header>
      )}
      <div className="cc-page">{children}</div>
      <footer className="cc-foot">
        <p><strong>Coco Local</strong> · {shop?.address ?? '210 High Road, South Benfleet, SS7 5LD'}</p>
        <p>{shop ? <a href={shop.telephone}><Phone size={14} aria-hidden="true" /> {shop.phone}</a> : null} <Link href="/">Back to the main site</Link></p>
      </footer>
    </div>
  );
}

function Loading() {
  return (
    <div className="cc-loading" role="status">
      <LoaderCircle size={28} className="cc-spin" aria-hidden="true" />
      <p>Opening the shop…</p>
    </div>
  );
}

function Problem({ kind }: { kind: string }) {
  const text = kind === 'not-ready'
    ? 'Click & collect isn’t open yet. Please pop in, or call us to check something is in stock.'
    : kind === 'network' ? 'We couldn’t reach the shop. Check your connection and try again.' : 'Something went wrong opening the shop. Please try again in a moment.';
  return (
    <div className="cc-problem" role="alert">
      <h1>Sorry about that</h1>
      <p>{text}</p>
      <div className="cc-actions">
        <button type="button" className="cc-btn cc-btn-primary" onClick={() => window.location.reload()}>Try again</button>
        <Link className="cc-btn cc-btn-ghost" href="/">Back to Coco Local</Link>
      </div>
    </div>
  );
}

function Stepper({ qty, max, label, onChange, disabled, min = 0 }: { qty: number; max: number; label: string; onChange: (q: number) => void; disabled?: boolean; min?: number }) {
  // The bin icon only shows when the next tap really removes the item.
  const removes = min === 0 && qty === 1;
  return (
    <div className="cc-stepper" role="group" aria-label={`${label}: quantity`}>
      <button type="button" onClick={() => onChange(qty - 1)} aria-label={removes ? `Remove ${label}` : `One fewer ${label}`} disabled={disabled || qty <= min}>
        {removes ? <Trash2 size={16} aria-hidden="true" /> : <Minus size={16} aria-hidden="true" />}
      </button>
      <span className="cc-stepper-qty">{qty}</span>
      <button type="button" onClick={() => onChange(qty + 1)} disabled={disabled || qty >= max} aria-label={qty >= max ? `${label}: limit of ${max} reached` : `One more ${label}`}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

const SECTION_PREVIEW = 8;
const PAGE = 48;

function Catalogue({ items, categories, query, category, sample, qtyOf, onOpen, onQty, onCategory, disabled }: {
  items: PublicItem[]; categories: Category[]; query: string; category: string; sample: boolean;
  qtyOf: (sku: string) => number; onOpen: (sku: string) => void; onQty: (sku: string, q: number) => void;
  onCategory: (id: string) => void; disabled: boolean;
}) {
  const [shown, setShown] = useState(PAGE);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  useEffect(() => { setShown(PAGE); }, [query, category]);
  const matches = useMemo(() => items.filter(i => (category === 'all' || i.category === category)
    && (!words.length || words.every(w => `${i.name} ${i.brand} ${i.packSize} ${CATEGORY_SHORT[i.category] ?? ''}`.toLowerCase().includes(w)))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [items, category, words.join(' ')]);
  if (!matches.length) {
    return (
      <div className="cc-empty">
        <Search size={28} aria-hidden="true" />
        <p>Nothing matches “{query}”.</p>
        <p className="cc-review-small">{sample ? 'This demo has a small sample range. In the shop there’s a lot more.' : 'Try another word, or call us: we may have it in the shop.'}</p>
      </div>
    );
  }
  const browsing = !words.length && category === 'all';
  const sections = browsing
    ? categories.map(c => ({ id: c.id, title: c.title, items: matches.filter(i => i.category === c.id) })).filter(s => s.items.length)
    : [{ id: 'results', title: words.length ? `${matches.length} result${matches.length === 1 ? '' : 's'}` : categories.find(c => c.id === category)?.title ?? CATEGORY_SHORT[category] ?? category, items: matches }];
  return (
    <>
      {sections.map(section => {
        const list = browsing ? section.items.slice(0, SECTION_PREVIEW) : section.items.slice(0, shown);
        return (
          <section key={section.id} className="cc-section" aria-labelledby={`cc-sec-${section.id}`}>
            <div className="cc-section-head">
              <h2 id={`cc-sec-${section.id}`}>{section.title}</h2>
              {browsing && section.items.length > SECTION_PREVIEW && (
                <button type="button" className="cc-see-all" onClick={() => onCategory(section.id)}>
                  See all {section.items.length} <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            <ul className="cc-grid">
              {list.map(item => {
                const qty = qtyOf(item.sku);
                return (
                  <li key={item.sku} className={`cc-tile${qty ? ' is-in' : ''}${item.image ? ' has-pic' : ''}`}>
                    <button type="button" className="cc-tile-main" onClick={() => onOpen(item.sku)} aria-label={`${item.name}, ${item.packSize}, ${formatPence(item.pricePence)}${item.ageRestriction ? ', 18+' : ''}. Details`}>
                      <ItemPicture item={item} />
                      {item.ageRestriction ? <span className="cc-age cc-age-float">18+</span> : null}
                      <span className="cc-tile-name">{item.name}</span>
                      <span className="cc-tile-pack">{item.packSize === 'Each' ? '' : item.packSize}</span>
                    </button>
                    <div className="cc-tile-foot">
                      <span className="cc-price">{formatPence(item.pricePence)}</span>
                      {qty
                        ? <Stepper qty={qty} max={item.maxPerOrder} label={item.name} onChange={n => onQty(item.sku, n)} disabled={disabled} />
                        : <button type="button" className="cc-add" onClick={() => onQty(item.sku, 1)} disabled={disabled} aria-label={`Add ${item.name}`}><Plus size={16} aria-hidden="true" /> Add</button>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {!browsing && section.items.length > shown && (
              <div className="cc-more">
                <button type="button" className="cc-btn cc-btn-ghost" onClick={() => setShown(n => n + PAGE * 2)}>
                  Show more ({section.items.length - shown} left)
                </button>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

function Totals({ count, items, fee, sample }: { count?: number; items: number; fee: number; sample?: boolean }) {
  return (
    <div className="cc-totals">
      <div className="cc-totals-row"><span>{count !== undefined ? `${count} item${count === 1 ? '' : 's'}` : 'Items'}</span><span>{formatPence(items)}</span></div>
      {fee > 0 && <div className="cc-totals-row"><span>Collection fee</span><span>{formatPence(fee)}</span></div>}
      <div className="cc-totals-row cc-totals-grand"><span>{sample ? 'Sample total' : 'Total'}</span><strong>{formatPence(items + fee)}</strong></div>
    </div>
  );
}

function BasketSummary({ priced, total, fee, count, onQty, action, payNote }: {
  priced: { line: Line; item: PublicItem }[]; total: number; fee: number; count: number; onQty: (sku: string, q: number) => void; action: ReactNode; payNote: string;
}) {
  return (
    <div className="cc-summary">
      <h2>Your basket</h2>
      {count === 0 ? (
        <p className="cc-summary-empty"><ShoppingBasket size={22} aria-hidden="true" /> Add a few things to get started.</p>
      ) : (
        <ul>
          {priced.map(({ line, item }) => (
            <li key={line.sku}>
              <ItemPicture item={item} size="xs" />
              <span className="cc-summary-name">{item.name}<small>{item.packSize}</small></span>
              <Stepper qty={line.qty} max={item.maxPerOrder} label={item.name} onChange={q => onQty(line.sku, q)} />
            </li>
          ))}
        </ul>
      )}
      {count > 0 ? <Totals count={count} items={total} fee={fee} /> : null}
      {action}
      <p className="cc-summary-pay"><Banknote size={16} aria-hidden="true" /> {payNote}</p>
    </div>
  );
}

function TimePicker({ days, error, slot, onPick, onRetry, onContinue, hasAlcohol, heading, paused }: {
  days: SlotDay[] | null; error: boolean; slot: Slot | null; onPick: (s: Slot) => void; onRetry: () => void; onContinue: () => void;
  hasAlcohol: boolean; heading: React.RefObject<HTMLHeadingElement | null>; paused: boolean;
}) {
  const open = (days ?? []).filter(d => d.slots.length && !d.closed);
  const [active, setActive] = useState<string | null>(null);
  const day = open.find(d => d.day === (active ?? slot?.day)) ?? open[0];
  return (
    <section aria-labelledby="cc-step-title">
      <h1 id="cc-step-title" ref={heading} tabIndex={-1}>When will you collect?</h1>
      <p className="cc-lead">Orders are ready about an hour after you place them. We hold them until closing on the day.{hasAlcohol ? ' Times with 18+ items follow our licensed hours.' : ''}</p>
      {error && <div className="cc-alert" role="alert"><Info size={18} aria-hidden="true" /><span>We couldn’t load collection times. <button type="button" className="cc-link" onClick={onRetry}>Try again</button></span></div>}
      {!days && !error && <div className="cc-loading" role="status"><LoaderCircle size={24} className="cc-spin" aria-hidden="true" /><p>Finding times…</p></div>}
      {days && !open.length && <div className="cc-empty"><Clock size={28} aria-hidden="true" /><p>There are no collection times left in the next few days. Please call us.</p></div>}
      {day && (
        <>
          <div className="cc-days" role="tablist" aria-label="Collection day">
            {open.map(d => (
              <button key={d.day} type="button" role="tab" aria-selected={d.day === day.day} className="cc-day" onClick={() => setActive(d.day)}>
                <span>{d.label}</span><small>{d.slots.filter(s => !s.full).length} times</small>
              </button>
            ))}
          </div>
          <div className="cc-slots" role="radiogroup" aria-label={`Times on ${day.label}`}>
            {day.slots.map(s => (
              <button key={s.start} type="button" role="radio" aria-checked={slot?.start === s.start} className="cc-slot" disabled={s.full} onClick={() => onPick(s)}>
                {slot?.start === s.start && <Check size={16} aria-hidden="true" />}
                {s.label}{s.full ? <small>Full</small> : null}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="cc-actions cc-actions-sticky">
        <button type="button" className="cc-btn cc-btn-primary cc-btn-block" disabled={!slot || paused} onClick={onContinue}>
          {slot ? <>Continue with {open.find(d => d.day === slot.day)?.label.toLowerCase() === 'today' ? 'today' : open.find(d => d.day === slot.day)?.label}, {slot.label}</> : 'Pick a time to continue'}
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className={`cc-field${error ? ' is-error' : ''}`}>
      <label htmlFor={`cc-f-${id}`}>{label}</label>
      {hint && <p id={`cc-h-${id}`} className="cc-hint">{hint}</p>}
      {children}
      {error && <p id={`cc-e-${id}`} className="cc-field-error">{error}</p>}
    </div>
  );
}

const STORAGE_LABEL = { ambient: 'Cupboard', chilled: 'Chilled', frozen: 'Frozen' } as const;

function ItemSheet({ item, qty, substitute, onClose, onSave, disabled, phone, telephone }: {
  item: PublicItem; qty: number; substitute: Substitute; onClose: () => void; onSave: (qty: number, s: Substitute) => void; disabled: boolean;
  phone: string; telephone: string;
}) {
  const [count, setCount] = useState(qty || 1);
  const [sub, setSub] = useState<Substitute>(substitute);
  const close = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('cc-locked');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('cc-locked');
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  const allergens = item.allergens;
  return (
    <div className="cc-sheet-backdrop" onClick={onClose}>
      <div className="cc-sheet" role="dialog" aria-modal="true" aria-labelledby="cc-sheet-title" onClick={e => e.stopPropagation()}>
        <button ref={close} type="button" className="cc-sheet-close" onClick={onClose} aria-label="Close"><X size={20} /></button>
        <div className={`cc-sheet-hero${item.image ? ' has-pic' : ''}`}><ItemPicture item={item} size="lg" /></div>
        <h2 id="cc-sheet-title">{item.name}</h2>
        <p className="cc-sheet-meta">{item.packSize === 'Each' ? '' : `${item.packSize} · `}{STORAGE_LABEL[item.storage]}{item.maxPerOrder < 10 ? ` · up to ${item.maxPerOrder} per order` : ''}</p>
        <p className="cc-sheet-price">{formatPence(item.pricePence)}</p>
        {item.ageRestriction ? (
          <p className="cc-note"><ShieldCheck size={18} aria-hidden="true" /><span><strong>18+ only.</strong> Whoever collects shows photo ID if they look under 25 (Challenge 25).</span></p>
        ) : null}
        {item.food && allergens && (
          <div className="cc-allergens">
            <h3>Allergens</h3>
            {allergens.status === 'ask' ? (
              <p>We haven’t listed this one’s allergens yet. If you have an allergy, call us on <a href={telephone}>{phone}</a> before you order and we’ll read the pack to you, or check it when you collect.</p>
            ) : allergens.status === 'none-declared' ? <p>None declared on the pack.</p> : (
              <>
                {allergens.contains.length > 0 && <p>Contains: <strong>{allergens.contains.join(', ')}</strong></p>}
                {allergens.mayContain.length > 0 && <p>May contain: {allergens.mayContain.join(', ')}</p>}
              </>
            )}
            {allergens.status !== 'ask' && <p className="cc-allergens-src">From {allergens.source.startsWith('Open Food Facts') ? 'Open Food Facts, matched by barcode' : allergens.source}. Recipes change, so always check the pack, or ask us.</p>}
          </div>
        )}
        <fieldset className="cc-sub">
          <legend>If it’s out of stock</legend>
          <label><input type="radio" name="cc-sub" checked={sub === 'similar'} onChange={() => setSub('similar')} /> A similar item is fine</label>
          <label><input type="radio" name="cc-sub" checked={sub === 'none'} onChange={() => setSub('none')} /> Leave it out</label>
        </fieldset>
        <div className="cc-sheet-foot">
          <Stepper qty={count} min={qty ? 0 : 1} max={item.maxPerOrder} label={item.name} onChange={n => setCount(Math.max(qty ? 0 : 1, n))} disabled={disabled} />
          <button type="button" className="cc-btn cc-btn-primary cc-push" onClick={() => onSave(count, sub)} disabled={disabled}>
            {qty && count === 0 ? 'Remove from basket' : qty ? `Update · ${formatPence(item.pricePence * count)}` : `Add · ${formatPence(item.pricePence * count)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
