// Google: Calendar sync, bank alerts read from Gmail, and unread school email counted there. Signing in to Google and talking to its
// APIs happens straight from this browser; nothing goes through the sync server.
//
// Signing in opens a Google window (OAuth 2.0 for browser apps, no client secret). Google sends
// back a key good for about an hour, which Bearings keeps only in memory; after that, or after
// reloading, "Reconnect" opens the window again (it closes by itself when you're still signed in
// to Google). The key only reaches calendars Bearings made, and, with bank alerts on, reads Gmail.
// Google offers no narrower access that includes what an alert says, so Bearings limits itself:
// it only opens mail with the Bearings label, and keeps only what each alert says about the purchase.
// For school email it only looks at the School label's unread mail: who sent it and the subject,
// held in memory to show on Today, never saved.
//
// What's kept on this device outside the encrypted records (in the sync store): record ids with
// the change times last synced, the calendar's id, and the ids of alert emails already read.
// Nothing you wrote.

import * as store from './store.js';
import * as sync from './sync.js';
import * as db from './db.js';
import { GOOGLE_CLIENT_ID, GOOGLE_SCOPE, GMAIL_SCOPE } from './config.js';
import { plan, groupListing, googleUpdated, withDayCategories } from './gcal.js';
import { LABEL, filterFrom, bankDomains, bankOf, vouched, unentity, parseAlert, onlyQuoted, alreadyThere } from './alerts.js';
import { SCHOOL_LABEL, SHOW, senderName, cleanLabel } from './school.js';
import { addDays, todayKey } from './dates.js';

const API = 'https://www.googleapis.com/calendar/v3';
const EVERY = 60000; // checks Google this often while Bearings is open and on screen
const SOON = 3000; // after a change in Bearings

let token = null; // { value, expires, scopes }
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
const saveGoogle = (patch) => store.saveSettings({ google: { ...(settings() || {}), ...patch } });
export const isOn = () => !!settings()?.on; // Calendar
export const alertsOn = () => !!settings()?.alerts?.on;
export const alertSettings = () => settings()?.alerts || null;
export const schoolOn = () => !!settings()?.school?.on;
export const schoolLabel = () => cleanLabel(settings()?.school?.label) || SCHOOL_LABEL;
const anyOn = () => isOn() || alertsOn() || schoolOn();
const gmailOn = () => alertsOn() || schoolOn();
// The permissions you've agreed to before (asked again only for new ones). Older settings had only Calendar.
const granted = () => settings()?.granted || (isOn() ? [GOOGLE_SCOPE] : []);
const wanted = () => [...(isOn() ? [GOOGLE_SCOPE] : []), ...(gmailOn() ? [GMAIL_SCOPE] : [])];
export const hasKey = (scope) => !!token && token.expires > Date.now() + 30000 && (!scope || token.scopes.includes(scope));
// Signed in with every permission that what's on needs.
export const ready = () => anyOn() && hasKey() && wanted().every((s) => token.scopes.includes(s));
export const status = () => ({ on: isOn(), connected: isOn() && hasKey(GOOGLE_SCOPE), ...last, busy: !!running });

class GoogleError extends Error {
  constructor(code, status, said) {
    super(code);
    this.code = code;
    this.status = status;
    this.said = said; // Google's own words, when it gave some
  }
}

/* ---------- Signing in ---------- */

const redirectUri = () => new URL('oauth.html', location.href.split('#')[0].split('?')[0]).href;

