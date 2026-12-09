'use client';
// The customer's order page: live status, the code to show at the counter, what's in it,
// and cancelling while the shop hasn't started packing. Opens from the secret link (?t=…)
// in the confirmation email, or from this browser's saved orders.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check, Clock, MapPin, Phone, ShieldCheck, Store, LoaderCircle, X, PackageCheck, ShoppingBag, Ban, Info, MessageCircle, Navigation, Hourglass,
} from 'lucide-react';
import { formatPence } from '@/lib/collect/basket';
import { dayLabel, clockLabel } from '@/lib/collect/time';
import type { CustomerOrderView } from '@/lib/collect/service';
import { ORDERS_KEY } from '../../keys';

type ShopInfo = { name: string; address: string; phone: string; telephone: string; directions: string };
type Loaded = { order: CustomerOrderView; shop: ShopInfo; shopWhatsAppLink: string | null };

const FINAL = new Set(['collected', 'rejected', 'cancelled', 'no_show']);
const TIMELINE: { status: string; label: string }[] = [
  { status: 'requested', label: 'Sent' }, { status: 'accepted', label: 'Confirmed' }, { status: 'picking', label: 'Packing' },
  { status: 'ready', label: 'Ready' }, { status: 'collected', label: 'Collected' },
];

function headline(o: CustomerOrderView, when: string) {
  switch (o.status) {
    case 'requested': return { tone: 'accent', icon: Hourglass, title: 'Order sent!', text: 'Waiting for the shop to confirm it. This page updates by itself.' };
    case 'accepted': return { tone: 'good', icon: Check, title: 'Confirmed by the shop', text: `We’ll have it packed for ${when}.` };
    case 'picking': return { tone: 'good', icon: ShoppingBag, title: 'Being packed now', text: `It’ll be ready for ${when}.` };
    case 'ready': return { tone: 'gold', icon: PackageCheck, title: 'Ready to collect!', text: 'Come to the counter, give your order code and pay at the till.' };
    case 'collected': return { tone: 'good', icon: Check, title: 'Collected. Thank you!', text: 'Thanks for shopping local with us.' };
    case 'rejected': return { tone: 'bad', icon: Ban, title: 'Sorry, we can’t do this order', text: o.rejectReason ? `From the shop: “${o.rejectReason}”` : 'Nothing has been charged. Give us a call and we’ll help.' };
    case 'cancelled': return { tone: 'bad', icon: X, title: 'Order cancelled', text: 'Nothing was charged and the shop won’t pack it.' };
    case 'no_show': return { tone: 'bad', icon: Clock, title: 'Not collected', text: 'We held it until closing. Give us a call if you still need it.' };
    default: return { tone: 'accent', icon: Info, title: 'Your order', text: '' };
  }
}

function findToken(code: string) {
  const fromUrl = new URLSearchParams(window.location.search).get('t');
  if (fromUrl) return fromUrl;
  try {
    const saved = JSON.parse(localStorage.getItem(ORDERS_KEY) ?? '[]');
    return (Array.isArray(saved) ? saved : []).find((o: { code: string }) => o.code === code)?.token ?? null;
  } catch { return null; }
}

