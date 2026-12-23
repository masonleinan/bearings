// Keeps Bearings the same on every linked device, through your own sync server.
//
// Records go to the server exactly as they're sealed on this device, so the server can't read
// them. Each change is sent shortly after it's saved; changes from other devices are fetched
// when Bearings is unlocked, when it comes back on screen, and every 30 seconds while it's open.
// Without a connection, changes wait on this device and go out later. When the same record was
// changed on two devices, the later change wins (merge.js).
//
// A new passphrase or recovery key goes to the other devices too (keys.js), still wrapped and in a
// sealed box of its own. A locked device can look in that box, so it takes the new passphrase
// without being opened with the old one first.
//
// This device's bookkeeping (on or off, how far it has read, which records still need sending)
// is kept unencrypted in the sync store: it holds record ids, counts and the secret of that box,
// nothing you wrote.

import * as store from './store.js';
import * as db from './db.js';
import * as cx from './crypto.js';
import { SYNC_URL } from './config.js';
import { fmtTime, fmtShortDate, toKey, todayKey } from './dates.js';

const EVERY = 30000; // fetches changes this often while open and on screen
const SOON = 1500; // sends a change this long after it's saved, so quick edits go together
const BATCH = 200; // records per push
const ROUNDS = 5; // most back-and-forths in one sync
const MOST_PAGES = 2000; // a million records; a server that keeps saying there's more is broken

const fresh = () => ({ id: 'state', on: false, cursor: 0, epoch: null, dirty: {}, lastOk: null, problem: null, problemAt: null, behind: null, mended: null, box: null, boxFor: null, keysSeen: null, keysSent: '' });

// The kinds of record this version of Bearings keeps. Records of a kind it doesn't know yet (made
// by a newer version on another device) are passed over, and "behind" remembers that. Once an
// update knows more kinds, everything is fetched again, so nothing passed over stays missing.
// Versions before this one didn't remember, so a device coming from one fetches everything once.
const KNOWN = db.STORES.join(',');
export function afterUpdate(s, known = KNOWN) {
  if (s.on && s.behind === undefined) return { ...s, cursor: 0, behind: null };
  return s.behind && s.behind !== known ? { ...s, cursor: 0, behind: null } : s;
}

// This device can't have seen more changes than the server has. If it thinks so, the server was put
// back to an earlier copy or once gave a wrong count, and new changes would be passed over in silence.
export const isAhead = (cursor, seq) => Number.isSafeInteger(seq) && seq < cursor;

// Something on this device couldn't be opened: fetch everything again for a good copy, once, and
// then once a day while it stays that way.
export function mend(s, keys, now = Date.now()) {
  if (!s.on) return s;
  if (!keys.length) return s.mended ? { ...s, mended: null } : s;
  const sig = [...keys].sort().join(' ');
  if (s.mended?.keys === sig && now - (s.mended.at || 0) < 86400000) return s;
  return { ...s, cursor: 0, mended: { keys: sig, done: false, at: now } };
}

let st = fresh();
let token = null; // proves to the server this is our Bearings; only in memory while unlocked
let running = null;
let again = false;
let soonTimer = null;
let pendingLink = null; // a used link code's contents, kept until the passphrase works
let serverKeys; // the version of the wrapped keys the server had at the last pull

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const notify = () => listeners.forEach((fn) => fn());

export const available = () => !!SYNC_URL;
export const serverName = () => (SYNC_URL ? new URL(SYNC_URL).host : '');

export const status = () => ({
  on: st.on,
  lastOk: st.lastOk,
  problem: st.problem,
  problemAt: st.problemAt,
  waiting: Object.keys(st.dirty).length,
  mending: !!(st.on && st.mended && !st.mended.done), // still looking for good copies of damaged records
  keysWaiting: keysWaiting(), // a new passphrase or recovery key hasn't gone out yet
  busy: !!running,
});

const keysWaiting = () => st.on && !!store.keysMark() && store.keysMark() !== st.keysSent;

const saveState = () => db.put('sync', st).catch(() => {});

class SyncError extends Error {
  constructor(code, data = null) {
    super(code);
    this.code = code;
    this.data = data;
  }
}

/* ---------- Starting ---------- */

