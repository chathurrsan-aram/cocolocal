'use client';
// The staff screen: new orders arrive here (with a chime, a notification and, on phones that turned
// them on, an alert even with the screen locked). Staff accept them, pack them and hand them over,
// and a card held at checkout is charged at the counter. Works on the shop's phone, tablet or till PC,
// and can be added to the Home Screen as an app of its own ("Coco orders").
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bell, BellRing, BellOff, CalendarClock, Check, Clock, CreditCard, Delete, ExternalLink, Info, KeyRound, LoaderCircle, LogOut, Mail, MessageCircle,
  Pause, Phone, Play, Settings, ShieldCheck, ShoppingBag, Smartphone, Sun, TriangleAlert, Volume2, VolumeX, X, PackageCheck, Ban, Database, Send, Lock, Store, Trash2,
} from 'lucide-react';
import { formatPence } from '@/lib/collect/basket';
import { dayLabel, clockLabel, londonDayKey, longDayLabel } from '@/lib/collect/time';
import type { StaffOrderView, NotificationEntry } from '@/lib/collect/service';
import type { KeyCheck, KeyPermission } from '@/lib/collect/stripe';
import { ItemPicture } from '../collect/ItemIcon';
import { basePushState, disablePush, enablePush, platform, refreshPush, registerWorker, standalone, type PushState } from './push-client';

type Setup = {
  mode: 'preview' | 'live'; production: boolean; storage: 'redis' | 'memory'; storageIssue: 'unreachable' | null; storageError: string | null; demoPin: boolean; gate: 'open' | 'password' | 'staff-only';
  email: { provider: string; from: string; sandboxSender: boolean } | null;
  whatsapp: { provider: 'twilio' | 'meta'; sandbox: boolean } | null;
  shopWhatsApp: string | null; shopWhatsAppFull: string | null; shopEmail: string | null;
  live: { ok: boolean; reasons: string[] };
  catalogue: { version: string; fixture: boolean; items: number };
  card: { provider: 'stripe'; mode: 'test' | 'live'; vapes: boolean } | null;
  push: { publicKey: string };
  feePence: number;
  /** The live shop is staff-only until this moment, when customers can order. */
  opensAt: string | null;
};
type Board = { rev: number; now: string; paused: boolean; setup: Setup; orders: StaffOrderView[]; awaitingPayment?: number; keyCheck?: KeyCheck | null };
type Detail = {
  order: StaffOrderView;
  whatsapp: Record<'shop' | 'accepted' | 'ready' | 'rejected', { text: string; link: string }>;
};
type Column = { key: string; title: string; statuses: string[]; empty: string };
type Alerts = {
  state: PushState; busy: boolean; error: string | null; endpoint: string | null;
  enable: () => Promise<void>; disable: () => Promise<void>;
  awake: boolean; setAwake: (on: boolean) => void; wakeSupported: boolean;
};

const COLUMNS: Column[] = [
  { key: 'new', title: 'New', statuses: ['requested'], empty: 'New orders appear here.' },
  { key: 'accepted', title: 'To pack', statuses: ['accepted'], empty: 'Accepted orders wait here.' },
  { key: 'picking', title: 'Packing', statuses: ['picking'], empty: 'Nothing being packed.' },
  { key: 'ready', title: 'Ready', statuses: ['ready'], empty: 'Packed orders wait here.' },
  { key: 'done', title: 'Done', statuses: ['collected', 'rejected', 'cancelled', 'no_show', 'expired'], empty: 'Finished orders appear here.' },
];
const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: 'Paying by card', requested: 'New', accepted: 'Accepted', picking: 'Packing', ready: 'Ready', collected: 'Collected',
  rejected: 'Rejected', cancelled: 'Cancelled', no_show: 'No-show', expired: 'Not paid',
};
const REJECT_REASONS = ['Some items are out of stock', 'We’re too busy for that time', 'The shop is closing early', 'We couldn’t reach you'];
const KIND_LABEL: Record<string, string> = {
  'shop-new': 'New order alert', 'shop-cancelled': 'Cancelled alert', received: 'Order received', accepted: 'Confirmed', ready: 'Ready to collect',
  rejected: 'Not accepted', cancelled: 'Cancelled', test: 'Test',
};
const SOUND_KEY = 'coco-collect-admin-sound';
const AWAKE_KEY = 'coco-collect-admin-awake';
/** While a new order is unopened, the chime repeats this often (with the page open). */
const RING_EVERY_MS = 20_000;
/** Polls are cheap (one small read when nothing changed); phone alerts cover the gaps. */
const POLL_VISIBLE_MS = 10_000;
const POLL_HIDDEN_MS = 60_000;
/** At most this often, ask Stripe about card payments customers haven't finished. */
const SWEEP_EVERY_MS = 30_000;

const ago = (iso: string, now: Date) => {
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
};
const slotText = (o: StaffOrderView, now: Date) => `${dayLabel(o.slot.day, now)} ${o.slot.label}`;
const hasAge = (o: StaffOrderView) => o.lines.some(l => l.ageRestriction && l.state !== 'unavailable' && l.state !== 'removed');
const longWhen = (iso: string) => `${longDayLabel(londonDayKey(new Date(iso)))} at ${clockLabel(new Date(iso))}`;
const cardHeld = (o: StaffOrderView) => o.payment === 'card' && o.card?.status === 'authorised';
/** What the counter takes from the held card: the order as it stands, never more than was held. */
const chargeNow = (o: StaffOrderView) => Math.min(o.totalPence, o.card?.authorisedPence || o.totalPence);

function paymentBadge(o: StaffOrderView): { label: string; tone: 'good' | 'plain' | 'bad' } | null {
  if (o.payment !== 'card' || !o.card) return o.status === 'collected' ? null : { label: 'Pay in store', tone: 'plain' };
  if (o.card.status === 'authorised') return { label: 'Card held', tone: 'good' };
  if (o.card.status === 'captured') return { label: 'Card charged', tone: 'good' };
  if (o.card.status === 'released') return { label: 'Card released', tone: 'plain' };
  if (o.card.status === 'pending') return { label: 'Paying by card', tone: 'plain' };
  if (o.card.status === 'expired') return { label: 'Not paid', tone: 'plain' };
  return { label: 'Card problem', tone: 'bad' };
}

function paymentLine(o: StaffOrderView): string {
  const card = o.card;
  if (o.payment === 'card' && card) {
    if (card.status === 'authorised') return `Card held: ${formatPence(chargeNow(o))} is charged when it’s collected`;
    if (card.status === 'captured') return `Card charged ${formatPence(card.capturedPence)}`;
    if (card.status === 'released') return 'Card hold released, nothing charged';
    if (card.status === 'expired') return 'Card payment not finished';
    if (card.status === 'failed') return 'Card payment failed';
    return 'Waiting for the card payment';
  }
  return o.card?.status === 'released' ? 'Card hold released: pay in store' : 'Pay in store';
}

// ---------------------------------------------------------------- alerts

function useChime() {
  const ctx = useRef<AudioContext | null>(null);
  const unlock = useCallback(() => {
    if (ctx.current) { void ctx.current.resume(); return; }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) ctx.current = new Ctor();
  }, []);
  const play = useCallback(() => {
    const ac = ctx.current;
    if (!ac) return;
    void ac.resume();
    const start = ac.currentTime + 0.02;
    [659.25, 830.61, 987.77, 1318.5].forEach((freq, i) => {
      const osc = ac.createOscillator(), gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + i * 0.13;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain).connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.6);
    });
  }, []);
  return { unlock, play };
}

// ---------------------------------------------------------------- app

