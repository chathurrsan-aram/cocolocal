// Browser side of the staff phone alerts: the service worker (public/admin-sw.js) shows the alert,
// even with the screen locked, and this file signs the device up for it. No dependencies.

export const SW_URL = '/admin-sw.js';
export const SW_SCOPE = '/admin';

export type PushState =
  /** This browser can't do Web Push at all. */
  | 'unsupported'
  /** iPhone or iPad in a Safari tab: alerts need the app on the Home Screen first (iOS 16.4+). */
  | 'needs-install'
  /** Alerts were blocked for this site in the browser or phone settings. */
  | 'denied'
  | 'off'
  | 'on';

export type Platform = 'ios' | 'android' | 'desktop';

export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'desktop';
}

/** Opened from the Home Screen (or installed), not in a browser tab. */
export function standalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
}

/** What the phone alerts button should offer, before asking the server anything. */
export function basePushState(): PushState {
  if (!pushSupported()) return platform() === 'ios' && !standalone() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'off';
}

/** A short name for this device in the staff screen's list ("Android phone, Chrome"). */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad'
      : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
        : /Windows/.test(ua) ? 'Windows PC' : /Mac/.test(ua) ? 'Mac' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? (standalone() ? 'Home Screen app' : 'Safari') : '';
  return browser ? `${device}, ${browser}` : device;
}

function b64urlToBytes(value: string) {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, publicKey: string) {
  const current = sub.options?.applicationServerKey;
  if (!current) return true; // older browsers don't say: assume it's ours
  const a = new Uint8Array(current), b = b64urlToBytes(publicKey);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export async function registerWorker() {
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
}

async function existing(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  return reg ? reg.pushManager.getSubscription() : null;
}

async function save(sub: PushSubscription) {
  const res = await fetch('/api/collect/admin/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), label: deviceLabel() }),
  });
  if (!res.ok) throw new Error(res.status === 401 ? 'Signed out: sign in again, then turn alerts on.' : 'The shop’s server didn’t accept this device. Try again.');
}

/**
 * On every visit: if this device already has alerts, tell the server again (it may have lost the
 * list, say after a database change), and quietly renew them if the site's key has changed.
 * A visit never signs a device up by itself, so "Stop alerts" stays stopped: only the tap does
 * (`create`, from enablePush). Returns the endpoint when this device is signed up.
 */
export async function refreshPush(publicKey: string, create = false): Promise<string | null> {
  if (!pushSupported() || (!create && Notification.permission !== 'granted')) return null;
  const reg = await registerWorker();
  let sub = await reg.pushManager.getSubscription();
  if (!sub && !create) return null;
  if (sub && !sameKey(sub, publicKey)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
    } catch (error) {
      throw new Error(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Alerts are blocked for this site. Allow notifications in the settings, then try again.'
        : 'This device couldn’t reach its notification service. Check it’s online, then try again.');
    }
  }
  await save(sub);
  return sub.endpoint;
}

/** Called from a tap: asks permission first (iPhone only allows that straight from a tap), then signs up. */
export async function enablePush(publicKey: string): Promise<{ state: PushState; endpoint: string | null }> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { state: permission === 'denied' ? 'denied' : 'off', endpoint: null };
  const endpoint = await refreshPush(publicKey, true);
  return { state: endpoint ? 'on' : 'off', endpoint };
}

/** Stops alerts on this device and takes it off the shop's list. */
export async function disablePush(): Promise<void> {
  const sub = await existing();
  if (!sub) return;
  await fetch('/api/collect/admin/push/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => null);
  await sub.unsubscribe().catch(() => false);
}

export async function currentEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null;
  return (await existing().catch(() => null))?.endpoint ?? null;
}