// Must run straight from a click, so the browser lets the window open. Asks for `scopes`.
export function signIn(scopes = wanted()) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: scopes.join(' '),
    state, include_granted_scopes: 'false', ...(scopes.every((s) => granted().includes(s)) ? {} : { prompt: 'consent' }),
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
      const got = (p.get('scope') || '').split(' ');
      if (!scopes.every((s) => got.includes(s))) return done(reject, new GoogleError(scopes.includes(GMAIL_SCOPE) && !got.includes(GMAIL_SCOPE) ? 'no-gmail' : 'no-scope'));
      token = { value: p.get('access_token'), expires: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000, scopes: got };
      if (!got.every((g) => granted().includes(g))) saveGoogle({ granted: [...new Set([...granted(), ...got])] }).catch(() => {});
      done(resolve);
    };
    // Google's window is cut off from this page, so it can't tell when it's closed: give up after a while.
    const watch = setTimeout(() => done(reject, new GoogleError('closed')), 180000);
  });
}

export function problemText(err) {
  switch (err?.code) {
    case 'popup-blocked': return 'The browser blocked the Google window. Allow pop-ups for Bearings and try again.';
    case 'denied': return 'Google wasn\'t connected: access was declined.';
    case 'no-gmail': return 'This needs permission to read Gmail. Try again and leave that box ticked.';
    case 'no-scope': return 'Google Calendar wasn\'t connected: Bearings needs permission to its calendar. Try again and leave that box ticked.';
    case 'closed': return 'The Google window closed before it finished.';
    default: return 'Google Calendar didn\'t connect. Try again in a minute.';
  }
}

/* ---------- The Calendar and Gmail APIs ---------- */