export default function OrderStatus({ code }: { code: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [fresh, setFresh] = useState(false);
  const token = useRef<string | null>(null);
  const lastStatus = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!token.current) return;
    try {
      const res = await fetch(`/api/collect/orders/${code}?t=${encodeURIComponent(token.current)}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (res.status === 404) { setProblem('not-found'); return; }
      if (!res.ok || !body.ok) { setProblem('error'); return; }
      setProblem(null);
      setData(body as Loaded);
      const status = (body as Loaded).order.status;
      if (lastStatus.current && lastStatus.current !== status) setAnnounce(headline((body as Loaded).order, '').title);
      lastStatus.current = status;
    } catch {
      setProblem(p => p ?? 'offline');
    }
  }, [code]);

  useEffect(() => {
    token.current = findToken(code);
    setFresh(new URLSearchParams(window.location.search).get('new') === '1');
    if (!token.current) { setProblem('no-token'); return; }
    void load();
  }, [code, load]);

  // Poll while the order is still moving: every 5s when the page is visible.
  useEffect(() => {
    if (!data || FINAL.has(data.order.status)) return;
    const tick = () => { if (document.visibilityState === 'visible') void load(); };
    const timer = window.setInterval(tick, 5000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [data, load]);

  const cancel = async () => {
    if (!token.current) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/collect/orders/${code}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token.current }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.order) setData(d => (d ? { ...d, order: body.order } : d));
      if (!res.ok) setAnnounce(body.error === 'too-late' ? 'The shop has already started on this order, so it can’t be cancelled here. Please call us.' : 'Sorry, that didn’t work. Please try again.');
      else setAnnounce('Your order is cancelled.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="cc-app">
      <header className="cc-top">
        <div className="cc-top-in">
          <a className="cc-brand" href="/collect">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/wheel/logo-640.png" alt="Coco Local" width={150} height={21} />
            <span>Click &amp; collect</span>
          </a>
        </div>
        {data?.order.test && <p className="cc-demo" role="note"><strong>Demo</strong> Sample prices. Nothing to pay.</p>}
      </header>
      <div className="cc-page cc-order-page">
        <p className="cc-sr" aria-live="polite">{announce}</p>
        {!data && !problem && <div className="cc-loading" role="status"><LoaderCircle size={28} className="cc-spin" aria-hidden="true" /><p>Finding your order…</p></div>}
        {problem && !data && (
          <div className="cc-problem" role="alert">
            <h1>We can’t show this order</h1>
            <p>{problem === 'no-token' || problem === 'not-found'
              ? 'Please open it from the link in your confirmation email, on the same device you ordered from, or give us a call.'
              : 'We couldn’t reach the shop. Check your connection and try again.'}</p>
            <div className="cc-actions"><a className="cc-btn cc-btn-primary" href="/collect">Go to click &amp; collect</a></div>
          </div>
        )}
        {data && <OrderView data={data} fresh={fresh} confirming={confirming} busy={busy}
          onCancel={() => setConfirming(true)} onKeep={() => setConfirming(false)} onConfirmCancel={cancel} offline={problem === 'offline'} />}
      </div>
    </div>
  );
}

function OrderView({ data, fresh, confirming, busy, onCancel, onKeep, onConfirmCancel, offline }: {
  data: Loaded; fresh: boolean; confirming: boolean; busy: boolean; offline: boolean;
  onCancel: () => void; onKeep: () => void; onConfirmCancel: () => void;
}) {
  const { order, shop, shopWhatsAppLink } = data;
  const now = new Date(order.now);
  const day = dayLabel(order.slot.day, now);
  const when = `${day === 'Today' || day === 'Tomorrow' ? day.toLowerCase() : day}, ${order.slot.label}`;
  const head = headline(order, when);
  const Icon = head.icon;
  const reached = new Map(order.history.map(h => [h.status, h.at]));
  const stopped = ['rejected', 'cancelled', 'no_show'].includes(order.status);
  const changed = order.totalPence !== order.originalTotalPence;
  return (
    <>
      <section className={`cc-status cc-tone-${head.tone}`} aria-labelledby="cc-status-title">
        <span className="cc-status-icon" aria-hidden="true"><Icon size={26} /></span>
        <div>
          {fresh && order.status === 'requested' && <p className="cc-eyebrow">Thanks, {order.firstName}</p>}
          <h1 id="cc-status-title" tabIndex={-1}>{head.title}</h1>
          <p>{head.text}</p>
        </div>
      </section>
      {offline && <p className="cc-alert" role="status"><Info size={18} aria-hidden="true" /><span>You seem to be offline. This page will catch up when you’re back.</span></p>}

      <div className="cc-order-grid">
        <div className="cc-ticket">
          <p className="cc-ticket-label">Order code</p>
          <p className="cc-ticket-code">{order.code}</p>
          <p className="cc-ticket-help">Give this code at the counter</p>
          <div className="cc-ticket-when">
            <Clock size={18} aria-hidden="true" />
            <div><strong>{day}, {order.slot.label}</strong><span>Held until {clockLabel(new Date(order.holdUntil))} that day</span></div>
          </div>
        </div>

        {!stopped && (
          <ol className="cc-timeline" aria-label="Order progress">
            {TIMELINE.map(step => {
              const at = reached.get(step.status as never);
              const done = Boolean(at);
              return (
                <li key={step.status} data-done={done || undefined} aria-current={order.status === step.status ? 'step' : undefined}>
                  <span className="cc-timeline-dot">{done ? <Check size={14} aria-hidden="true" /> : null}</span>
                  <span className="cc-timeline-label">{step.label}</span>
                  {at && <span className="cc-timeline-time">{clockLabel(new Date(at))}</span>}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <section className="cc-review-card" aria-labelledby="cc-where">
        <h2 id="cc-where" className="cc-review-label">Where to collect</h2>
        <p className="cc-where"><MapPin size={18} aria-hidden="true" /><span><strong>{shop.name}</strong>, {shop.address}</span></p>
        <p className="cc-where"><Store size={18} aria-hidden="true" /><span>Pay at the till when you collect, by card or cash.</span></p>
        {order.ageRestricted && !stopped && <p className="cc-where"><ShieldCheck size={18} aria-hidden="true" /><span>18+ items: bring photo ID if you look under 25 (Challenge 25).</span></p>}
        <div className="cc-actions cc-actions-row">
          <a className="cc-btn cc-btn-ghost" href={shop.directions}><Navigation size={16} aria-hidden="true" /> Directions</a>
          <a className="cc-btn cc-btn-ghost" href={shop.telephone}><Phone size={16} aria-hidden="true" /> Call {shop.phone}</a>
        </div>
      </section>

      <section className="cc-review-card" aria-labelledby="cc-items">
        <h2 id="cc-items" className="cc-review-label">{order.itemCount} item{order.itemCount === 1 ? '' : 's'}</h2>
        <ul className="cc-review-items">
          {order.lines.map((l, i) => {
            const off = l.state === 'unavailable' || l.state === 'removed';
            return (
              <li key={`${l.sku}-${i}`} className={off ? 'is-off' : undefined}>
                <span>{l.qty} × {l.name}{l.ageRestriction ? ' (18+)' : ''}
                  <small>
                    {l.packSize}
                    {l.state === 'unavailable' && ' · not available, not charged'}
                    {l.state === 'removed' && ' · not sold without ID'}
                    {l.state === 'substituted' && ` · swapped${l.staffNote ? `: ${l.staffNote}` : ' for a similar item'}`}
                    {l.state === 'picked' && ' · packed'}
                  </small>
                </span>
                <strong>{formatPence(l.linePence)}</strong>
              </li>
            );
          })}
        </ul>
        <div className="cc-total-row">
          <span>{order.test ? 'Sample total' : 'Total'}{changed ? <small> (was {formatPence(order.originalTotalPence)})</small> : null}</span>
          <strong>{formatPence(order.totalPence)}</strong>
        </div>
      </section>

      <div className="cc-actions">
        {shopWhatsAppLink && order.status === 'requested' && (
          <a className="cc-btn cc-btn-whatsapp cc-btn-block" href={shopWhatsAppLink} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={18} aria-hidden="true" /> Send it to the shop on WhatsApp
          </a>
        )}
        {order.canCancel && !confirming && (
          <button type="button" className="cc-btn cc-btn-ghost cc-btn-block" onClick={onCancel}>Cancel this order</button>
        )}
        {confirming && (
          <div className="cc-confirm" role="group" aria-label="Cancel this order?">
            <p>Cancel order {order.code}? The shop won’t pack it.</p>
            <div className="cc-actions-row">
              <button type="button" className="cc-btn cc-btn-danger" onClick={onConfirmCancel} disabled={busy}>{busy ? 'Cancelling…' : 'Yes, cancel it'}</button>
              <button type="button" className="cc-btn cc-btn-ghost" onClick={onKeep} disabled={busy}>Keep my order</button>
            </div>
          </div>
        )}
        <a className="cc-btn cc-btn-ghost cc-btn-block" href="/collect">{FINAL.has(order.status) ? 'Start a new order' : 'Back to the shop'}</a>
      </div>
    </>
  );
}
