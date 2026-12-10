// Google Calendar sync: signing in to Google and talking to the Calendar API, straight from this
// browser. Nothing goes through the sync server.
//
// Signing in opens a Google window (OAuth 2.0 for browser apps, no client secret). Google sends
// back a key good for about an hour, which Bearings keeps only in memory; after that, or after
// reloading, "Reconnect" opens the window again (it closes by itself when you're still signed in
// to Google). The key only reaches calendars Bearings made.
//
// What's kept on this device outside the encrypted records (in the sync store): record ids with
// the change times last synced, and the calendar's id. Nothing you wrote.

import * as store from './store.js';
import * as db from './db.js';
import { GOOGLE_CLIENT_ID, GOOGLE_SCOPE } from './config.js';
import { plan, groupListing, googleUpdated } from './gcal.js';

const API = 'https://www.googleapis.com/calendar/v3';
const EVERY = 60000; // checks Google this often while Bearings is open and on screen
const SOON = 3000; // after a change in Bearings

let token = null; // { value, expires }
let running = null;
let again = false;
let timer = null;
let soonTimer = null;
const pushes = new Map(); // record|updatedAt -> times written to Google this session
let last = { at: null, problem: null, cantShow: 0 };
const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const notify = () => listeners.forEach((fn) => fn());

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const settings = () => store.state.settings.google || null;
export const isOn = () => !!settings()?.on;
export const hasKey = () => !!token && token.expires > Date.now() + 30000;
export const status = () => ({ on: isOn(), connected: isOn() && hasKey(), ...last, busy: !!running });

class GoogleError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/* ---------- Signing in ---------- */

const redirectUri = () => new URL('oauth.html', location.href.split('#')[0].split('?')[0]).href;

// Must run straight from a click, so the browser lets the window open.
export function signIn() {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: GOOGLE_SCOPE,
    state, include_granted_scopes: 'false', ...(isOn() ? {} : { prompt: 'consent' }),
  }).toString();
  const win = window.open(url.href, 'bearings-google', 'popup,width=480,height=640');
  if (!win) return Promise.reject(new GoogleError('popup-blocked'));
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel('bearings-google');
    const done = (fn, v) => { clearTimeout(watch); ch.close(); fn(v); };
    ch.onmessage = (e) => {
      const p = new URLSearchParams(e.data?.hash || '');
      if (p.get('state') !== state) return;
      if (p.get('error')) return done(reject, new GoogleError(p.get('error') === 'access_denied' ? 'denied' : 'failed'));
      if (!(p.get('scope') || '').split(' ').includes(GOOGLE_SCOPE)) return done(reject, new GoogleError('no-scope'));
      token = { value: p.get('access_token'), expires: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000 };
      done(resolve);
    };
    // Google's window is cut off from this page, so it can't tell when it's closed: give up after a while.
    const watch = setTimeout(() => done(reject, new GoogleError('closed')), 180000);
  });
}

export function problemText(err) {
  switch (err?.code) {
    case 'popup-blocked': return 'The browser blocked the Google window. Allow pop-ups for Bearings and try again.';
    case 'denied': return 'Google Calendar wasn\'t connected: access was declined.';
    case 'no-scope': return 'Google Calendar wasn\'t connected: Bearings needs permission to its calendar. Try again and leave that box ticked.';
    case 'closed': return 'The Google window closed before it finished.';
    default: return 'Google Calendar didn\'t connect. Try again in a minute.';
  }
}

/* ---------- The Calendar API ---------- */

async function call(method, path, body) {
  if (!hasKey()) throw new GoogleError('no-key');
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token.value}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new GoogleError('offline');
  }
  if (res.status === 401) { token = null; throw new GoogleError('no-key', 401); }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new GoogleError(res.status === 404 || res.status === 410 ? 'gone' : 'failed', res.status);
  return data;
}

const cal = (id) => `/calendars/${encodeURIComponent(id)}`;

async function listAll(calendarId) {
  const items = [];
  let page = '';
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ showDeleted: 'true', maxResults: '2500', ...(page ? { pageToken: page } : {}) });
    const data = await call('GET', `${cal(calendarId)}/events?${q}`);
    items.push(...(data.items || []));
    if (!data.nextPageToken) break;
    page = data.nextPageToken;
  }
  return items;
}

async function makeCalendar() {
  const c = await call('POST', '/calendars', { summary: 'Bearings', description: 'Kept in step with Bearings.', timeZone: tz() });
  await store.saveSettings({ google: { on: true, calendarId: c.id } });
  return c.id;
}

// Writes an event: replaces it when Google has it (or once had it), adds it otherwise.
async function putEvent(calendarId, body, exists) {
  if (exists) return call('PUT', `${cal(calendarId)}/events/${body.id}`, body);
  try {
    return await call('POST', `${cal(calendarId)}/events`, body);
  } catch (err) {
    if (err.status === 409) return call('PUT', `${cal(calendarId)}/events/${body.id}`, body); // made by another device
    throw err;
  }
}

/* ---------- Syncing ---------- */

const MAP_ID = 'gcal';
const loadMap = async (calendarId) => {
  const m = await db.get('sync', MAP_ID).catch(() => null);
  return m && m.calendarId === calendarId ? m : { id: MAP_ID, calendarId, records: {} };
};

export function syncNow() {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
      last = { ...last, at: Date.now(), problem: null };
    } catch (err) {
      last = { ...last, problem: err.code || 'failed' };
    } finally {
      running = null;
      notify();
    }
  })();
  notify();
  return running;
}

