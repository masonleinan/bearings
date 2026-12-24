// Notifications: the 6am check-in, alerts an hour before events and time-sensitive tasks, one
// nudge when a time-sensitive task is missed, bills due tomorrow, and the drift check after
// 3 days without opening Bearings.
//
// They go out from your sync server, so they arrive while Bearings is closed. While Bearings is
// open and unlocked, it works out the next 14 days of reminders and sends the list, replacing the
// last one, whenever something changes. Each reminder's words are sealed with a key your devices
// share through sync; the server keeps only when each one is due. The words are a short nudge
// with no details ("A bill is due tomorrow"), since they show on a locked screen.
//
// This device's part (its id, whether it's subscribed, and a copy of that key for the service
// worker, which can't open the encrypted store) is kept in a small database of its own.

import { state, saveSettings, getStatus, behind, subscribe as onStore, Problem, stableId } from './store.js';
import * as sync from './sync.js';
import { toB64, fromB64, randomBytes } from './crypto.js';
import { addDays, todayKey, fromKey } from './dates.js';
import { eventOccurrences } from './plan.js';
import { billCycle } from './plans.js';

export const LEAD = 60; // minutes before an event or time-sensitive task
export const MISSED_AFTER = 30; // minutes after a time-sensitive task's time ends
export const BILL_AT = 9 * 60; // the day before a bill is due
export const DRIFT_DAYS = 3;
const DAYS = 14;
const MAX = 500;
const SOON = 3000;

export const KINDS = [
  { key: 'checkIn', label: 'Morning check-in', text: 'Each morning at 6am.' },
  { key: 'events', label: 'Events', text: '1 hour before each event starts.' },
  { key: 'tasks', label: 'Time-sensitive tasks', text: '1 hour before, and once more 30 minutes after its time if it isn\'t checked off.' },
  { key: 'bills', label: 'Bills', text: 'The morning before a bill is due, unless it\'s paid.' },
  { key: 'drift', label: 'Drift check', text: 'Once, after 3 days without opening Bearings.' },
];

export const TEXTS = {
  checkIn: 'Good morning. Your day is ready in Bearings.',
  event: 'Something on your calendar starts in 1 hour.',
  task: 'A time-sensitive task starts in 1 hour.',
  due: 'A time-sensitive task is due in 1 hour.',
  dueToday: 'A time-sensitive task is due today.',
  missed: 'A time-sensitive task was missed. Open Bearings to pick a new time.',
  bill: 'A bill is due tomorrow.',
  drift: "It's been 3 days. Open Bearings to get your bearings.",
  test: 'Notifications are working.',
};

export const kindsOf = (settings) => ({ checkIn: true, events: true, tasks: true, bills: true, drift: true, ...(settings?.notifyKinds || {}) });

