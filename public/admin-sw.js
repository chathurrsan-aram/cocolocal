// Coco Local staff screen: shows click & collect alerts sent by Web Push, also with the screen
// locked. Scope /admin only. It caches nothing, so the orders page is always fresh.
// The server encrypts each alert for this device (src/lib/collect/push.ts).

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const ICON = '/admin-icons/icon-192.png';
const BADGE = '/admin-icons/badge-96.png';

function safeUrl(url) {
  return typeof url === 'string' && url.startsWith('/admin') ? url : '/admin';
}

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Coco Local orders', body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Coco Local orders';
  const code = typeof data.code === 'string' ? data.code : null;
  event.waitUntil((async () => {
    // An open staff screen refreshes at once (and chimes itself).
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) client.postMessage({ type: 'collect-push', code, kind: data.kind || null });
    // Always show the alert: phones only allow push messages that the person can see.
    await self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      tag: typeof data.tag === 'string' && data.tag ? data.tag : 'collect',
      renotify: true,
      requireInteraction: data.kind === 'shop-new',
      vibrate: [300, 120, 300, 120, 600],
      icon: ICON,
      badge: BADGE,
      timestamp: Date.now(),
      data: { url: safeUrl(data.url), code },
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const { url = '/admin', code = null } = event.notification.data || {};
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const screen = open.find(c => new URL(c.url).pathname.startsWith('/admin'));
    if (screen) {
      await screen.focus();
      screen.postMessage({ type: 'collect-open', code });
      return;
    }
    await self.clients.openWindow(safeUrl(url));
  })());
});

// The browser can swap a device's push address now and then: sign the new one up straight away.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    const old = event.oldSubscription;
    const key = old && old.options ? old.options.applicationServerKey : null;
    const sub = event.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
    if (!sub) return;
    await fetch('/api/collect/admin/push', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), label: 'Staff device (renewed)', replaces: old ? old.endpoint : null }),
    }).catch(() => null);
  })());
});
