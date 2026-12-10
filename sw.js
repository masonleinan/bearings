// Keeps a copy of Bearings so it opens without a connection.
// Always tries the network first, so updates show up as soon as you're online.

const CACHE = 'bearings-v25';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/budget.js', 'js/plans.js', 'js/afford.js', 'js/cash.js', 'js/common.js', 'js/config.js', 'js/crypto.js', 'js/dates.js', 'js/db.js', 'js/editors.js', 'js/icons.js',
  'js/merge.js', 'js/money.js', 'js/palette.js', 'js/plan.js', 'js/repeat.js', 'js/done.js', 'js/rows.js', 'js/store.js', 'js/sync.js', 'js/gcal.js', 'js/google.js', 'js/alerts.js', 'js/school.js', 'js/life.js', 'js/views/life.js', 'js/records.js', 'js/views/records.js', 'js/oauth.js', 'oauth.html',
  'js/timing.js', 'js/ui.js', 'js/undo.js',
  'js/views/today.js', 'js/views/week.js', 'js/views/month.js', 'js/views/year.js', 'js/views/calendar.js',
  'js/views/tasks.js', 'js/views/money.js', 'js/views/money-bits.js', 'js/views/budget.js', 'js/views/plans.js', 'js/views/afford.js', 'js/views/cash.js', 'js/views/categories.js',
  'js/views/lock.js', 'js/views/settings.js',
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
