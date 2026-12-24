// Lets Bearings open without a connection, and takes in new versions. Every version bumps CACHE.
//
// A page never runs files of two versions:
// - A version is fetched whole, into a place of its own, and only kept if its files add up to SUM. If the
//   connection drops partway, or the host still gives an old file or a page of its own, none of it is
//   kept and it's tried again later.
// - All the files of a page come from what this worker keeps, never from the network. So the saved copy
//   also opens when the host is down or answers with an error.
// - A new version waits until every open page has loaded all it needs (js/update.js asks for it).
//
// Only the files below are ever kept: no other address, and nothing anybody typed or was sent.

const CACHE = 'bearings-v40';
const SHELL = [
  './', 'styles.css', 'manifest.webmanifest',
  'icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
  'js/app.js', 'js/budget.js', 'js/plans.js', 'js/afford.js', 'js/cash.js', 'js/common.js', 'js/config.js', 'js/crypto.js', 'js/dates.js', 'js/db.js', 'js/editors.js', 'js/icons.js',
  'js/merge.js', 'js/money.js', 'js/palette.js', 'js/plan.js', 'js/repeat.js', 'js/done.js', 'js/rows.js', 'js/store.js', 'js/sync.js', 'js/gcal.js', 'js/google.js', 'js/alerts.js', 'js/school.js', 'js/life.js', 'js/magnetism.js', 'js/tree.js', 'js/needs.js', 'js/jump.js', 'js/aside.js',
  'js/quick.js', 'js/quickscan.js', 'js/quickwords.js', 'js/quickcheck.js', 'js/holidays.js', 'js/connection.js', 'js/damage.js', 'js/keys.js', 'js/format.js', 'js/update.js',
  'js/views/life.js', 'js/views/planedit.js', 'js/views/pastedit.js', 'js/views/tree.js', 'js/views/planning.js', 'js/records.js', 'js/views/records.js', 'js/oauth.js', 'oauth.html',
  'js/timing.js', 'js/ui.js', 'js/undo.js', 'js/notify.js',
  'js/views/today.js', 'js/views/week.js', 'js/views/month.js', 'js/views/year.js', 'js/views/calendar.js',
  'js/views/tasks.js', 'js/views/quickadd.js', 'js/views/money.js', 'js/views/money-bits.js', 'js/views/budget.js', 'js/views/plans.js', 'js/views/afford.js', 'js/views/cash.js', 'js/views/categories.js',
  'js/views/lock.js', 'js/views/settings.js', 'js/views/damaged.js', 'js/views/keynews.js',
];
// The number these files add up to. python tools/shell.py writes it.
const SUM = 'fc7ed3e469dc350ba10bdd9a4e78105266815d7ed4c0d68f9a7d7849dafd4e93';
const KEEP = `${CACHE}-${SUM.slice(0, 8)}`;

const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (data) => hex(await crypto.subtle.digest('SHA-256', data));

// A file as it is in git: Windows keeps its copy with other line ends.
function plainEnds(buffer) {
  const from = new Uint8Array(buffer);
  const to = new Uint8Array(from.length);
  let n = 0;
  for (let i = 0; i < from.length; i++) if (from[i] !== 13 || from[i + 1] !== 10) to[n++] = from[i];
  return to.subarray(0, n);
}

// The browser can give errors for the copies kept here, for one file or for everything. Bearings has to open
// all the same, and take in later versions, or it could never be put right. So a copy that gave an error
// counts as not whole, and then the network has to do. Once that can't either, the copies get another try.
const spoilt = new Set();
const names = () => caches.keys().then((all) => all.filter((k) => OURS.test(k)), () => []);
const inCopy = (path, name) => caches.match(path, { cacheName: name }).catch(() => { spoilt.add(name); return null; });

// The copies of Bearings here that are whole: this version's first, then the newest other one.
const OURS = /^bearings-v\d/;
async function wholeOnes() {
  const others = (await names()).filter((k) => k !== KEEP).reverse();
  const all = await Promise.all([KEEP, ...others].map(async (k) => (!spoilt.has(k) && (await inCopy('./', k)) ? k : null)));
  return all.filter(Boolean);
}

// Fetches this version and keeps it. swap: when there isn't room for it beside the copy that's in use, that
// one makes way. If there still isn't, this version runs all the same, from the network.
// Returns whether there was room.
async function fetchWhole(swap = false) {
  if ((await wholeOnes())[0] === KEEP) return true;
  const files = await Promise.all(SHELL.map(async (path) => {
    // Checked with the host each time, not taken from the browser's own 10-minute cache.
    const res = await fetch(path, { cache: 'no-cache', credentials: 'same-origin' });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    const body = await res.arrayBuffer();
    // Made anew: a page can't be opened from an answer that was redirected.
    const headers = new Headers(res.headers);
    for (const h of ['content-encoding', 'content-length', 'transfer-encoding']) headers.delete(h);
    return { path, body, headers };
  }));
  const lines = await Promise.all(files.map(async ({ path, body }) => `${await sha(path.endsWith('.png') ? body : plainEnds(body))} ${path}\n`));
  if ((await sha(new TextEncoder().encode(lines.join('')))) !== SUM) throw new Error('These files are not all of this version');
  if (await keep(files)) return true;
  if (!swap) return false;
  const had = await names();
  // From here on none of them is whole, so no page begins with one. Those that did get the rest first.
  await Promise.all(had.map(async (k) => (await caches.open(k)).delete('./'))).catch(() => {});
  await allLoaded();
  await Promise.all(had.map((k) => drop(k).catch(() => {})));
  return keep(files);
}

