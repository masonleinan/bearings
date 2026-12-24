// Keeps a copy of Bearings so it opens without a connection.
// Always tries the network first, so updates show up as soon as you're online.

const CACHE = 'bearings-v39';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/budget.js', 'js/plans.js', 'js/afford.js', 'js/cash.js', 'js/common.js', 'js/config.js', 'js/crypto.js', 'js/dates.js', 'js/db.js', 'js/editors.js', 'js/icons.js',
  'js/merge.js', 'js/money.js', 'js/palette.js', 'js/plan.js', 'js/repeat.js', 'js/done.js', 'js/rows.js', 'js/store.js', 'js/sync.js', 'js/gcal.js', 'js/google.js', 'js/alerts.js', 'js/school.js', 'js/life.js', 'js/magnetism.js', 'js/tree.js', 'js/needs.js', 'js/jump.js', 'js/aside.js',
  'js/quick.js', 'js/quickscan.js', 'js/quickwords.js', 'js/quickcheck.js', 'js/holidays.js', 'js/connection.js', 'js/damage.js', 'js/keys.js',
  'js/views/life.js', 'js/views/planedit.js', 'js/views/pastedit.js', 'js/views/tree.js', 'js/views/planning.js', 'js/records.js', 'js/views/records.js', 'js/oauth.js', 'oauth.html',
  'js/timing.js', 'js/ui.js', 'js/undo.js', 'js/notify.js',
  'js/views/today.js', 'js/views/week.js', 'js/views/month.js', 'js/views/year.js', 'js/views/calendar.js',
  'js/views/tasks.js', 'js/views/quickadd.js', 'js/views/money.js', 'js/views/money-bits.js', 'js/views/budget.js', 'js/views/plans.js', 'js/views/afford.js', 'js/views/cash.js', 'js/views/categories.js',
  'js/views/lock.js', 'js/views/settings.js', 'js/views/damaged.js', 'js/views/keynews.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // Files are checked with the server each time (a quick "not modified" when nothing changed),
  // so an update shows up right away instead of after the browser's 10-minute cache.
  // Page loads go through as they are, so redirects keep working.
  const fresh = req.mode === 'navigate' ? fetch(req) : fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
  e.respondWith(
    fresh
      .then((res) => {
        // Google's answer comes back in oauth.html's address, so that page load is never kept.
        if (res.ok && !new URL(req.url).pathname.endsWith('/oauth.html')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined)),
      ),
  );
});

/* ---------- Notifications ---------- */

// A reminder from your sync server: { id, iv, ct }. Its words were sealed by your devices with a
// key the server doesn't have; js/notify.js keeps a copy of that key here for this.

function localKey() {
  return new Promise((resolve) => {
    const req = indexedDB.open('bearings-notify', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv', { keyPath: 'id' });
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction('kv').objectStore('kv').get('key');
      get.onsuccess = () => {
        db.close();
        resolve(get.result?.value || null);
      };
      get.onerror = () => {
        db.close();
        resolve(null);
      };
    };
  });
}

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function words(data) {
  const fallback = { t: 'Bearings', b: 'You have a reminder. Open Bearings to see it.', u: './#today' };
  try {
    const msg = data.json();
    const key = await localKey();
    if (!key) return { ...fallback, id: msg.id };
    const k = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(msg.iv) }, k, bytes(msg.ct));
    return { ...JSON.parse(new TextDecoder().decode(plain)), id: msg.id };
  } catch {
    return fallback;
  }
}

self.addEventListener('push', (e) => {
  e.waitUntil(
    (e.data ? words(e.data) : Promise.resolve(null)).then((w) => {
      const n = w || { t: 'Bearings', b: 'You have a reminder. Open Bearings to see it.', u: './#today' };
      return self.registration.showNotification(n.t || 'Bearings', {
        body: n.b,
        tag: n.id || undefined,
        icon: 'icon-192.png',
        badge: 'icon-192.png',
        data: { url: new URL(n.u || './#today', self.registration.scope).href },
      });
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      if (open) return open.focus().then((c) => (c || open).navigate?.(url).catch(() => {}));
      return self.clients.openWindow(url);
    }),
  );
});