export default function AdminApp() {
  const [phase, setPhase] = useState<'loading' | 'signed-out' | 'ready' | 'error'>('loading');
  const [pinInfo, setPinInfo] = useState({ pinSet: true, demoPin: false });
  const [board, setBoard] = useState<Board | null>(null);
  const [online, setOnline] = useState(true);
  const [openCode, setOpenCode] = useState<string | null>(null);
  const [tab, setTab] = useState('new');
  const [showSetup, setShowSetup] = useState(false);
  const [sound, setSound] = useState(true);
  const [toast, setToast] = useState<{ code: string; text: string } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [pushState, setPushState] = useState<PushState>('off');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [awake, setAwakeState] = useState(true);
  const [wakeSupported, setWakeSupported] = useState(false);
  const [, setAcknowledgedRev] = useState(0);
  const rev = useRef(-1);
  const seen = useRef<Set<string> | null>(null);
  const acknowledged = useRef<Set<string>>(new Set());
  const awaiting = useRef(0);
  const lastSweep = useRef(0);
  const deepLink = useRef<string | null>(null);
  const chime = useChime();
  const soundRef = useRef(sound);
  soundRef.current = sound;

  useEffect(() => {
    deepLink.current = new URLSearchParams(window.location.search).get('order');
    setSound(localStorage.getItem(SOUND_KEY) !== 'off');
    setAwakeState(localStorage.getItem(AWAKE_KEY) !== 'off');
    setWakeSupported('wakeLock' in navigator);
    setPushState(basePushState());
    const tick = window.setInterval(() => setNow(new Date()), 30_000);
    // Browsers only allow sound after a tap: the first tap anywhere unlocks the chime.
    const unlock = () => chime.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => { window.clearInterval(tick); window.removeEventListener('pointerdown', unlock); };
  }, [chime]);

  /** Opening an order (or its alert) stops the repeat chime for it. */
  const openOrder = useCallback((code: string) => {
    acknowledged.current.add(code);
    setAcknowledgedRev(n => n + 1);
    setOpenCode(code);
    setToast(t => (t?.code === code ? null : t));
  }, []);

  const alertNew = useCallback((orders: StaffOrderView[]) => {
    const first = orders[0];
    const text = orders.length === 1 ? `${first.customer.name} · ${slotText(first, new Date())} · ${formatPence(first.totalPence)}` : `${orders.length} new orders`;
    setToast({ code: first.code, text });
    if (soundRef.current) chime.play();
    // Phones signed up for alerts get one from the server; this is for a screen without them.
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try {
        const n = new Notification(orders.length === 1 ? `New order ${first.code}` : `${orders.length} new orders`, { body: text, tag: `collect-${first.code}` });
        n.onclick = () => { window.focus(); openOrder(first.code); n.close(); };
      } catch { /* some mobile browsers only allow notifications from a service worker */ }
    }
    if ('vibrate' in navigator) navigator.vibrate?.([120, 60, 120]);
  }, [chime, openOrder]);

  const refresh = useCallback(async () => {
    try {
      // Card payments a customer hasn't finished: ask Stripe now and then, in case its message got lost.
      const sweep = awaiting.current > 0 && Date.now() - lastSweep.current > SWEEP_EVERY_MS;
      if (sweep) lastSweep.current = Date.now();
      const res = await fetch(`/api/collect/admin/orders?since=${rev.current}${sweep ? '&sweep=1' : ''}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setPinInfo({ pinSet: body.pinSet !== false, demoPin: Boolean(body.demoPin) });
        setPhase('signed-out');
        rev.current = -1;
        return;
      }
      if (!res.ok || !body.ok) { setOnline(false); setPhase(p => (p === 'loading' ? 'error' : p)); return; }
      setOnline(true);
      setPhase('ready');
      if (body.unchanged) return;
      rev.current = body.rev;
      const data = body as Board;
      awaiting.current = data.awaitingPayment ?? 0;
      setBoard(data);
      const fresh = data.orders.filter(o => o.status === 'requested' && seen.current && !seen.current.has(o.code));
      seen.current = new Set(data.orders.map(o => o.code));
      if (fresh.length) alertNew(fresh);
      if (deepLink.current && data.orders.some(o => o.code === deepLink.current)) {
        openOrder(deepLink.current);
        deepLink.current = null;
      }
    } catch {
      setOnline(false);
    }
  }, [alertNew, openOrder]);

  useEffect(() => {
    if (phase === 'signed-out') return;
    let timer = 0;
    let stopped = false;
    const loop = async () => {
      await refresh();
      if (!stopped) timer = window.setTimeout(loop, document.visibilityState === 'visible' ? POLL_VISIBLE_MS : POLL_HIDDEN_MS);
    };
    void loop();
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [phase, refresh]);

  // A phone alert arrived (refresh now) or was tapped (open that order).
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; code?: string | null } | null;
      if (data?.type === 'collect-push') void refresh();
      if (data?.type === 'collect-open') {
        if (data.code) { deepLink.current = data.code; openOrder(data.code); }
        void refresh();
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [refresh, openOrder]);

  // Once signed in: make sure this device's alerts are still on the shop's list (and on the current key).
  const publicKey = board?.setup.push.publicKey ?? null;
  useEffect(() => {
    if (phase !== 'ready' || !publicKey) return;
    let cancelled = false;
    void (async () => {
      const base = basePushState();
      if (base === 'unsupported' || base === 'needs-install') { setPushState(base); return; }
      await registerWorker().catch(() => null);
      try {
        const ep = await refreshPush(publicKey);
        if (cancelled) return;
        setEndpoint(ep);
        setPushState(ep ? 'on' : basePushState());
      } catch {
        if (!cancelled) setPushState(basePushState());
      }
    })();
    return () => { cancelled = true; };
  }, [phase, publicKey]);

  // Keep the screen on while the orders page is open, so the counter tablet never sleeps through an order.
  useEffect(() => {
    if (phase !== 'ready' || !awake || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const request = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      try { lock = await navigator.wakeLock.request('screen'); } catch { /* low battery or not allowed: fine */ }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => { stopped = true; document.removeEventListener('visibilitychange', request); void lock?.release().catch(() => undefined); };
  }, [phase, awake]);

  const newOrders = board?.orders.filter(o => o.status === 'requested') ?? [];
  const newCount = newOrders.length;
  const unopened = newOrders.filter(o => !acknowledged.current.has(o.code)).length;
  useEffect(() => {
    document.title = newCount ? `(${newCount}) New order${newCount === 1 ? '' : 's'} · Coco Local staff` : 'Orders · Coco Local staff';
  }, [newCount]);

  // Ring again every 20 seconds until someone opens each new order.
  useEffect(() => {
    if (!unopened || !sound) return;
    const timer = window.setInterval(() => {
      chime.play();
      if ('vibrate' in navigator) navigator.vibrate?.([200, 100, 200]);
    }, RING_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [unopened, sound, chime]);

  const signOut = async () => {
    await fetch('/api/collect/admin/logout', { method: 'POST' }).catch(() => null);
    setBoard(null);
    seen.current = null;
    setPhase('signed-out');
  };

  const togglePause = async () => {
    if (!board) return;
    const res = await fetch('/api/collect/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paused: !board.paused }) });
    if (res.ok) { rev.current = -1; void refresh(); }
  };

  const turnOnAlerts = async () => {
    chime.unlock();
    chime.play();
    if (!publicKey) return;
    // "Blocked" is asked again: the answer comes straight back if it still is, and it may have been allowed since.
    if (pushState === 'needs-install' || pushState === 'unsupported') { setShowSetup(true); return; }
    setPushBusy(true);
    setPushError(null);
    try {
      const result = await enablePush(publicKey);
      setPushState(result.state);
      setEndpoint(result.endpoint);
      if (result.state === 'denied') setShowSetup(true);
    } catch (e) {
      setPushError(e instanceof Error ? e.message : 'Alerts couldn’t be turned on. Try again.');
      setShowSetup(true);
    } finally {
      setPushBusy(false);
    }
  };

  const turnOffAlerts = async () => {
    setPushBusy(true);
    try {
      await disablePush();
      setEndpoint(null);
      setPushState(basePushState());
    } finally {
      setPushBusy(false);
    }
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    localStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
    if (next) { chime.unlock(); chime.play(); }
  };

  const setAwake = (on: boolean) => {
    setAwakeState(on);
    localStorage.setItem(AWAKE_KEY, on ? 'on' : 'off');
  };

  if (phase === 'loading') return <div className="ad-app ad-center"><LoaderCircle className="cc-spin" size={30} aria-hidden="true" /><p>Loading orders…</p></div>;
  if (phase === 'signed-out') return <PinPad info={pinInfo} onSignedIn={() => { rev.current = -1; seen.current = null; setPhase('loading'); }} />;
  if (phase === 'error' || !board) {
    return (
      <div className="ad-app ad-center">
        <TriangleAlert size={30} aria-hidden="true" />
        <p>The orders screen can’t reach the server right now.</p>
        <button type="button" className="ad-btn ad-btn-primary" onClick={() => { setPhase('loading'); void refresh(); }}>Try again</button>
      </div>
    );
  }

  const columns = COLUMNS.map(col => {
    const orders = board.orders.filter(o => col.statuses.includes(o.status));
    orders.sort((a, b) => (col.key === 'new' ? a.createdAt.localeCompare(b.createdAt) : col.key === 'done' ? b.updatedAt.localeCompare(a.updatedAt) : a.slot.start.localeCompare(b.slot.start)));
    return { ...col, orders: col.key === 'done' ? orders.slice(0, 30) : orders };
  });
  const open = openCode ? board.orders.find(o => o.code === openCode) ?? null : null;
  const alertsOff = pushState !== 'on';
  const alerts: Alerts = { state: pushState, busy: pushBusy, error: pushError, endpoint, enable: turnOnAlerts, disable: turnOffAlerts, awake, setAwake, wakeSupported };
  const setup = board.setup;
  const paying = board.awaitingPayment ?? 0;

  return (
    <div className="ad-app">
      <div className="ad-sticky">
      <header className="ad-top">
        <div className="ad-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/wheel/logo-640.png" alt="Coco Local" width={132} height={19} />
          <span>Orders</span>
          <span className={`ad-live${online ? '' : ' is-off'}`} role="status"><span className="ad-live-text">{online ? 'Live' : 'Reconnecting…'}</span></span>
        </div>
        <div className="ad-top-actions">
          <button type="button" className={`ad-pill ${board.paused ? 'is-paused' : 'is-open'}`} onClick={togglePause} aria-pressed={board.paused}>
            {board.paused
              ? <><Pause size={16} aria-hidden="true" /> <span className="ad-long">Paused: tap to resume</span><span className="ad-short">Paused</span></>
              : <><Play size={16} aria-hidden="true" /> <span className="ad-long">Taking orders</span><span className="ad-short">Open</span></>}
          </button>
          {alertsOff && (
            <button type="button" className="ad-pill ad-pill-gold" onClick={turnOnAlerts} disabled={pushBusy} aria-label="Turn on new-order alerts on this device">
              {pushBusy ? <LoaderCircle size={16} className="cc-spin" aria-hidden="true" /> : <BellRing size={16} aria-hidden="true" />} <span className="ad-long">Turn on alerts</span>
            </button>
          )}
          <button type="button" className="ad-icon-btn" onClick={toggleSound} aria-pressed={sound} aria-label={sound ? 'Sound on: tap to mute' : 'Sound off: tap to turn on'}>
            {sound ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
          <button type="button" className="ad-icon-btn" onClick={() => setShowSetup(true)} aria-label="Set-up and tests">
            <Settings size={20} />
            {(setup.storage === 'memory' || !setup.email || alertsOff || (setup.card && board.keyCheck && !keyOk(board.keyCheck))) && <span className="ad-dot" aria-hidden="true" />}
          </button>
          <button type="button" className="ad-icon-btn ad-signout" onClick={signOut} aria-label="Sign out"><LogOut size={20} /></button>
        </div>
      </header>

      <nav className="ad-tabs" aria-label="Order columns">
        {columns.map(col => (
          <button key={col.key} type="button" className="ad-tab" aria-pressed={tab === col.key} onClick={() => setTab(col.key)}>
            {col.title}<span className="ad-count" data-hot={col.key === 'new' && col.orders.length > 0 || undefined}>{col.orders.length}</span>
          </button>
        ))}
      </nav>
      </div>

      {setup.mode === 'preview' && (
        <p className="ad-demo"><strong>Test site</strong> {setup.catalogue.fixture ? 'Sample prices' : 'Real prices'}, and nothing is charged{setup.card?.mode === 'test' ? ' (Stripe test mode)' : ''}. {setup.storage === 'redis' ? 'Orders are saved in Redis.' : setup.storageIssue ? 'The database can’t be reached right now, so orders can disappear when the server restarts.' : 'No database connected yet, so orders can disappear when the server restarts.'}</p>
      )}
      {setup.mode === 'live' && setup.opensAt && (
        <p className="ad-demo ad-soon"><strong>Staff only</strong> Customers can order from {longWhen(setup.opensAt)}. Until then, signed-in staff can place a real order on this device to try it.</p>
      )}
      {paying > 0 && (
        <p className="ad-paying" role="status"><CreditCard size={16} aria-hidden="true" /> {paying === 1 ? '1 customer is' : `${paying} customers are`} paying by card. The order shows up here once the card is held.</p>
      )}

      <main className="ad-board">
        {columns.map(col => (
          <section key={col.key} className={`ad-col ad-col-${col.key}`} data-active={tab === col.key || undefined} aria-labelledby={`ad-col-${col.key}`}>
            <h2 id={`ad-col-${col.key}`}>{col.title} <span className="ad-count" data-hot={col.key === 'new' && col.orders.length > 0 || undefined}>{col.orders.length}</span></h2>
            {col.orders.length === 0 ? <p className="ad-empty">{col.empty}</p> : (
              <ul className="ad-cards">
                {col.orders.map(o => (
                  <li key={o.code}>
                    <OrderCard order={o} now={now} unopened={o.status === 'requested' && !acknowledged.current.has(o.code)} onOpen={() => openOrder(o.code)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </main>

      {toast && !open && !showSetup && (
        <div className="ad-toast" role="alert">
          <Bell size={20} aria-hidden="true" />
          <div><strong>New order {toast.code}</strong><span>{toast.text}</span></div>
          <button type="button" className="ad-btn ad-btn-primary" onClick={() => openOrder(toast.code)}>Open</button>
          <button type="button" className="ad-icon-btn" onClick={() => setToast(null)} aria-label="Dismiss"><X size={18} /></button>
        </div>
      )}

      {open && <OrderDrawer key={open.code} order={open} now={now} setup={setup} onClose={() => setOpenCode(null)} onChanged={() => { rev.current = -1; void refresh(); }} />}
      {showSetup && (
        <SetupPanel setup={setup} keyCheck={board.keyCheck ?? null} alerts={alerts} paused={board.paused}
          onClose={() => setShowSetup(false)} onSignOut={() => { setShowSetup(false); void signOut(); }} onKeyChecked={() => { rev.current = -1; void refresh(); }}
          latest={board.orders[0]?.code ?? null} />
      )}
    </div>
  );
}

const keyOk = (k: KeyCheck) => k.checkout === 'ok' && k.payments === 'ok' && k.webhooks === 'ok';

// ---------------------------------------------------------------- sign-in

function PinPad({ info, onSignedIn }: { info: { pinSet: boolean; demoPin: boolean }; onSignedIn: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (value = pin) => {
    if (busy || value.length < 4) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/collect/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: value }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) { onSignedIn(); return; }
      setPin('');
      setShake(true);
      window.setTimeout(() => setShake(false), 450);
      setError(body.error === 'locked' ? 'Too many wrong tries. Please wait 15 minutes.'
        : body.error === 'pin-not-set' ? 'No staff PIN is set. Add COLLECT_STAFF_PIN in Vercel.'
          : 'That PIN isn’t right. Try again.');
    } catch {
      setError('Can’t reach the server. Check the connection.');
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const press = (d: string) => {
    if (busy) return;
    const next = (pin + d).slice(0, 8);
    setPin(next);
    setError(null);
  };

  return (
    <div className="ad-app ad-login">
      <form className={`ad-login-card${shake ? ' is-shaking' : ''}`} onSubmit={e => { e.preventDefault(); void submit(); }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/home/logo-ink-600.webp" alt="Coco Local" width={180} height={55} className="ad-login-logo" />
        <h1><Lock size={20} aria-hidden="true" /> Staff sign-in</h1>
        <p>Enter the shop PIN to see click &amp; collect orders.</p>
        {!info.pinSet ? (
          <p className="ad-alert"><Info size={18} aria-hidden="true" /> No staff PIN is set yet. Add <code>COLLECT_STAFF_PIN</code> in Vercel’s environment variables.</p>
        ) : (
          <>
            <label className="ad-sr" htmlFor="ad-pin">PIN</label>
            <input id="ad-pin" ref={input} className="ad-pin-input" type="password" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
              value={pin} maxLength={8} autoFocus onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); setError(null); }}
              aria-invalid={error ? true : undefined} aria-describedby={error ? 'ad-pin-error' : undefined} />
            <div className="ad-pin-dots" aria-hidden="true">{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} data-on={i < pin.length || undefined} />)}</div>
            {error && <p id="ad-pin-error" className="ad-error" role="alert">{error}</p>}
            <div className="ad-keys">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} type="button" onClick={() => press(d)}>{d}</button>)}
              <button type="button" onClick={() => setPin(p => p.slice(0, -1))} aria-label="Delete last digit"><Delete size={22} /></button>
              <button type="button" onClick={() => press('0')}>0</button>
              <button type="submit" className="ad-key-go" disabled={busy || pin.length < 4} aria-label="Sign in">{busy ? <LoaderCircle className="cc-spin" size={22} /> : <Check size={24} />}</button>
            </div>
            {info.demoPin && <p className="ad-hint">Demo PIN: <strong>2468</strong>. Set <code>COLLECT_STAFF_PIN</code> in Vercel to choose your own.</p>}
          </>
        )}
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- board pieces

function OrderCard({ order, now, unopened, onOpen }: { order: StaffOrderView; now: Date; unopened: boolean; onOpen: () => void }) {
  const age = hasAge(order);
  const minsToSlot = Math.round((new Date(order.slot.start).getTime() - now.getTime()) / 60000);
  const soon = ['accepted', 'picking'].includes(order.status) && minsToSlot <= 30;
  const pay = paymentBadge(order);
  return (
    <button type="button" className={`ad-card ad-status-${order.status}${soon ? ' is-soon' : ''}${unopened ? ' is-unopened' : ''}`} onClick={onOpen}>
      <span className="ad-card-top">
        <span className="ad-code">{order.code}</span>
        {age && <span className="ad-age">18+</span>}
        {order.test && <span className="ad-demo-badge">Demo</span>}
        <span className="ad-ago">{ago(order.createdAt, now)}</span>
      </span>
      <span className="ad-card-name">{order.customer.name}</span>
      <span className="ad-card-meta"><Clock size={14} aria-hidden="true" /> {slotText(order, now)}{soon ? ' · due soon' : ''}</span>
      <span className="ad-card-meta"><ShoppingBag size={14} aria-hidden="true" /> {order.itemCount} item{order.itemCount === 1 ? '' : 's'} · {formatPence(order.totalPence)}{pay && <span className={`ad-pay is-${pay.tone}`}>{pay.label}</span>}</span>
      {order.customer.note && <span className="ad-card-note">“{order.customer.note}”</span>}
      {!['requested', 'accepted', 'picking', 'ready'].includes(order.status) && <span className="ad-chip">{STATUS_LABEL[order.status]}</span>}
    </button>
  );
}

function OrderDrawer({ order, now, setup, onClose, onChanged }: { order: StaffOrderView; now: Date; setup: Setup; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(REJECT_REASONS[0]);
  const [otherReason, setOtherReason] = useState('');
  const [ageCheck, setAgeCheck] = useState(false);
  const [swap, setSwap] = useState<{ index: number; note: string } | null>(null);
  /** The held card couldn't be charged at the counter: offer to take payment at the till. */
  const [captureFailed, setCaptureFailed] = useState<{ message: string; ageCheck?: 'id-checked' | 'removed' } | null>(null);
  /** After "pay at the till": what to take at the till, now that Stripe has confirmed the card. */
  const [tillResult, setTillResult] = useState<string | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  const loadDetail = useCallback(async () => {
    const res = await fetch(`/api/collect/admin/orders/${order.code}`, { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (body.ok) setDetail(body as Detail);
  }, [order.code]);

  // Refetch the ready-made texts whenever the order changes on the board.
  useEffect(() => { void loadDetail(); }, [loadDetail, order.updatedAt, order.notifications.length]);

  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = async (body: Record<string, unknown>, label: string) => {
    setBusy(label);
    setError(null);
    try {
      const res = await fetch(`/api/collect/admin/orders/${order.code}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (data.error === 'capture-failed') {
          setCaptureFailed({ message: String(data.message ?? 'Stripe didn’t accept the charge'), ageCheck: body.ageCheck as 'id-checked' | 'removed' | undefined });
        } else {
          setError(data.error === 'wrong-state' ? 'This order has moved on. The screen has been refreshed.'
            : data.error === 'too-early' ? 'You can mark a no-show once the order’s hold time has passed.'
              : data.error === 'age-check-required' ? 'Please do the Challenge 25 check first.'
                : data.error === 'release-failed' ? 'Stripe couldn’t confirm the card hold is released, so don’t take payment yet. Wait a moment, then tap again.'
                  : 'That didn’t work. Please try again.');
        }
      } else if (body.payAtTill) {
        setCaptureFailed(null);
        const done = data.order as StaffOrderView | undefined;
        setTillResult(done?.card?.status === 'captured'
          ? `The card was charged ${formatPence(done.card.capturedPence)} after all. Nothing to take at the till.`
          : `Card hold released. Take ${formatPence(done?.totalPence ?? order.totalPence)} at the till, by card or cash.`);
      }
      onChanged();
      void loadDetail();
      return res.ok;
    } catch {
      setError('Can’t reach the server. Check the connection and try again.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const age = hasAge(order);
  const holdPassed = now.getTime() >= new Date(order.holdUntil).getTime();
  const editable = ['accepted', 'picking', 'ready'].includes(order.status);
  const changed = order.totalPence !== order.originalTotalPence;
  const customerMsg = detail ? (order.status === 'ready' ? detail.whatsapp.ready : order.status === 'rejected' ? detail.whatsapp.rejected : detail.whatsapp.accepted) : null;

  return (
    <div className="ad-drawer-backdrop" onClick={onClose}>
      <aside className="ad-drawer" role="dialog" aria-modal="true" aria-labelledby="ad-drawer-title" onClick={e => e.stopPropagation()}>
        <header className="ad-drawer-head">
          <div>
            <p className="ad-drawer-eyebrow">Order {order.test ? '· Demo' : ''}</p>
            <h2 id="ad-drawer-title"><span className="ad-code ad-code-big">{order.code}</span> <span className={`ad-chip ad-chip-${order.status}`}>{STATUS_LABEL[order.status]}</span></h2>
          </div>
          <button ref={closeBtn} type="button" className="ad-icon-btn" onClick={onClose} aria-label="Close"><X size={22} /></button>
        </header>

        <div className="ad-drawer-body">
          {error && <p className="ad-alert" role="alert"><TriangleAlert size={18} aria-hidden="true" /> {error}</p>}

          <div className="ad-facts">
            <div><Clock size={18} aria-hidden="true" /><span><strong>{slotText(order, now)}</strong><small>Held until {clockLabel(new Date(order.holdUntil))}</small></span></div>
            <div><ShoppingBag size={18} aria-hidden="true" /><span><strong>{order.itemCount} item{order.itemCount === 1 ? '' : 's'} · {formatPence(order.totalPence)}</strong><small>{changed ? `Was ${formatPence(order.originalTotalPence)} · ` : ''}{order.feePence > 0 ? `Items ${formatPence(order.itemsPence)} + ${formatPence(order.feePence)} collection fee` : 'No collection fee'}</small></span></div>
            <div><CreditCard size={18} aria-hidden="true" /><span><strong>{paymentLine(order)}</strong>{order.card?.mode === 'test' ? <small>Stripe test mode: no real money</small> : order.payment === 'in-store' ? <small>Card or cash at the till</small> : null}</span></div>
          </div>
          {order.card?.error && order.card.status !== 'captured' && <p className="ad-alert"><TriangleAlert size={18} aria-hidden="true" /> Card: {order.card.error}</p>}

          <section className="ad-block" aria-label="Customer">
            <p className="ad-customer">{order.customer.name}</p>
            <div className="ad-contact">
              <a className="ad-btn ad-btn-soft" href={`tel:${order.customer.mobile}`}><Phone size={16} aria-hidden="true" /> {order.customer.mobile.replace(/^\+44/, '0').replace(/^(\d{5})/, '$1 ')}</a>
              {customerMsg && <a className="ad-btn ad-btn-soft ad-btn-wa" href={customerMsg.link} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" /> WhatsApp</a>}
              {order.customer.email && <a className="ad-btn ad-btn-soft" href={`mailto:${order.customer.email}`}><Mail size={16} aria-hidden="true" /> Email</a>}
            </div>
            {order.customer.note && <p className="ad-note">“{order.customer.note}”</p>}
          </section>

          {age && order.status !== 'collected' && (
            <p className="ad-age-banner"><ShieldCheck size={20} aria-hidden="true" /><span><strong>18+ items.</strong> Challenge 25 when it’s collected: check photo ID if they look under 25. No ID, no 18+ items.</span></p>
          )}

          <section className="ad-block" aria-labelledby="ad-pick">
            <h3 id="ad-pick">Pick list</h3>
            <ul className="ad-lines">
              {order.lines.map((line, index) => (
                <li key={`${line.sku}-${index}`} className={`ad-line is-${line.state}`}>
                  <ItemPicture item={line} size="sm" />
                  <div className="ad-line-text">
                    <p><strong>{line.qty} ×</strong> {line.name}{line.ageRestriction ? <span className="ad-age">18+</span> : null}</p>
                    <small>{line.packSize} · {formatPence(line.linePence)} · {line.substitute === 'similar' ? 'similar item OK' : 'leave out if none'}</small>
                    {line.staffNote && <small className="ad-line-note">Swapped: {line.staffNote}</small>}
                    {line.state === 'unavailable' && <small className="ad-line-bad">Not available, not charged</small>}
                    {line.state === 'removed' && <small className="ad-line-bad">Not sold: no ID</small>}
                  </div>
                  {editable && line.state !== 'removed' && (
                    <div className="ad-line-actions" role="group" aria-label={`${line.name}: picking`}>
                      <LineButton active={line.state === 'picked'} onClick={() => act({ type: 'line', index, state: line.state === 'picked' ? 'pending' : 'picked' }, `line-${index}`)} label="Packed" icon={<Check size={16} />} disabled={busy !== null} />
                      <LineButton active={line.state === 'unavailable'} onClick={() => act({ type: 'line', index, state: line.state === 'unavailable' ? 'pending' : 'unavailable' }, `line-${index}`)} label="None" icon={<Ban size={16} />} disabled={busy !== null} tone="bad" />
                      {line.substitute === 'similar' && (
                        <LineButton active={line.state === 'substituted'} onClick={() => (line.state === 'substituted' ? act({ type: 'line', index, state: 'pending' }, `line-${index}`) : setSwap({ index, note: '' }))} label="Swap" icon={<PackageCheck size={16} />} disabled={busy !== null} />
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {swap && (
              <form className="ad-inline-form" onSubmit={async e => { e.preventDefault(); if (await act({ type: 'line', index: swap.index, state: 'substituted', note: swap.note }, 'swap')) setSwap(null); }}>
                <label htmlFor="ad-swap">What did you swap it for?</label>
                <input id="ad-swap" value={swap.note} maxLength={120} autoFocus placeholder="For example: 1 L semi-skimmed instead" onChange={e => setSwap({ ...swap, note: e.target.value })} />
                <div className="ad-row"><button type="submit" className="ad-btn ad-btn-primary" disabled={busy !== null}>Save swap</button><button type="button" className="ad-btn ad-btn-ghost" onClick={() => setSwap(null)}>Cancel</button></div>
              </form>
            )}
          </section>

          {rejecting && (
            <form className="ad-inline-form ad-reject" onSubmit={async e => { e.preventDefault(); if (await act({ type: 'reject', reason: reason === 'other' ? otherReason : reason }, 'reject')) setRejecting(false); }}>
              <p className="ad-form-title">Why can’t you do it? The customer sees this.</p>
              {REJECT_REASONS.map(r => <label key={r} className="ad-radio"><input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>)}
              <label className="ad-radio"><input type="radio" name="reason" checked={reason === 'other'} onChange={() => setReason('other')} /> Something else</label>
              {reason === 'other' && <input value={otherReason} maxLength={200} autoFocus placeholder="Short note for the customer" onChange={e => setOtherReason(e.target.value)} aria-label="Reason" />}
              <div className="ad-row"><button type="submit" className="ad-btn ad-btn-danger" disabled={busy !== null}>Reject order</button><button type="button" className="ad-btn ad-btn-ghost" onClick={() => setRejecting(false)}>Back</button></div>
            </form>
          )}

          {ageCheck && (
            <div className="ad-inline-form ad-c25" role="group" aria-labelledby="ad-c25-title">
              <p id="ad-c25-title" className="ad-form-title"><ShieldCheck size={18} aria-hidden="true" /> Challenge 25</p>
              <p>Does the person collecting look under 25? If so, check photo ID (driving licence, passport or PASS card) before handing over the 18+ items.{cardHeld(order) ? ' The card is charged only for what you hand over.' : ''}</p>
              <div className="ad-row ad-row-stack">
                <button type="button" className="ad-btn ad-btn-primary" disabled={busy !== null} onClick={async () => { if (await act({ type: 'collected', ageCheck: 'id-checked' }, 'collected')) setAgeCheck(false); }}>Over 18 or ID checked: hand over everything</button>
                <button type="button" className="ad-btn ad-btn-danger" disabled={busy !== null} onClick={async () => { if (await act({ type: 'collected', ageCheck: 'removed' }, 'collected')) setAgeCheck(false); }}>No ID: keep the 18+ items back</button>
                <button type="button" className="ad-btn ad-btn-ghost" onClick={() => setAgeCheck(false)}>Back</button>
              </div>
            </div>
          )}

          {tillResult && <p className="ad-alert is-ok" role="status"><Check size={18} aria-hidden="true" /> {tillResult}</p>}

          {captureFailed && (
            <div className="ad-inline-form ad-reject" role="alert" aria-labelledby="ad-capture-title">
              <p id="ad-capture-title" className="ad-form-title"><TriangleAlert size={18} aria-hidden="true" /> The card couldn’t be charged</p>
              <p>Stripe said: “{captureFailed.message.trim().replace(/\.+$/, '')}.” Tap below to release the hold on their card. It checks with Stripe that the card wasn’t charged after all, then tells you what to take at the till.</p>
              <div className="ad-row ad-row-stack">
                <button type="button" className="ad-btn ad-btn-primary" disabled={busy !== null} onClick={() => act({ type: 'collected', ...(captureFailed.ageCheck ? { ageCheck: captureFailed.ageCheck } : {}), payAtTill: true }, 'collected')}>{busy === 'collected' ? <LoaderCircle size={18} className="cc-spin" aria-hidden="true" /> : null} Release the card, pay at the till</button>
                <button type="button" className="ad-btn ad-btn-ghost" onClick={() => setCaptureFailed(null)}>Back</button>
              </div>
            </div>
          )}

          {!rejecting && !ageCheck && !captureFailed && (
            <div className="ad-actions">
              {order.status === 'requested' && <>
                <ActionButton primary busy={busy === 'accept'} onClick={() => act({ type: 'accept' }, 'accept')} icon={<Check size={20} />}>Accept order</ActionButton>
                <ActionButton busy={false} onClick={() => setRejecting(true)} icon={<Ban size={18} />} tone="bad">Can’t do it</ActionButton>
              </>}
              {order.status === 'accepted' && <>
                <ActionButton primary busy={busy === 'start-picking'} onClick={() => act({ type: 'start-picking' }, 'start-picking')} icon={<ShoppingBag size={20} />}>Start packing</ActionButton>
                <ActionButton busy={busy === 'ready'} onClick={() => act({ type: 'ready' }, 'ready')} icon={<PackageCheck size={18} />}>Mark ready</ActionButton>
                <ActionButton busy={false} onClick={() => setRejecting(true)} icon={<Ban size={18} />} tone="bad">Can’t do it</ActionButton>
              </>}
              {order.status === 'picking' && <>
                <ActionButton primary busy={busy === 'ready'} onClick={() => act({ type: 'ready' }, 'ready')} icon={<PackageCheck size={20} />}>Packed: mark ready</ActionButton>
                <ActionButton busy={false} onClick={() => setRejecting(true)} icon={<Ban size={18} />} tone="bad">Can’t do it</ActionButton>
              </>}
              {order.status === 'ready' && <>
                <ActionButton primary busy={busy === 'collected'} onClick={() => (age ? setAgeCheck(true) : act({ type: 'collected' }, 'collected'))} icon={cardHeld(order) ? <CreditCard size={20} /> : <Store size={20} />}>
                  {cardHeld(order) ? (age ? 'Collected: check ID, then charge the card' : `Collected: charge card ${formatPence(chargeNow(order))}`) : 'Collected and paid'}
                </ActionButton>
                <ActionButton busy={busy === 'no-show'} onClick={() => act({ type: 'no-show' }, 'no-show')} icon={<Clock size={18} />} disabled={!holdPassed}>{holdPassed ? 'Not collected (no-show)' : `No-show after ${clockLabel(new Date(order.holdUntil))}`}</ActionButton>
              </>}
            </div>
          )}

          <section className="ad-block" aria-labelledby="ad-messages">
            <h3 id="ad-messages">Messages</h3>
            {order.notifications.length === 0 ? <p className="ad-muted">{order.status === 'requested' ? 'Sending…' : 'No messages sent for this order.'}</p> : (
              <ul className="ad-log">
                {order.notifications.slice().reverse().map((n, i) => <LogEntry key={`${n.at}-${i}`} entry={n} now={now} />)}
              </ul>
            )}
            <div className="ad-row ad-row-wrap">
              {detail && setup.shopWhatsAppFull && order.status === 'requested' && (
                <a className="ad-btn ad-btn-soft" href={detail.whatsapp.shop.link} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" /> Forward to the shop’s WhatsApp</a>
              )}
              <a className="ad-btn ad-btn-soft" href={`/api/collect/admin/preview/${order.code}?kind=${order.status === 'requested' ? 'received' : order.status === 'ready' ? 'ready' : order.status === 'rejected' ? 'rejected' : order.status === 'cancelled' ? 'cancelled' : 'accepted'}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} aria-hidden="true" /> See the customer’s email
              </a>
            </div>
          </section>

          <section className="ad-block" aria-labelledby="ad-history">
            <h3 id="ad-history">History</h3>
            <ol className="ad-history">
              {order.history.slice().reverse().map((h, i) => (
                <li key={`${h.at}-${i}`}><span>{clockLabel(new Date(h.at))}</span><span>{h.status === 'edited' ? 'Changed' : STATUS_LABEL[h.status]}{h.by === 'customer' ? ' by the customer' : ''}{h.note ? `: ${h.note}` : ''}</span></li>
              ))}
            </ol>
          </section>
        </div>
      </aside>
    </div>
  );
}

function LineButton({ active, onClick, label, icon, disabled, tone }: { active: boolean; onClick: () => void; label: string; icon: ReactNode; disabled?: boolean; tone?: 'bad' }) {
  return <button type="button" className={`ad-line-btn${active ? ' is-active' : ''}${tone ? ` is-${tone}` : ''}`} aria-pressed={active} onClick={onClick} disabled={disabled}>{icon}<span>{label}</span></button>;
}

function ActionButton({ children, onClick, busy, primary, icon, tone, disabled }: { children: ReactNode; onClick: () => void; busy: boolean; primary?: boolean; icon: ReactNode; tone?: 'bad'; disabled?: boolean }) {
  return (
    <button type="button" className={`ad-btn ${primary ? 'ad-btn-primary ad-btn-big' : tone === 'bad' ? 'ad-btn-ghost ad-btn-ghost-bad' : 'ad-btn-ghost'}`} onClick={onClick} disabled={busy || disabled} aria-busy={busy || undefined}>
      {busy ? <LoaderCircle size={18} className="cc-spin" aria-hidden="true" /> : icon}{children}
    </button>
  );
}

function LogEntry({ entry, now }: { entry: NotificationEntry; now: Date }) {
  const Icon = entry.channel === 'email' ? Mail : entry.channel === 'push' ? Bell : MessageCircle;
  const channel = entry.channel === 'email' ? 'Email' : entry.channel === 'push' ? 'Phone alert' : 'WhatsApp';
  return (
    <li className={`ad-log-entry ${entry.ok ? 'is-ok' : entry.skipped ? 'is-skipped' : 'is-bad'}`}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <p><strong>{channel}: {KIND_LABEL[entry.kind] ?? entry.kind}</strong> to {entry.to}</p>
        <small>{entry.ok ? `Sent ${ago(entry.at, now)}` : entry.skipped ? `Not sent: ${entry.error}` : `Failed: ${entry.error}`}</small>
      </div>
      <span className="ad-log-state" aria-hidden="true">{entry.ok ? <Check size={16} /> : entry.skipped ? <Info size={16} /> : <TriangleAlert size={16} />}</span>
    </li>
  );
}

// ---------------------------------------------------------------- set-up

const PERMISSION_TEXT: Record<KeyPermission, string> = { ok: 'Allowed', missing: 'Missing: set it to Write on the key in Stripe', 'bad-key': 'Stripe refused the key', unknown: 'Couldn’t check' };

function SetupPanel({ setup, keyCheck, alerts, paused, onClose, onSignOut, onKeyChecked, latest }: {
  setup: Setup; keyCheck: KeyCheck | null; alerts: Alerts; paused: boolean;
  onClose: () => void; onSignOut: () => void; onKeyChecked: () => void; latest: string | null;
}) {
  const [emailTo, setEmailTo] = useState('');
  const [result, setResult] = useState<{ channel: string; ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ endpoint: string; label: string; addedAt: string | null }[] | null>(null);
  const [checked, setChecked] = useState<KeyCheck | null>(keyCheck);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadDevices = useCallback(async () => {
    const res = await fetch('/api/collect/admin/push', { cache: 'no-store' }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setDevices(Array.isArray(body.devices) ? body.devices : []);
  }, []);
  useEffect(() => { void loadDevices(); }, [loadDevices, alerts.endpoint]);

  const test = async (channel: 'email' | 'whatsapp') => {
    setBusy(channel);
    setResult(null);
    try {
      const res = await fetch('/api/collect/admin/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel, to: channel === 'email' ? emailTo : '' }) });
      const body = await res.json().catch(() => ({}));
      const sent = res.ok && body.result?.ok;
      setResult({
        channel, ok: Boolean(sent),
        text: sent ? (channel === 'email' ? 'Test email sent. Check the inbox (and junk folder).' : 'Test WhatsApp sent to the shop phone.')
          : body.result?.error ?? (body.error === 'invalid-email' ? 'Please enter an email address.' : body.error === 'rate-limited' ? 'Too many tests. Wait a minute.' : 'That didn’t send.'),
      });
    } finally {
      setBusy(null);
    }
  };

  const testAlert = async (only?: string) => {
    setBusy('push');
    setResult(null);
    try {
      const res = await fetch('/api/collect/admin/push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(only ? { endpoint: only } : {}) });
      const body = await res.json().catch(() => ({}));
      const sent = res.ok && body.result?.ok;
      setResult({
        channel: 'push', ok: Boolean(sent),
        text: sent ? 'Test alert sent. It should pop up within a few seconds, also with the screen locked.'
          : body.error === 'no-devices' ? 'No device has alerts turned on yet.' : body.error === 'rate-limited' ? 'Too many tests. Wait a minute.' : body.result?.error ?? 'That didn’t send.',
      });
    } finally {
      setBusy(null);
    }
  };

  const removeDevice = async (endpoint: string) => {
    if (endpoint === alerts.endpoint) { await alerts.disable(); } else {
      await fetch('/api/collect/admin/push/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint }) }).catch(() => null);
    }
    void loadDevices();
  };

  const checkKey = async () => {
    setBusy('stripe');
    try {
      const res = await fetch('/api/collect/admin/stripe/check', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.keyCheck) { setChecked(body.keyCheck); onKeyChecked(); }
      else setResult({ channel: 'stripe', ok: false, text: body.error === 'rate-limited' ? 'Checked a lot just now. Try again in a few minutes.' : 'Couldn’t ask Stripe right now. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const os = typeof window === 'undefined' ? 'desktop' : platform();
  const previewHref = `/api/collect/admin/preview/${latest ?? 'SAMPLE'}?kind=received`;
  const keyGood = checked ? keyOk(checked) : false;
  return (
    <div className="ad-drawer-backdrop" onClick={onClose}>
      <aside className="ad-drawer ad-setup" role="dialog" aria-modal="true" aria-labelledby="ad-setup-title" onClick={e => e.stopPropagation()}>
        <header className="ad-drawer-head">
          <div><p className="ad-drawer-eyebrow">Click &amp; collect</p><h2 id="ad-setup-title">Set-up and tests</h2></div>
          <button type="button" className="ad-icon-btn" onClick={onClose} aria-label="Close" autoFocus><X size={22} /></button>
        </header>
        <div className="ad-drawer-body">
          {setup.mode === 'preview' ? (
            <SetupRow ok icon={<Info size={18} />} title="Test site">
              {setup.catalogue.fixture ? 'Sample catalogue' : 'Real catalogue'} ({setup.catalogue.items} items, {setup.catalogue.version}). Every order is marked DEMO and no real money moves.
            </SetupRow>
          ) : (
            <SetupRow ok={setup.live.ok} icon={setup.opensAt ? <CalendarClock size={18} /> : <Store size={18} />}
              title={!setup.live.ok ? 'Live, but not ready' : setup.opensAt ? 'Staff only for now' : paused ? 'Live, paused' : 'Open to customers'}>
              {!setup.live.ok ? setup.live.reasons.join('; ')
                : setup.opensAt ? <>Customers can order from {longWhen(setup.opensAt)}. Until then the order page only opens for staff signed in on this screen, so you can place a real order to try it.</>
                  : paused ? 'New orders are paused. Tap “Paused” at the top to take orders again.' : 'Taking real orders.'}
            </SetupRow>
          )}

          <SetupRow ok={alerts.state === 'on'} icon={alerts.state === 'on' ? <BellRing size={18} /> : <BellOff size={18} />} title={alerts.state === 'on' ? 'Phone alerts are on for this device' : 'Phone alerts are off on this device'}>
            {alerts.state === 'needs-install' ? (
              <>On iPhone and iPad, alerts need this page on your Home Screen first: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>, open <strong>Coco orders</strong> from there, sign in and turn alerts on. It needs iOS 16.4 or later.</>
            ) : alerts.state === 'unsupported' ? (
              <>This browser can’t show alerts with the screen locked. Use Chrome on Android, or Safari on an iPhone from the Home Screen.</>
            ) : alerts.state === 'denied' ? (
              <>Alerts are blocked for this site. {os === 'ios' ? 'Open Settings, then Notifications, then Coco orders, and allow them.' : os === 'android' ? 'Tap the icon next to the address, then Permissions, and allow notifications.' : 'Allow notifications for this site in the browser’s settings.'} Then come back here.</>
            ) : alerts.state === 'on' ? (
              <>New orders pop up with the phone’s notification sound, also with the screen locked. {os === 'ios' ? 'iPhone alerts follow the ringer switch and Focus, so keep the ringer on and allow Coco orders in any Focus.' : os === 'android' ? 'If they ever stop, check battery saver isn’t restricting Chrome.' : 'On a computer they show while the browser is open.'}</>
            ) : (
              <>Turn them on and new orders pop up on this device with its notification sound, also with the screen locked. With this page open it also chimes every 20 seconds until someone opens the order.</>
            )}
            {alerts.error && <p className="ad-error" role="alert">{alerts.error}</p>}
            <div className="ad-test">
              {(alerts.state === 'off' || alerts.state === 'denied') && <button type="button" className={alerts.state === 'off' ? 'ad-btn ad-btn-primary' : 'ad-btn ad-btn-soft'} onClick={() => void alerts.enable()} disabled={alerts.busy}>{alerts.busy ? <LoaderCircle size={16} className="cc-spin" /> : <BellRing size={16} aria-hidden="true" />} {alerts.state === 'off' ? 'Turn on alerts here' : 'Try again'}</button>}
              {alerts.state === 'on' && <button type="button" className="ad-btn ad-btn-soft" onClick={() => void testAlert(alerts.endpoint ?? undefined)} disabled={busy !== null}>{busy === 'push' ? <LoaderCircle size={16} className="cc-spin" /> : <Send size={16} aria-hidden="true" />} Send a test alert</button>}
            </div>
            {devices && devices.length > 0 && (
              <ul className="ad-devices" aria-label="Devices with alerts">
                {devices.map(d => (
                  <li key={d.endpoint}>
                    <Smartphone size={16} aria-hidden="true" />
                    <span>{d.label}{d.endpoint === alerts.endpoint ? <em> (this device)</em> : null}{d.addedAt ? <small>since {dayLabel(londonDayKey(new Date(d.addedAt)), new Date())}</small> : null}</span>
                    <button type="button" className="ad-icon-btn" onClick={() => void removeDevice(d.endpoint)} aria-label={`Stop alerts on ${d.label}`}><Trash2 size={16} /></button>
                  </li>
                ))}
              </ul>
            )}
            {devices && devices.length > 1 && <div className="ad-test"><button type="button" className="ad-btn ad-btn-soft" onClick={() => void testAlert()} disabled={busy !== null}><Send size={16} aria-hidden="true" /> Test every device</button></div>}
            {alerts.wakeSupported && (
              <label className="ad-switch"><input type="checkbox" checked={alerts.awake} onChange={e => alerts.setAwake(e.target.checked)} /> <Sun size={16} aria-hidden="true" /> Keep this screen on while the orders page is open</label>
            )}
          </SetupRow>

          {setup.card ? (
            <SetupRow ok={!checked || keyGood} icon={<CreditCard size={18} />} title={setup.card.mode === 'live' ? 'Card payments are on' : 'Card payments are on (Stripe test mode)'}>
              The card is held at checkout and charged when the order is collected, only for what is handed over. Rejected, cancelled and not-collected orders are released, so nothing is charged.
              {!setup.card.vapes && ' Baskets with vapes pay in store until Stripe approves vape sales.'}
              <div className="ad-keycheck">
                <p><KeyRound size={16} aria-hidden="true" /> <strong>Stripe key</strong> {checked ? <small>checked {ago(checked.at, new Date())}</small> : <small>not checked yet</small>}</p>
                {checked && (
                  <ul>
                    <li className={checked.checkout === 'ok' ? 'is-ok' : 'is-bad'}>Checkout Sessions (payment page): {PERMISSION_TEXT[checked.checkout]}</li>
                    <li className={checked.payments === 'ok' ? 'is-ok' : 'is-bad'}>PaymentIntents (charge or release): {PERMISSION_TEXT[checked.payments]}</li>
                    <li className={checked.webhooks === 'ok' ? 'is-ok' : 'is-bad'}>Webhook Endpoints (payment backup): {PERMISSION_TEXT[checked.webhooks]}</li>
                  </ul>
                )}
                <button type="button" className="ad-btn ad-btn-soft" onClick={() => void checkKey()} disabled={busy !== null}>{busy === 'stripe' ? <LoaderCircle size={16} className="cc-spin" /> : <KeyRound size={16} aria-hidden="true" />} Check the key now</button>
                <small className="ad-muted">This asks Stripe what the key may do. It makes no payment.</small>
              </div>
            </SetupRow>
          ) : (
            <SetupRow ok={setup.mode === 'preview'} icon={<CreditCard size={18} />} title="Card payments are off">
              Customers pay in store when they collect.{setup.mode === 'live' ? <> To take cards online, add <code>STRIPE_SECRET_KEY</code> (a live key) for Production in Vercel, then redeploy.</> : ' The test site has no Stripe key, so card payment isn’t offered here.'}
            </SetupRow>
          )}

          <SetupRow ok={setup.storage === 'redis'} icon={<Database size={18} />} title={setup.storage === 'redis' ? 'Orders saved in Redis' : setup.storageIssue ? 'Can’t reach the database' : 'No database connected'}>
            {setup.storage === 'redis' ? 'Orders survive restarts and every device sees the same list.'
              : setup.storageIssue ? <>Redis is set up in Vercel, but this server can’t reach it{setup.storageError ? <> (<code>{setup.storageError}</code>)</> : null}, so the demo is keeping orders in memory. Usually the database was deleted or its address is wrong: in Vercel’s Storage tab, connect the Upstash database to this project again, then redeploy.</>
                : 'Orders live in the server’s memory, so they can vanish when Vercel restarts it. Connect Upstash Redis to the project in Vercel’s Storage tab.'}
          </SetupRow>
          <SetupRow ok={Boolean(setup.email)} icon={<Mail size={18} />} title={setup.email ? 'Order emails are on' : 'Order emails are off'}>
            {setup.email ? <>Sent by Resend from <code>{setup.email.from}</code>{setup.shopEmail ? <>, with a copy of each new order to <code>{setup.shopEmail}</code></> : null}.{setup.email.sandboxSender ? ' Until the shop’s domain is verified in Resend, emails only reach the address the Resend account was made with.' : ' If a test says the domain isn’t verified, the DNS records in Namecheap are still spreading: try again later.'}</> : <>Add <code>RESEND_API_KEY</code> in Vercel’s environment variables, then redeploy.</>}
            {setup.email && (
              <form className="ad-test" onSubmit={e => { e.preventDefault(); void test('email'); }}>
                <label className="ad-sr" htmlFor="ad-test-email">Send a test email to</label>
                <input id="ad-test-email" type="email" placeholder="Email address" value={emailTo} onChange={e => setEmailTo(e.target.value)} />
                <button type="submit" className="ad-btn ad-btn-soft" disabled={busy !== null}>{busy === 'email' ? <LoaderCircle size={16} className="cc-spin" /> : <Send size={16} aria-hidden="true" />} Send test</button>
              </form>
            )}
          </SetupRow>
          {result && <p className={`ad-alert ${result.ok ? 'is-ok' : ''}`} role="status">{result.ok ? <Check size={18} aria-hidden="true" /> : <TriangleAlert size={18} aria-hidden="true" />} {result.text}</p>}
          <SetupRow ok icon={<MessageCircle size={18} />} title={setup.whatsapp ? `WhatsApp alerts are on (${setup.whatsapp.provider === 'meta' ? 'Meta' : 'Twilio'})` : 'WhatsApp alerts (optional)'}>
            {setup.whatsapp
              ? <>New orders go to {setup.shopWhatsApp ?? 'nobody (no shop number)'}. {setup.whatsapp.provider === 'meta' ? 'Meta’s test number only delivers within 24 hours of the shop phone’s last message to it, so send it a “hi” if alerts stop.' : setup.whatsapp.sandbox ? 'Twilio’s sandbox needs the shop phone to re-join every 3 days.' : ''}</>
              : <>Not set up, and not needed: phone alerts cover new orders. Each order still has a button that opens a ready-made WhatsApp message.</>}
            {setup.whatsapp && setup.shopWhatsApp && (
              <div className="ad-test"><button type="button" className="ad-btn ad-btn-soft" onClick={() => test('whatsapp')} disabled={busy !== null}>{busy === 'whatsapp' ? <LoaderCircle size={16} className="cc-spin" /> : <Send size={16} aria-hidden="true" />} Send a test to the shop phone</button></div>
            )}
          </SetupRow>
          <SetupRow ok={!setup.demoPin} icon={<Lock size={18} />} title={setup.demoPin ? 'Using the demo PIN' : 'Staff PIN is set'}>
            {setup.demoPin ? <>The PIN is 2468 on preview links. Set <code>COLLECT_STAFF_PIN</code> in Vercel to choose your own.</> : 'Staff sign in with the PIN from COLLECT_STAFF_PIN.'}
          </SetupRow>
          {!standaloneNow() && alerts.state !== 'unsupported' && (
            <p className="ad-muted"><Smartphone size={14} aria-hidden="true" /> Tip: add this page to your Home Screen and it opens like an app, called Coco orders.</p>
          )}
          <div className="ad-row ad-row-wrap">
            <a className="ad-btn ad-btn-soft" href={previewHref} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> See the order email</a>
            <a className="ad-btn ad-btn-soft" href="/collect" target="_blank" rel="noopener noreferrer"><Store size={16} aria-hidden="true" /> Open the customer side</a>
            <button type="button" className="ad-btn ad-btn-soft" onClick={onSignOut}><LogOut size={16} aria-hidden="true" /> Sign out</button>
          </div>
        </div>
      </aside>
    </div>
  );
}

const standaloneNow = () => typeof window !== 'undefined' && standalone();

function SetupRow({ ok, icon, title, children }: { ok: boolean; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className={`ad-setup-row ${ok ? 'is-ok' : 'is-warn'}`}>
      <span className="ad-setup-icon" aria-hidden="true">{icon}</span>
      <div><h3>{title}</h3><div className="ad-setup-text">{children}</div></div>
      <span className="ad-setup-state" aria-label={ok ? 'Ready' : 'Needs attention'}>{ok ? <Check size={16} /> : <TriangleAlert size={16} />}</span>
    </section>
  );
}