// Deletes a copy file by file. Deleted in one go, it takes up its room until every worker that used it has ended.
async function drop(name) {
  const c = await caches.open(name);
  await c.delete('./'); // it isn't whole any more
  await Promise.all((await c.keys()).map((r) => c.delete(r)));
  await caches.delete(name);
}

async function keep(files) {
  try {
    await caches.delete(KEEP); // from a try that was cut off
    const c = await caches.open(KEEP);
    // './' goes last, so a copy that has it is whole.
    const last = files.find((f) => f.path === './');
    for (const { path, body, headers } of [...files.filter((f) => f !== last), last]) await c.put(path, new Response(body, { headers }));
    spoilt.delete(KEEP);
    return true;
  } catch {
    await drop(KEEP).catch(() => {}); // half a copy would only take up the room that's left
    return false;
  }
}

self.addEventListener('install', (e) => e.waitUntil(fetchWhole(true)));

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== KEEP).map((k) => caches.delete(k))))
      .catch(() => {})
      .then(() => self.clients.claim()),
  );
});

// A page asks this version to take over. Any page that's still loading would get the rest of its files
// from here, so each has to answer first. One that doesn't (still loading, or asleep, or from
// before version 40) is left alone: this version then takes over once they're all closed.
// Pages of anything else at the same web address have no say in it.
self.addEventListener('message', (e) => {
  // A page that has loaded asks whether the copy for opening offline is still here. If not, it's made again.
  if (e.data === 'whole?') e.waitUntil(fetchWhole().then((ok) => e.ports[0]?.postMessage(ok ? 'whole' : 'no room'), () => {})); // no connection: next time
  if (e.data !== 'take over') return;
  e.waitUntil(allLoaded().then((yes) => (yes ? self.skipWaiting() : null)));
});
const allLoaded = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then((list) => Promise.all(list.filter((c) => c.url.startsWith(self.registration.scope)).map(hasLoaded)))
  .then((all) => all.every(Boolean));
const hasLoaded = (client) => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => resolve(true);
  setTimeout(() => resolve(false), 2000);
  client.postMessage('loaded?', [port2]);
});

const HOME = new URL('./', self.location).pathname;

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(HOME)) return;
  const path = url.pathname.slice(HOME.length);
  if (path === '' || path === 'index.html') e.respondWith(kept('./', req, e.resultingClientId));
  else if (SHELL.includes(path)) e.respondWith(isOurs(e).then((ours) => (!ours ? fetch(req) : req.mode === 'navigate' ? kept(path, req) : restOf(e.clientId, path, req))));
  else if (req.mode === 'navigate') e.respondWith(elsewhere(req));
});

// The checks use these files too, and have to get them as they are now.
async function isOurs(e) {
  const client = e.request.mode === 'navigate' ? null : await self.clients.get(e.clientId).catch(() => null);
  const path = client ? new URL(client.url).pathname.slice(HOME.length) : '';
  return path === '' || path === 'index.html' || SHELL.includes(path);
}

// Which copy each page here began with, or HOST. All its files come from there, also while a copy makes way
// for the next version. If its code is gone already, the page is still loading, and starts again with what
// there is now. Only then: a page that has all its code may have something half typed in it. And only once that
// copy isn't whole any more, so the page can't begin with it again and go round and round.
const began = new Map();
const HOST = 'host';
async function restOf(client, path, req) {
  const name = began.get(client);
  if (name === HOST) return fromHost(req);
  const file = name && (await inCopy(path, name));
  if (file) return file;
  const code = req.destination === 'script' || req.destination === 'style';
  if (!name || !code || (await wholeOnes()).includes(name)) return kept(path, req);
  began.delete(client);
  const page = await self.clients.get(client);
  await page?.navigate(page.url).catch(() => {});
  return Response.error();
}

// Not the browser's own 10-minute cache: that could still have files of the version before.
const fromHost = (req) => fetch(req, { cache: 'no-cache' }).catch((err) => { spoilt.clear(); throw err; });

// From the whole copy here. If this version's own made way for the next one, that one is whole too. Without
// any (the browser cleared it, or there's no room), the network has to do.
// client: the page this opens, if it does.
async function kept(path, req, client) {
  const [name] = await wholeOnes();
  const file = name && (await inCopy(path, name));
  if (client) began.set(client, file ? name : HOST);
  return file || fromHost(req);
}

// An address that isn't a file of Bearings: the host decides, and when it can't, Bearings opens.
async function elsewhere(req) {
  const res = await fetch(req).catch(() => null);
  if (res && res.status < 500) return res;
  // Sent on to its own address, where its files come from the copy here.
  return (await wholeOnes()).length ? Response.redirect(HOME, 302) : res || Response.error();
}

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