async function call(method, path, body, base = API) {
  if (!hasKey()) throw new GoogleError('no-key');
  let res;
  try {
    res = await fetch(`${base}${path}`, {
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
  if (!res.ok) {
    const e = data?.error;
    const said = [e?.errors?.[0]?.reason || e?.status, e?.message].filter(Boolean).join(': ').slice(0, 200);
    throw new GoogleError(res.status === 404 || res.status === 410 ? 'gone' : 'failed', res.status, said);
  }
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
  await saveGoogle({ on: true, calendarId: c.id });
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
  if (store.getStatus() !== 'open' || !anyOn() || store.behind()) return;
  if (!hasKey()) throw new GoogleError('no-key');
  // While something here can't be opened, a missing event would look deleted, and a missing
  // transaction would be brought in again without your changes.
  const whole = !store.damagedKeys().length;
  if (whole && isOn() && hasKey(GOOGLE_SCOPE)) await calendarOnce();
  if (whole && alertsOn() && hasKey(GMAIL_SCOPE)) {
    try {
      await alertsOnce();
      last.alertProblem = null;
    } catch (err) {
      last.alertProblem = err.code || 'failed'; // kept apart, so Calendar's state stays its own
      last.alertDetail = err.status ? `Google answered ${err.status}${err.said ? ` (${err.said})` : ''}` : `${err.name || 'Error'}: ${err.message}`.slice(0, 200);
      console.warn('Bank alerts:', err);
      if (err.code === 'no-key' || err.code === 'offline') throw err;
    }
  }
  if (schoolOn() && hasKey(GMAIL_SCOPE)) {
    try {
      await schoolOnce();
      last.schoolProblem = null;
    } catch (err) {
      last.schoolProblem = err.code || 'failed';
      last.schoolDetail = err.status ? `Google answered ${err.status}${err.said ? ` (${err.said})` : ''}` : `${err.name || 'Error'}: ${err.message}`.slice(0, 200);
      console.warn('School email:', err);
      if (err.code === 'no-key' || err.code === 'offline') throw err;
    }
  }
}

async function calendarOnce() {
  const from = store.vaultId();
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
  const p = plan({ events: store.state.events, tasks: store.state.tasks, google, map, tz: tz(), appSync: sync.available() && sync.status().on });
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

  // Then Bearings, if it's still the same one. After a restore, the next look compares anew.
  if (store.vaultId() !== from) return;
  for (const b of p.toBearings) {
    const id = b.id || (await store.stableId('gcal', b.gid));
    const had = store.state.events.find((e) => e.id === id);
    const rec = await store.save('events', {
      ...(had || { categoryId: null, overlapOk: true }), ...withDayCategories(had, b.fields), id, ...(b.gid ? { gid: b.gid } : {}), deleted: false,
    }, { quiet: true, background: true });
    map[id] = { g: b.g, b: rec.updatedAt };
  }
  for (const id of p.deleteBearings) {
    const ev = store.state.events.find((e) => e.id === id);
    if (ev && !ev.deleted) await store.save('events', { ...ev, deleted: true }, { quiet: true, background: true });
    delete map[id];
  }
  if (p.toBearings.length || p.deleteBearings.length) store.emitChange();
  await store.saveNotes(mapRec, from);
}

/* ---------- Bank alerts from Gmail ---------- */

const GMAIL = 'https://www.googleapis.com/gmail/v1/users/me';
const SEEN_ID = 'gmail';
const LOOK_BACK = 7; // days before alerts were turned on

// An email's text: its body (plain, or HTML as text), then Gmail's preview line.
function messageText(msg) {
  const texts = [];
  const walk = (part) => {
    if (!part) return;
    if (part.body?.data && /^text\/(plain|html)/i.test(part.mimeType || '')) {
      try {
        const bytes = Uint8Array.from(atob(part.body.data.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        const text = new TextDecoder().decode(bytes);
        texts.push(/html/i.test(part.mimeType) ? unentity(text.replace(/<(style|script)[\s\S]*?(?:<\/\1>|$)/gi, ' ').replace(/<[^<>]+>/g, ' ')) : text);
      } catch { /* not readable text */ }
    }
    (part.parts || []).forEach(walk);
  };
  walk(msg.payload);
  return [...texts, unentity(msg.snippet)];
}

export const alertCounts = { added: 0, skipped: 0, unproven: 0 };

const PER_CHECK = 25; // emails opened per check at most; the rest wait for the next one
const GAP = 250; // ms between them: Gmail also limits how fast one person's mail is read
const PAUSE = 5 * 60000; // after Gmail says to slow down
let pausedUntil = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const slowDown = (err) => err.status === 429 || (err.status === 403 && /rate|quota/i.test(err.said || ''));

const hasAccount = (id) => !!id && store.state.accounts.some((x) => x.id === id && !x.deleted);

async function alertsOnce() {
  if (Date.now() < pausedUntil) return;
  const here = store.vaultId();
  const a = alertSettings();
  const since = [addDays(todayKey(), -30), a.since || addDays(todayKey(), -LOOK_BACK)].sort()[1];
  const seenRec = (await db.get('sync', SEEN_ID).catch(() => null)) || { id: SEEN_ID, ids: [] };
  const banks = bankDomains(a.accounts);
  // Emails passed over for having no bank or account are read again once a bank gets one. The
  // rest never are: their purchase may have been deleted or changed here since. This record isn't
  // encrypted, so it holds keyed hashes of the banks, never their names.
  const marks = await Promise.all(banks.filter((d) => hasAccount(a.accounts[d])).map((d) => store.stableId('bank', d)));
  const seen = new Set(seenRec.ids);
  const passed = new Set(seenRec.passed || []);
  // The days of emails that weren't surely the bank's own alert, so Settings still says so after a reload.
  let unproven = (seenRec.unproven || []).filter((d) => d >= addDays(todayKey(), -14));
  let again = !!seenRec.again; // until a check gets through all of them
  if (marks.some((x) => !(seenRec.banks || []).includes(x))) {
    again = true;
    for (const mid of passed) seen.delete(mid);
    passed.clear();
    unproven = [];
  }
  const fresh = [];
  try {
    const labels = (await call('GET', '/labels', null, GMAIL)).labels || [];
    const label = labels.find((l) => l.name.toLowerCase() === LABEL.toLowerCase());
    if (!label) throw new GoogleError('no-label');
    // Only the label's mail from the day alerts start (the filter can label years of old mail),
    // newest first. A page with nothing new stops it, except while older ones are read again.
    const ids = [];
    let page = '';
    for (let i = 0; i < 5; i++) {
      const q = new URLSearchParams({ labelIds: label.id, q: `after:${addDays(since, -1).replace(/-/g, '/')}`, maxResults: '50', ...(page ? { pageToken: page } : {}) });
      const data = await call('GET', `/messages?${q}`, null, GMAIL);
      const got = (data.messages || []).map((m) => m.id);
      ids.push(...got);
      if (!data.nextPageToken || (!again && got.every((mid) => seen.has(mid)))) break;
      page = data.nextPageToken;
    }
    let opened = 0;
    let left = false;
    for (const mid of ids.reverse()) { // oldest first, so a check that stops early leaves the newest for next time
      if (seen.has(mid)) continue;
      const id = await store.stableId('alert', mid);
      if (store.state.transactions.some((t) => t.id === id)) { seen.add(mid); continue; } // read on another device
      if (opened >= PER_CHECK) { left = true; break; } // the rest next check
      if (opened++) await wait(GAP);
      const msg = await call('GET', `/messages/${mid}?format=full`, null, GMAIL);
      if (store.getStatus() !== 'open') throw new GoogleError('no-key'); // locked meanwhile: read it next time
      seen.add(mid);
      if (Number(msg.internalDate) < Date.parse(`${since}T00:00`)) continue; // from before alerts were on
      const from = (msg.payload?.headers || []).find((h) => /^from$/i.test(h.name))?.value;
      const bank = bankOf(from, banks);
      const accountId = bank && a.accounts[bank];
      if (!hasAccount(accountId)) { passed.add(mid); continue; }
      if (!vouched(msg.payload.headers, bank)) { passed.add(mid); unproven.push(todayKey()); continue; } // Gmail couldn't confirm the bank sent it
      const received = todayKey(new Date(Number(msg.internalDate) || Date.now()));
      const texts = messageText(msg);
      const found = texts.map((t) => parseAlert(t, received)).find(Boolean);
      if (!found && texts.some(onlyQuoted)) { passed.add(mid); unproven.push(todayKey()); continue; } // someone else's words in a payment's note
      if (!found || !found.posted) continue; // not a purchase alert, or a denied one
      const t = { id, accountId, date: found.date, amount: found.amount, description: found.description };
      if (alreadyThere(t, [...store.state.transactions, ...fresh])) { alertCounts.skipped++; continue; }
      fresh.push({ ...t, source: 'alert', importedAt: Date.now(), categoryId: null, note: '' });
    }
    if (!left) again = false;
  } catch (err) {
    if (slowDown(err)) { pausedUntil = Date.now() + PAUSE; err.code = 'slow-down'; }
    throw err;
  } finally {
    // Keep what was read, even when a check stops partway. Not in a backup that was restored meanwhile: it
    // has a list of its own, and the next check reads what's missing there.
    if (fresh.length && store.vaultId() === here) {
      await store.saveMany('transactions', fresh, { background: true });
      alertCounts.added += fresh.length;
      const { sortAll } = await import('./views/budget.js');
      await sortAll({ background: true });
    }
    seenRec.ids = [...seen].slice(-2000);
    seenRec.passed = [...passed].slice(-2000);
    seenRec.banks = marks;
    seenRec.again = again;
    seenRec.unproven = unproven.slice(-100);
    alertCounts.unproven = unproven.length;
    await store.saveNotes(seenRec, here);
  }
}

/* ---------- School email from Gmail ---------- */

let school = null; // { label, unread, items: [{ id, from, subject, at }], at } while Bearings is open
const heard = new Map(); // email id -> { from, subject, at }, so each is only opened once
export const schoolInfo = () => (schoolOn() && school && school.label === schoolLabel() ? school : null);

async function schoolOnce() {
  if (Date.now() < pausedUntil) return;
  const name = schoolLabel();
  try {
    const labels = (await call('GET', '/labels', null, GMAIL)).labels || [];
    const label = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (!label) { school = null; throw new GoogleError('no-label'); }
    const { messagesUnread = 0 } = await call('GET', `/labels/${encodeURIComponent(label.id)}`, null, GMAIL);
    let items = [];
    if (messagesUnread) {
      const q = new URLSearchParams({ maxResults: String(SHOW) });
      q.append('labelIds', label.id);
      q.append('labelIds', 'UNREAD');
      const ids = ((await call('GET', `/messages?${q}`, null, GMAIL)).messages || []).map((m) => m.id);
      for (const mid of ids) {
        if (!heard.has(mid)) {
          const h = new URLSearchParams({ format: 'metadata' });
          h.append('metadataHeaders', 'From');
          h.append('metadataHeaders', 'Subject');
          const msg = await call('GET', `/messages/${mid}?${h}`, null, GMAIL);
          if (store.getStatus() !== 'open') throw new GoogleError('no-key'); // locked meanwhile
          const head = (n) => (msg.payload?.headers || []).find((x) => x.name.toLowerCase() === n)?.value || '';
          heard.set(mid, { from: senderName(head('from')), subject: head('subject').trim() || '(no subject)', at: Number(msg.internalDate) || null });
        }
        items.push({ id: mid, ...heard.get(mid) });
      }
    }
    if (store.getStatus() !== 'open') throw new GoogleError('no-key');
    school = { label: name, unread: messagesUnread, items, at: Date.now() };
  } catch (err) {
    if (slowDown(err)) { pausedUntil = Date.now() + PAUSE; err.code = 'slow-down'; }
    throw err;
  }
}

/* ---------- Connecting, and keeping it going ---------- */

// Connects (from a click), then syncs. First time: makes the Bearings calendar.
export async function connect() {
  const signing = signIn([...new Set([...wanted(), GOOGLE_SCOPE])]);
  await signing;
  if (!isOn()) await saveGoogle({ on: true, calendarId: settings()?.calendarId || null });
  start();
  return syncNow();
}

// Signs in again with what's on (from a click), then syncs.
export async function reconnect() {
  await signIn();
  start();
  return syncNow();
}

// Turns bank alerts on (from a click): `accounts` maps each bank's domain to an account id.
export async function alertsConnect(accounts) {
  const signing = signIn([...new Set([...wanted(), GMAIL_SCOPE])]);
  await signing;
  await saveGoogle({ alerts: { on: true, accounts, since: alertSettings()?.since || addDays(todayKey(), -LOOK_BACK) } });
  start();
  return syncNow();
}

export const saveAlertAccounts = (accounts) => saveGoogle({ alerts: { ...(alertSettings() || {}), accounts } });

// Turns school email on (from a click), signing in to Gmail first if this device isn't yet.
export async function schoolConnect(label) {
  const signing = hasKey(GMAIL_SCOPE) ? null : signIn([...new Set([...wanted(), GMAIL_SCOPE])]);
  if (signing) await signing;
  await saveGoogle({ school: { on: true, label: cleanLabel(label) || SCHOOL_LABEL } });
  start();
  return syncNow();
}

export async function schoolOff() {
  await saveGoogle({ school: { ...(settings()?.school || {}), on: false } });
  school = null;
  heard.clear();
  last.schoolProblem = null;
  if (token && !gmailOn()) token = { ...token, scopes: token.scopes.filter((s) => s !== GMAIL_SCOPE) };
  if (!anyOn()) stop();
  notify();
}

export async function alertsOff() {
  await saveGoogle({ alerts: { ...(alertSettings() || {}), on: false } });
  if (token && !gmailOn()) token = { ...token, scopes: token.scopes.filter((s) => s !== GMAIL_SCOPE) };
  if (!anyOn()) stop();
  notify();
}

export async function disconnect() {
  await saveGoogle({ on: false, calendarId: settings()?.calendarId || null });
  if (!gmailOn()) {
    const t = token;
    token = null;
    stop();
    if (t) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.value)}`, { method: 'POST' }).catch(() => {});
  }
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
    if ((s === 'events' || s === 'tasks') && isOn() && hasKey(GOOGLE_SCOPE) && !running) {
      clearTimeout(soonTimer);
      soonTimer = setTimeout(syncNow, SOON);
    }
  });
  store.subscribe(() => {
    if (store.getStatus() === 'open') return;
    school = null; // locked: forget who wrote, and the key
    heard.clear();
    if (token) { token = null; stop(); notify(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hasKey()) syncNow();
  });
}

export function describe() {
  if (!isOn()) return 'Not connected.';
  if (running) return 'Syncing with Google Calendar...';
  if (!hasKey(GOOGLE_SCOPE)) return 'Connected, but this device needs to sign in to Google again to sync.';
  const p = last.problem;
  if (p === 'offline') return "Can't reach Google right now. Bearings will try again.";
  if (p === 'too-many-deletes') return 'Google Calendar shows most of your events as deleted, so nothing was changed in Bearings. If you deleted them in Google on purpose, delete them in Bearings too.';
  if (p) return 'The last sync with Google Calendar didn\'t finish. Bearings will try again.';
  const when = last.at ? new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  return `${when ? `Synced at ${when}.` : 'Connected.'}${last.cantShow ? ` ${last.cantShow} Google event${last.cantShow === 1 ? '' : 's'} can't be shown in Bearings (all-day, or repeating in a way Bearings doesn't).` : ''}`;
}

export function describeAlerts() {
  if (!alertsOn()) return 'Off.';
  if (!hasKey(GMAIL_SCOPE)) return 'On, but this device needs to sign in to Google again to read new alerts.';
  if (last.problem === 'offline') return "Can't reach Gmail right now. Bearings will try again.";
  if (last.alertProblem === 'no-label') return `There's no Gmail label called ${LABEL} yet. Make the Gmail filter below, then Bearings will find it.`;
  if (last.alertProblem === 'slow-down') return 'Gmail asked Bearings to slow down. It will check again in a few minutes.';
  if (last.alertProblem) return `The last check for alerts didn't finish. Bearings will try again.${last.alertDetail ? ` ${last.alertDetail}.` : ''}`;
  const when = last.at ? new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  const n = alertCounts.added;
  const u = alertCounts.unproven;
  return `On.${when ? ` Checked at ${when}.` : ''}${n ? ` Added ${n} purchase${n === 1 ? '' : 's'} from alerts since Bearings opened.` : ''}${u ? ` In the last 2 weeks, skipped ${u} email${u === 1 ? '' : 's'} that didn't check out as your bank's own alert${u === 1 ? '' : 's'}.` : ''}`;
}
export function describeSchool() {
  if (!schoolOn()) return 'Off.';
  if (!hasKey(GMAIL_SCOPE)) return 'On, but this device needs to sign in to Google again to check school email.';
  if (last.problem === 'offline') return "Can't reach Gmail right now. Bearings will try again.";
  const p = last.schoolProblem;
  if (p === 'no-label') return `There's no Gmail label called ${schoolLabel()} yet. Make the Gmail filter below, then Bearings will find it.`;
  if (p === 'slow-down') return 'Gmail asked Bearings to slow down. It will check again in a few minutes.';
  if (p) return `The last check for school email didn't finish. Bearings will try again.${last.schoolDetail ? ` ${last.schoolDetail}.` : ''}`;
  const s = schoolInfo();
  if (!s) return 'On. Checking...';
  const when = new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `On. Checked at ${when}: ${s.unread ? `${s.unread} unread` : 'nothing unread'} under ${s.label}.`;
}
export const banks = () => bankDomains(alertSettings()?.accounts);
export const alertLabel = LABEL;
export const alertsSignedIn = () => hasKey(GMAIL_SCOPE);
export const alertFilter = () => filterFrom(banks());