// A day and minutes from midnight as a moment in time, here.
const at = (date, min) => {
  const d = fromKey(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime();
};

/* ---------- Which reminders, when ---------- */

// The reminders for the next 14 days: [{ id, at, kind }], soonest first. Pure, for the checks.
// An id stays the same while its reminder does, so the server never sends one twice.
export function reminderList(data, now) {
  const kinds = kindsOf(data.settings);
  const today = todayKey(new Date(now));
  const last = addDays(today, DAYS - 1);
  const out = [];
  const add = (id, when, kind) => {
    if (when > now + 30000) out.push({ id, at: when, kind });
  };

  for (let i = 0, d = today; i < DAYS; i++, d = addDays(d, 1)) {
    if (kinds.checkIn) add(`checkin:${d}`, at(d, data.settings?.checkIn ?? 360), 'checkIn');
    if (kinds.events) {
      for (const o of eventOccurrences(data.events, d)) add(`event:${o.id}:${d}:${o.start}`, at(d, o.start - LEAD), 'event');
    }
  }

  if (kinds.tasks) {
    for (const t of data.tasks) {
      if (t.deleted || t.doneAt || !t.timeSensitive) continue;
      if (t.scheduled) {
        const { date, start } = t.scheduled;
        if (date > last) continue;
        add(`task:${t.id}:${date}:${start}`, at(date, start - LEAD), 'task');
        add(`missed:${t.id}:${date}:${start}`, at(date, start + (t.minutes || 30) + MISSED_AFTER), 'missed');
      } else if (t.deadline && t.deadline.date <= last) {
        const { date, min } = t.deadline;
        if (min == null) add(`due:${t.id}:${date}`, at(date, BILL_AT), 'dueToday');
        else add(`due:${t.id}:${date}:${min}`, at(date, min - LEAD), 'due');
      }
    }
  }

  if (kinds.bills) {
    const done = new Map();
    for (const t of data.tasks) if (!t.deleted && t.reminderKey) done.set(t.reminderKey, !!t.doneAt);
    for (const b of data.moneyPlans || []) {
      if (b.deleted || b.kind !== 'bill') continue;
      const doneDates = new Set();
      for (const [key, isDone] of done) if (isDone && key.startsWith(`bill|${b.id}|`)) doneDates.add(key.slice(`bill|${b.id}|`.length));
      for (const o of billCycle(b, data.transactions || [], doneDates, today).occ) {
        if (o.paid || o.byHand || o.date <= today || o.date > addDays(last, 1)) continue;
        add(`bill:${b.id}:${o.date}`, at(addDays(o.date, -1), BILL_AT), 'bill');
      }
    }
  }

  if (kinds.drift) {
    // On the hour, so the list doesn't change every minute Bearings is open.
    const when = Math.ceil((now + DRIFT_DAYS * 86400000) / 3600000) * 3600000;
    add(`drift:${when}`, when, 'drift');
  }

  return out.sort((a, b) => a.at - b.at).slice(0, MAX);
}

/* ---------- Sealing the words ---------- */

async function aesKey(b64) {
  return crypto.subtle.importKey('raw', fromB64(b64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// What the service worker shows: { t: title, b: words, u: where a tap goes }.
const SEALED = 128;
export async function seal(keyB64, kind) {
  const iv = randomBytes(12);
  // Every one is made the same length, or the server could tell a bill from an event by its size.
  const body = JSON.stringify({ t: 'Bearings', b: TEXTS[kind] || TEXTS.test, u: './#today', k: kind }).padEnd(SEALED, ' ');
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyB64), new TextEncoder().encode(body));
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function unseal(keyB64, { iv, ct }) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, await aesKey(keyB64), fromB64(ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

/* ---------- This device ---------- */

const LOCAL = 'bearings-notify';

function local() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LOCAL, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getLocal(id) {
  const ldb = await local();
  try {
    return await new Promise((resolve, reject) => {
      const req = ldb.transaction('kv').objectStore('kv').get(id);
      req.onsuccess = () => resolve(req.result?.value);
      req.onerror = () => reject(req.error);
    });
  } finally {
    ldb.close();
  }
}

async function setLocal(id, value) {
  const ldb = await local();
  try {
    await new Promise((resolve, reject) => {
      const tx = ldb.transaction('kv', 'readwrite');
      if (value === undefined) tx.objectStore('kv').delete(id);
      else tx.objectStore('kv').put({ id, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    ldb.close();
  }
}

// Erasing Bearings on this device takes this with it.
export function forgetHere() {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(LOCAL);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

let here = { on: false, device: null };
let lastSent = '';
let timer = null;
let problem = null;
let delivery = null; // { on, last } from the server, for this device
let checkedAt = 0;

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const tell = () => listeners.forEach((fn) => fn());

export const supported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;

const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

export function status() {
  return {
    supported: supported(),
    needsHomeScreen: isIos() && !standalone(),
    permission: typeof Notification === 'undefined' ? 'default' : Notification.permission,
    on: here.on,
    anyOn: !!state.settings.notifyOn,
    syncOn: sync.status().on,
    problem,
    delivery,
  };
}

export async function init() {
  if (!supported()) return;
  try {
    here = { on: !!(await getLocal('on')), device: (await getLocal('device')) || null };
  } catch {
    return;
  }
  onStore(() => {
    if (getStatus() === 'open') soon();
    else hidden.clear();
  });
  // A phone pauses the app soon after you leave it, often before the wait above is up, so a
  // change waiting to go, or a send that failed, goes as you leave. A failed send is also tried
  // again when the connection or the app comes back.
  document.addEventListener('visibilitychange', () => {
    if (getStatus() !== 'open') return;
    if (document.visibilityState === 'hidden') {
      if (sendOnLeave(timer, problem)) send(true);
    } else if (problem) soon();
  });
  window.addEventListener('online', () => {
    if (problem && getStatus() === 'open') soon();
  });
}

export const sendOnLeave = (waiting, failed) => !!(waiting || failed);

function soon() {
  clearTimeout(timer);
  timer = setTimeout(() => send(), SOON);
}

function send(leaving = false) {
  clearTimeout(timer);
  timer = null;
  return upkeep(leaving).catch((err) => {
    problem = err?.plain ? err.message : 'Reminders couldn\'t be sent to your sync server. Bearings tries again with the next change.';
    tell();
  });
}

// The server sees a keyed hash of each reminder's id, not the id itself ("event:<id>:<day>"), so
// it can't tell what a reminder is about or which event, task or bill it's for. The same on every
// device, so it still never sends one twice.
const hidden = new Map();
async function hiddenId(id) {
  if (!hidden.has(id)) hidden.set(id, await stableId('rem', id));
  return hidden.get(id);
}

// Keeps the service worker's copy of the key current, and sends the reminder list when it changed.
// leaving: the app is going to the background, so the send is asked to finish even if it's paused.
async function upkeep(leaving = false) {
  if (getStatus() !== 'open' || behind() || !state.settings.notifyOn || !state.settings.notifyKey) return;
  if ((await getLocal('key')) !== state.settings.notifyKey) await setLocal('key', state.settings.notifyKey);
  if (!sync.status().on) return;
  const list = reminderList(state, Date.now());
  const sig = JSON.stringify(list.map((r) => [r.id, r.at]));
  if (sig === lastSent) return;
  const items = [];
  for (const r of list) items.push({ id: await hiddenId(r.id), at: r.at, ...(await seal(state.settings.notifyKey, r.kind)) });
  await sync.serverCall('notify/plan', { items }, { keepalive: leaving });
  lastSent = sig;
  if (problem) {
    problem = null;
    tell();
  }
}

/* ---------- Turning it on and off here ---------- */

const keyBytes = (b64url) => {
  const s = b64url.replace(/-/g, '+').replace(/_/g, '/');
  return fromB64(s + '='.repeat((4 - (s.length % 4)) % 4));
};

// Asks the browser, subscribes this device at your sync server, and sends the reminders.
// Call it straight from a click: browsers only ask for permission then.
export async function turnOnHere() {
  if (!supported()) throw new Problem("This browser can't show notifications from Bearings.");
  if (!sync.status().on) throw new Problem('Turn on sync first. Reminders come from your sync server.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Problem(permission === 'denied'
      ? 'Notifications are blocked for Bearings in this browser. Allow them in the browser\'s site settings, then try again.'
      : 'Bearings needs your OK to show notifications. Try again and choose Allow.');
  }
  if (!state.settings.notifyKey) await saveSettings({ notifyKey: toB64(randomBytes(32)) });
  await setLocal('key', state.settings.notifyKey);
  const { key } = await sync.serverCall('notify/key', {});
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made for another server key (after the server was erased) won't work.
  const want = toB64(keyBytes(key));
  const has = sub?.options?.applicationServerKey ? toB64(new Uint8Array(sub.options.applicationServerKey)) : null;
  if (sub && has && has !== want) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  const json = sub.toJSON();
  const device = here.device || crypto.randomUUID();
  await sync.serverCall('notify/on', { device, sub: { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth } });
  await setLocal('device', device);
  await setLocal('on', true);
  here = { on: true, device };
  if (!state.settings.notifyOn) await saveSettings({ notifyOn: true });
  lastSent = '';
  problem = null;
  await upkeep();
  tell();
}

// This browser stops taking reminders first, so it stops even when the sync server can't be
// reached (erasing an old laptop while offline, say). Then the server is told. If it can't be,
// it forgets this device anyway the next time it tries to send here and the push service says
// the address is gone.
export async function turnOffHere() {
  try {
    const reg = await navigator.serviceWorker.ready;
    await (await reg.pushManager.getSubscription())?.unsubscribe();
  } catch {
    // Already gone.
  }
  await setLocal('on', false);
  here = { ...here, on: false };
  tell();
  if (here.device && sync.status().on) await sync.serverCall('notify/off', { device: here.device }).catch(() => {});
}

// One notification to this device, now, through the server: the whole path, end to end.
// Then asks the server how its push service answered.
export async function sendTest() {
  if (!here.on) throw new Problem('Turn on notifications on this device first.');
  await sync.serverCall('notify/test', { device: here.device, ...(await seal(state.settings.notifyKey, 'test')) });
  setTimeout(() => checkDelivery(true), 6000);
}

// How the last notification to this device went, from the server. At most every 30 seconds
// unless asked right after a test.
export async function checkDelivery(now = false) {
  if (!here.on || !sync.status().on || getStatus() !== 'open') return;
  if (!now && Date.now() - checkedAt < 30000) return;
  checkedAt = Date.now();
  try {
    const next = await sync.serverCall('notify/status', { device: here.device });
    if (JSON.stringify(next) !== JSON.stringify(delivery)) {
      delivery = next;
      tell();
    }
  } catch {
    // Settings says so when sync can't reach the server.
  }
}

export async function setKinds(patch) {
  await saveSettings({ notifyKinds: { ...kindsOf(state.settings), ...patch } });
}

// Sends the list again now, for after sync is turned on.
export const refresh = () => {
  lastSent = '';
  soon();
};
