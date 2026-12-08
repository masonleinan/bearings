// Keeps a copy of Bearings so it opens without a connection.
// Always tries the network first, so updates show up as soon as you're online.

const CACHE = 'bearings-v2';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/common.js', 'js/crypto.js', 'js/dates.js', 'js/db.js', 'js/editors.js', 'js/icons.js',
  'js/palette.js', 'js/plan.js', 'js/rows.js', 'js/store.js', 'js/timing.js', 'js/ui.js',
  'js/views/today.js', 'js/views/week.js', 'js/views/tasks.js', 'js/views/categories.js',
  'js/views/lock.js', 'js/views/settings.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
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
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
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
