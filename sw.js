// БАРС · Service Worker: офлайн-кеш + push + обробка сповіщень
const CACHE = 'bars-energy-heat-v5';
const CONFIG_CACHE = 'bars-config';
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== CONFIG_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isPage = req.mode === 'navigate' || req.url.endsWith('index.html');
  if (isPage) {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
    );
  } else {
    e.respondWith(caches.match(req).then(r => r || fetch(req)));
  }
});

// Fallback: якщо push прийшов без вмісту, забираємо текст із Worker (з повторами через затримку KV)
async function fetchDueWithRetry() {
  try {
    const cfgRes = await (await caches.open(CONFIG_CACHE)).match('config');
    if (!cfgRes) return [];
    const cfg = await cfgRes.json();
    if (!cfg.url || !cfg.id || !cfg.token) return [];
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(`${cfg.url}/due?id=${encodeURIComponent(cfg.id)}&token=${encodeURIComponent(cfg.token)}`);
        if (r.ok) {
          const j = await r.json();
          if (j.due && j.due.length) return j.due;
        }
      } catch (err) {}
      await new Promise(res => setTimeout(res, 2000));
    }
  } catch (err) {}
  return [];
}

// Push від Worker: вміст зашифрований усередині push; запасний шлях — запит GET /due
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let items = [];
    try {
      if (e.data) {
        const p = e.data.json();
        if (p && Array.isArray(p.items)) items = p.items;
      }
    } catch (err) {}
    if (!items.length) items = await fetchDueWithRetry();

    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = wins.some(w => w.visibilityState === 'visible');
    wins.forEach(w => w.postMessage({ type: 'push', count: items.length, visible }));
    // Застосунок на екрані — він сам показує банер і звук, дублювати не треба
    if (visible) return;

    if (!items.length) {
      items = [{ key: 'generic', title: 'БАРС: є нагадування', text: 'Відкрийте застосунок, щоб переглянути.' }];
    }
    await Promise.all(items.slice(-5).map(it => self.registration.showNotification(it.title || 'БАРС', {
      body: it.text || '',
      tag: 'bars-' + (it.key || 'alert') + (it.key === 'test' ? '-' + Date.now() : ''),
      renotify: true,
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      vibrate: [200, 100, 200],
      requireInteraction: true
    })));
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) return c.focus();
      }
      return self.clients.openWindow('./index.html');
    })
  );
});
