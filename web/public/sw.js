/**
 * The service worker: a small program the browser keeps, even when the app is closed.
 *  1. It opens the app without internet, from a saved copy. The match itself is saved by the app (src/saved.ts).
 *  2. It shows wicket alerts.
 */
const CACHE = 'app-1';
const SLOW_MS = 4000;   // on a very weak connection, open the saved copy after this long

/** Saves the page and every file it asks for, then forgets the files of older versions. */
async function keep(page) {
  const cache = await caches.open(CACHE), html = await page.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  await cache.addAll(files.filter((f) => !have.has(f)));
  await cache.put('/', page);   // last, so a saved page always has its files
  for (const old of have) if (old !== '/' && !files.includes(old)) await cache.delete(old);
}

/** The newest page if the server answers, otherwise the saved one. So an update shows at once. */
async function open(event) {
  const saved = await caches.match('/');
  const fresh = fetch(event.request).then((res) => {
    if (!res.ok) throw new Error(String(res.status));   // the server is restarting
    event.waitUntil(keep(res.clone()).catch(() => {}));
    return res;
  });
  if (!saved) return fresh;
  return Promise.race([fresh.catch(() => saved), new Promise((done) => setTimeout(done, SLOW_MS, saved))]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(fetch('/', { cache: 'no-cache' }).then(keep));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;   // the browser does these itself
  if (request.mode === 'navigate') { if (url.pathname === '/') event.respondWith(open(event)); }
  else event.respondWith(caches.match(request).then((saved) => saved ?? fetch(request)));
});

self.addEventListener('push', (event) => {
  const { title, body } = event.data.json();
  // The same tag, so a new wicket takes the place of the last one and they never pile up.
  event.waitUntil(self.registration.showNotification(title, { body, tag: 'wicket', renotify: true, icon: '/icon-192.png' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(([app]) => (app ? app.focus() : self.clients.openWindow('/'))));
});