async function syncOnce() {
  if (store.getStatus() !== 'open' || !isOn()) return;
  if (!hasKey()) throw new GoogleError('no-key');
  let calendarId = settings().calendarId;
  let items;
  try {
    items = calendarId ? await listAll(calendarId) : null;
  } catch (err) {
    if (err.code !== 'gone') throw err;
    items = null; // the calendar was deleted in Google: make a new one
  }
  if (!items) {
    calendarId = await makeCalendar();
    items = [];
  }
  const mapRec = await loadMap(calendarId);
  const map = mapRec.records;
  const google = groupListing(items);
  const p = plan({ events: store.state.events, tasks: store.state.tasks, google, map, tz: tz() });
  last.cantShow = p.cantShow;

  // A safety net: if Google seems to have lost most of what was synced, change nothing in Bearings.
  const synced = Object.keys(map).length;
  if (p.deleteBearings.length > 3 && p.deleteBearings.length > synced / 3) throw new GoogleError('too-many-deletes');

  Object.assign(map, p.agree);
  for (const id of p.forget) delete map[id];

  // Google first, so a failure leaves Bearings as it was.
  for (const w of p.toGoogle) {
    const version = `${w.id}|${(w.kind === 'event' ? store.state.events : store.state.tasks).find((r) => r.id === w.id)?.updatedAt}`;
    pushes.set(version, (pushes.get(version) || 0) + 1);
    if (pushes.get(version) > 2) { last.cantShow++; continue; } // Google keeps it differently: stop rewriting it
    const res = await putEvent(calendarId, w.body, w.exists);
    let g = Date.parse(res?.updated || '') || 0;
    for (const inst of w.instances) {
      const r = await call('PUT', `${cal(calendarId)}/events/${inst.id}`, inst).catch((err) => { if (err.code === 'gone') return null; throw err; });
      g = Math.max(g, Date.parse(r?.updated || '') || 0);
    }
    for (const id of w.remove || []) {
      await call('DELETE', `${cal(calendarId)}/events/${id}`).catch((err) => { if (err.code !== 'gone') throw err; });
    }
    if (w.kind === 'event') map[w.id] = { g, b: store.state.events.find((e) => e.id === w.id)?.updatedAt };
  }
  for (const gid of p.deleteGoogle) {
    await call('DELETE', `${cal(calendarId)}/events/${gid}`).catch((err) => { if (err.code !== 'gone') throw err; });
  }

  // Then Bearings.
  for (const b of p.toBearings) {
    const id = b.id || (await store.stableId('gcal', b.gid));
    const had = store.state.events.find((e) => e.id === id);
    const rec = await store.save('events', {
      ...(had || { categoryId: null, overlapOk: true }), ...b.fields, id, ...(b.gid ? { gid: b.gid } : {}), deleted: false,
    }, { quiet: true });
    map[id] = { g: b.g, b: rec.updatedAt };
  }
  for (const id of p.deleteBearings) {
    const ev = store.state.events.find((e) => e.id === id);
    if (ev && !ev.deleted) await store.save('events', { ...ev, deleted: true }, { quiet: true });
    delete map[id];
  }
  if (p.toBearings.length || p.deleteBearings.length) store.emitChange();
  await db.put('sync', mapRec);
}

/* ---------- Connecting, and keeping it going ---------- */

// Connects (from a click), then syncs. First time: makes the Bearings calendar.
export async function connect() {
  const signing = signIn();
  await signing;
  if (!isOn()) await store.saveSettings({ google: { on: true, calendarId: settings()?.calendarId || null } });
  start();
  return syncNow();
}

export async function disconnect() {
  const t = token;
  token = null;
  stop();
  await store.saveSettings({ google: { on: false, calendarId: settings()?.calendarId || null } });
  if (t) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.value)}`, { method: 'POST' }).catch(() => {});
  last = { at: null, problem: null, cantShow: 0 };
  notify();
}

function start() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && hasKey()) syncNow();
    else if (token && !hasKey()) { token = null; notify(); }
  }, EVERY);
}
function stop() {
  clearInterval(timer);
  clearTimeout(soonTimer);
}

export function init() {
  // A change in Bearings goes to Google a few seconds later.
  store.onWrite((s) => {
    if ((s === 'events' || s === 'tasks') && isOn() && hasKey() && !running) {
      clearTimeout(soonTimer);
      soonTimer = setTimeout(syncNow, SOON);
    }
  });
  store.subscribe(() => {
    if (store.getStatus() !== 'open' && token) { token = null; stop(); notify(); } // locked: forget the key
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hasKey()) syncNow();
  });
}

export function describe() {
  if (!isOn()) return 'Not connected.';
  if (running) return 'Syncing with Google Calendar...';
  if (!hasKey()) return 'Connected, but this device needs to sign in to Google again to sync.';
  const p = last.problem;
  if (p === 'offline') return "Can't reach Google right now. Bearings will try again.";
  if (p === 'too-many-deletes') return 'Google Calendar shows most of your events as deleted, so nothing was changed in Bearings. If you deleted them in Google on purpose, delete them in Bearings too.';
  if (p) return 'The last sync with Google Calendar didn\'t finish. Bearings will try again.';
  const when = last.at ? new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  return `${when ? `Synced at ${when}.` : 'Connected.'}${last.cantShow ? ` ${last.cantShow} Google event${last.cantShow === 1 ? '' : 's'} can't be shown in Bearings (all-day, or repeating in a way Bearings doesn't).` : ''}`;
}