let wasOpen = false;

export async function init() {
  if (!available()) return;
  const saved = await db.get('sync', 'state');
  st = afterUpdate({ ...fresh(), behind: saved ? undefined : null, ...(saved || {}) });
  store.setSyncHooks({
    write(s, id) {
      if (!st.on) return;
      const k = `${s}:${id}`;
      st.dirty[k] = (st.dirty[k] || 0) + 1;
      saveState();
      clearTimeout(soonTimer);
      soonTimer = setTimeout(syncNow, SOON);
    },
    // A backup replaced everything here and cleared the sync store.
    reset() {
      st = fresh();
      token = null;
      notify();
    },
  });
  store.subscribe(() => {
    const open = store.getStatus() === 'open';
    if (open && !wasOpen) {
      st = mend(st, store.damagedKeys());
      syncNow();
    }
    if (!open) token = null;
    if (!open && wasOpen) lookForKeys();
    wasOpen = open;
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, EVERY);
  // Changes waiting to go are sent as you leave the app, before a phone pauses it.
  document.addEventListener('visibilitychange', () => {
    const visible = document.visibilityState === 'visible';
    if (visible || Object.keys(st.dirty).length || keysWaiting()) syncNow();
    if (visible) lookForKeys();
  });
  window.addEventListener('online', () => {
    syncNow();
    lookForKeys();
  });
  lookForKeys();
}

/* ---------- Talking to the server ---------- */

// The body goes as plain text, which browsers send without a permission check first.
async function call(route, body, withToken = true, keepalive = false, signal = undefined) {
  let res;
  const text = JSON.stringify(withToken ? { token, ...body } : body);
  try {
    res = await fetch(`${SYNC_URL}/${route}`, {
      method: 'POST',
      body: text,
      keepalive: keepalive && text.length < 60000, // browsers cap these at 64 KB
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch {
    throw new SyncError('offline');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Not an answer from the sync server.
  }
  if (!res.ok || !data) throw new SyncError(data?.error || 'server', data);
  return data;
}

function plain(err) {
  if (err?.plain) return err;
  const code = err instanceof SyncError ? err.code : '';
  if (code === 'offline') return new store.Problem("Bearings couldn't reach the sync server. Check the connection and try again.");
  if (code === 'taken') {
    return new store.Problem('Your sync server is already in use by Bearings on another device. Erase Bearings here, then link this device from the other one. If that one can\'t be opened any more, close this and choose Take back the server.');
  }
  if (!code) return err;
  return new store.Problem(`The sync server didn't accept that (${code}). Try again in a minute.`);
}

// Other requests to the sync server, such as notifications. Needs sync on.
// keepalive: asks the browser to finish sending even if the page is paused or closed meanwhile.
export async function serverCall(route, body, { keepalive = false } = {}) {
  if (!available() || !st.on) throw new store.Problem('Turn on sync first.');
  if (!token) token = await store.syncToken();
  try {
    return await call(route, body, true, keepalive);
  } catch (err) {
    throw plain(err);
  }
}

/* ---------- Syncing ---------- */

export function syncNow() {
  if (!available() || !st.on || store.getStatus() !== 'open') return Promise.resolve();
  clearTimeout(soonTimer);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      let rounds = 0;
      do {
        again = false;
        await cycle();
      } while (again && st.on && ++rounds < ROUNDS);
      if (st.on) {
        st.problem = null;
        st.problemAt = null;
        st.lastOk = Date.now();
      }
    } catch (err) {
      failed(err);
    } finally {
      await saveState();
      running = null;
      notify();
    }
  })();
  notify();
  return running;
}

// Fetches first, so a device coming back online picks up newer changes from the others
// before it sends its own, rather than briefly putting older copies on the server.
async function cycle() {
  if (!token) token = await store.syncToken();
  await store.flushWrites();
  if (!(await pull()) || !(await push())) return;
  try {
    await shareKeys(serverKeys);
  } catch (err) {
    const code = err instanceof SyncError ? err.code : '';
    if (code === 'keys-changed') again = true; // another device got in first: take its change in, then send
    else if (['offline', 'unclaimed', 'wrong-token'].includes(code)) throw err;
    else console.error(err); // the records are fine; status() says the keys are still waiting
  }
}

// The secret of the key box is only good for the vault it was made from. After a backup of another
// Bearings is restored in another tab, what's in that box would be keys to other data.
const boxHere = () => !!st.box && st.boxFor === store.vaultId();

// Takes in a passphrase or recovery key changed on another device, and sends one changed here.
async function shareKeys(version) {
  if (!Number.isSafeInteger(version)) return; // a sync server from before this
  if (!boxHere()) Object.assign(st, { boxFor: store.vaultId(), box: await store.keyBoxSecret(), keysSeen: null, keysSent: '' });
  const proof = await cx.keyBoxProof(st.box);
  let base = version;
  let ahead = !version || store.keysMark() !== st.keysSent;
  if (version && version !== st.keysSeen) {
    const from = store.vaultId();
    const got = await call('keys/get', { proof }, false);
    const remote = await cx.openKeyBox(st.box, got).catch(() => null);
    ahead = remote ? await store.adoptKeys(remote, from) : true; // a damaged box is replaced with what's here
    base = got.at;
    st.keysSeen = base;
    if (!ahead) st.keysSent = store.keysMark();
  }
  const mine = store.sharedKeys();
  if (!ahead || !mine) return;
  const mark = store.keysMark();
  const res = await call('keys/put', { proof, base, ...(await cx.sealKeyBox(st.box, mine)) });
  st.keysSeen = res.at;
  st.keysSent = mark;
}

// For a locked device: looks for a passphrase or recovery key changed elsewhere. It's only a look,
// so when the server can't be reached, this device goes on with the ones it has.
// within: skips it if the last look was this recent. wait: gives up waiting after this long.
let looking = null;
let lookedAt = 0;
let heard = false; // whether the last look got an answer
export function lookForKeys({ within = 0, wait = 0 } = {}) {
  if (!available() || !st.on || !boxHere() || store.getStatus() !== 'locked') return Promise.resolve();
  if (!looking && Date.now() - lookedAt >= within) looking = look().finally(() => { looking = null; });
  if (!looking) return Promise.resolve();
  return wait ? Promise.race([looking, new Promise((r) => { setTimeout(r, wait); })]) : looking;
}

// Whether this locked device may have missed a change: it can't reach the server, or hasn't been
// opened since it learned to look.
export const mayBeBehind = () => available() && st.on && (!boxHere() || !heard);

async function look() {
  const mine = st;
  const from = store.vaultId();
  heard = false;
  try {
    const got = await call('keys/get', { proof: await cx.keyBoxProof(mine.box) }, false, false, AbortSignal.timeout?.(8000));
    lookedAt = Date.now();
    heard = true;
    if (got.at === mine.keysSeen) return;
    const ahead = await store.adoptKeys(await cx.openKeyBox(mine.box, got), from);
    // Unlocked meanwhile, or sync was set up again: the next sync does this properly.
    if (st !== mine || ahead) return;
    st.keysSeen = got.at;
    st.keysSent = store.keysMark();
    await saveState();
  } catch (err) {
    if (err?.code === 'no-keys') {
      lookedAt = Date.now();
      heard = true;
    }
  } finally {
    notify();
  }
}

const split = (k) => {
  const at = k.indexOf(':');
  return [k.slice(0, at), k.slice(at + 1)];
};

// Sends what changed here. Returns false if the server turned out to have been erased and set
// up again (a new epoch), in which case everything is fetched and sent again on the next round.
async function push() {
  const keys = Object.keys(st.dirty);
  for (let i = 0; i < keys.length; i += BATCH) {
    const batch = keys.slice(i, i + BATCH);
    const seen = batch.map((k) => st.dirty[k]);
    const records = [];
    for (const k of batch) {
      const [s, id] = split(k);
      const box = db.STORES.includes(s) ? await store.localBox(s, id) : null;
      if (box?.ct) records.push({ s, id, iv: box.iv, ct: box.ct });
    }
    if (records.length) {
      const res = await call('push', { records });
      if (res.epoch !== st.epoch || isAhead(st.cursor, res.seq)) return startOver(res.epoch);
    }
    // Anything saved again while this was on its way stays marked to go next time.
    batch.forEach((k, j) => {
      if (st.dirty[k] === seen[j]) delete st.dirty[k];
    });
    await saveState();
  }
  return true;
}

// One page of records from the server, checked: every page has to get further than the last.
async function page(since, n) {
  const res = await call('pull', { since });
  const ok = Array.isArray(res.records) && Number.isSafeInteger(res.seq) && typeof res.epoch === 'string';
  if (!ok || n >= MOST_PAGES || (res.more && !(res.records.length && res.seq > since))) throw new SyncError('bad-answer');
  return res;
}

async function pull() {
  let more = true;
  for (let n = 0; more; n++) {
    const res = await page(st.cursor, n);
    if (res.epoch !== st.epoch || isAhead(st.cursor, res.seq)) return startOver(res.epoch);
    serverKeys = res.keys;
    if (res.records.length) {
      const seen = { ...st.dirty };
      const { keep, taken, unknown } = await store.applyRemote(res.records);
      if (unknown) st.behind = KNOWN;
      // A newer copy came in, so this device's older change doesn't need sending,
      // unless it was saved again meanwhile.
      for (const k of taken) if (k in st.dirty && st.dirty[k] === seen[k]) delete st.dirty[k];
      for (const k of keep) st.dirty[k] = (st.dirty[k] || 0) + 1;
    }
    st.cursor = res.seq;
    more = res.more;
    const looked = !more && st.mended && !st.mended.done;
    if (looked) st.mended.done = true;
    await saveState();
    if (looked) store.emitChange(); // Today says what's still missing, if anything
  }
  return true;
}

function startOver(epoch) {
  st.epoch = epoch;
  st.cursor = 0;
  st.keysSeen = null;
  st.keysSent = '';
  for (const k of store.allKeys()) st.dirty[k] = (st.dirty[k] || 0) + 1;
  again = true;
  return false;
}

function failed(err) {
  if (store.getStatus() !== 'open') return; // locked partway; it carries on after unlocking
  const code = err instanceof SyncError ? err.code : 'app';
  if (code === 'unclaimed' || code === 'wrong-token') {
    // The server was erased from another device, or belongs to a different Bearings now.
    // Stop here; everything on this device stays as it is.
    st = { ...fresh(), problem: code === 'unclaimed' ? 'erased' : 'other', problemAt: Date.now() };
    token = null;
    return;
  }
  st.problem = code === 'offline' ? 'offline' : 'server';
  st.problemAt = Date.now();
  if (code === 'app') console.error(err);
}

/* ---------- Turning it on and off ---------- */

export async function turnOn() {
  token = await store.syncToken();
  let res;
  try {
    res = await call('claim', {});
  } catch (err) {
    if (err?.code === 'taken') {
      st = { ...fresh(), problem: 'taken', problemAt: Date.now() };
      await saveState();
      notify();
    }
    throw plain(err);
  }
  await running;
  st = { ...fresh(), on: true, epoch: res.epoch };
  for (const k of store.allKeys()) st.dirty[k] = 1;
  await saveState();
  notify();
  await syncNow();
}

// For when the server belongs to a Bearings that can't be opened anywhere any more. The code has
// been put in Cloudflare as RESET_CODE, which only the server's owner can do (server/core.js).
export async function takeBack(code) {
  let used = false;
  try {
    await call('free', { code }, false);
  } catch (err) {
    const why = err instanceof SyncError ? err.code : '';
    if (why === 'no-code') throw new store.Problem("The sync server doesn't have a code yet. Check in Cloudflare that the name is RESET_CODE and that you chose Deploy, then wait a few seconds and try again.");
    if (why === 'wrong-code') throw new store.Problem("That isn't the code the sync server has. Paste the same one in both places. If you just changed it in Cloudflare, wait a few seconds and try again.");
    if (why !== 'used-code') throw plain(err);
    used = true; // it worked before, but setting up again may not have: try that part
  }
  try {
    await turnOn();
  } catch (err) {
    if (used && st.problem === 'taken') throw new store.Problem('That code has been used already. Each one works once: close this, choose Take back the server again for a new code, and put that one in Cloudflare.');
    throw err;
  }
}

// erase: also delete everything on the server, so it can be set up again from scratch.
export async function turnOff({ erase = false } = {}) {
  await running;
  if (erase) {
    if (!token) token = await store.syncToken();
    try {
      await call('reset', {});
    } catch (err) {
      throw plain(err);
    }
  }
  st = fresh();
  await saveState();
  notify();
}

/* ---------- Linking another device ---------- */

// On the device that already has Bearings: a one-time code for the new device.
export async function makeLinkCode() {
  if (!st.on) throw new store.Problem('Turn on sync first.');
  if (!token) token = await store.syncToken();
  const code = cx.newLinkCode();
  const sealed = await cx.sealLink(cx.parseLinkCode(code), store.vaultForLink());
  try {
    await call('link', sealed);
  } catch (err) {
    throw plain(err);
  }
  return code;
}

function linkProblem(err) {
  const code = err instanceof SyncError ? err.code : '';
  if (code === 'no-link') return new store.Problem('That code has already been used, or a newer one replaced it. Make a new code on your other device.');
  if (code === 'expired') return new store.Problem('That code has run out. Make a new one on your other device.');
  if (code === 'wrong-code') {
    const left = err.data?.left ?? 0;
    return new store.Problem(left
      ? `That code isn't right. Check it against your other device. ${left === 1 ? '1 more try' : `${left} more tries`} before it stops working.`
      : "That code isn't right, and it has stopped working. Make a new one on your other device.");
  }
  return plain(err);
}

// On the new device, from the setup screen. secret: { passphrase } or { recovery }, from the other device.
export async function linkThisDevice(codeText, secret) {
  const code = cx.parseLinkCode(codeText);
  if (!code) throw new store.Problem("That isn't a link code. It's 16 letters and numbers, like K7QM-2XPA-4RTB-9WCE. If your other device shows a shorter one, reload Bearings there first.");
  if (pendingLink?.code !== code) {
    let data;
    try {
      data = await call('link/claim', { proof: await cx.linkProof(code) }, false);
    } catch (err) {
      throw linkProblem(err);
    }
    try {
      pendingLink = { code, vault: await cx.openLink(code, data) };
    } catch {
      throw new store.Problem("That code didn't work. Make a new one on your other device.");
    }
  }
  await store.linkFrom(pendingLink.vault, secret, async (t) => {
    token = t;
    const records = [];
    let since = 0;
    let more = true;
    let epoch = null;
    try {
      for (let n = 0; more; n++) {
        const res = await page(since, n);
        records.push(...res.records);
        ({ seq: since, more, epoch } = res);
      }
    } catch (err) {
      throw plain(err);
    }
    st = { ...fresh(), on: true, cursor: since, epoch, lastOk: Date.now(), behind: records.some((r) => !db.STORES.includes(r.s)) ? KNOWN : null };
    return { records, sync: st };
  });
  pendingLink = null;
  notify();
}

/* ---------- Saying how it's going ---------- */

function when(ts) {
  const d = new Date(ts);
  const time = fmtTime(d.getHours() * 60 + d.getMinutes());
  const key = toKey(d);
  return key === todayKey() ? `at ${time}` : `on ${fmtShortDate(key)} at ${time}`;
}

export function describe() {
  const s = status();
  if (!s.on) {
    if (s.problem === 'erased') return "Off. Sync stopped because the sync server's copy was erased from another device. Turn sync on to send this device's copy.";
    if (s.problem === 'taken') return "Off. Your sync server is in use by a different Bearings, one this device isn't linked to.";
    if (s.problem === 'other') return 'Off. Your sync server now belongs to Bearings on another device. Link this device from that one.';
    return 'Off. Bearings is only on this device.';
  }
  const waiting = `${s.waiting ? ` ${s.waiting === 1 ? '1 change is' : `${s.waiting} changes are`} waiting to go out.` : ''}${s.keysWaiting && !s.busy ? " Your new passphrase or recovery key hasn't reached your other devices yet." : ''}`;
  if (s.problem === 'offline') return `On, but the sync server couldn't be reached ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (s.problem === 'server') return `On, but the sync server had a problem ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (!s.lastOk) return 'On. Syncing for the first time...';
  return `On. Last synced ${when(s.lastOk)}.${waiting}`;
}
