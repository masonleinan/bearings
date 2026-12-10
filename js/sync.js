// Keeps Bearings the same on every linked device, through your own sync server.
//
// Records go to the server exactly as they're sealed on this device, so the server can't read
// them. Each change is sent shortly after it's saved; changes from other devices are fetched
// when Bearings is unlocked, when it comes back on screen, and every 30 seconds while it's open.
// Without a connection, changes wait on this device and go out later. When the same record was
// changed on two devices, the later change wins (merge.js).
//
// This device's bookkeeping (on or off, how far it has read, which records still need sending)
// is kept unencrypted in the sync store: it holds record ids and counts, nothing you wrote.

import * as store from './store.js';
import * as db from './db.js';
import * as cx from './crypto.js';
import { SYNC_URL } from './config.js';
import { fmtTime, fmtShortDate, toKey, todayKey } from './dates.js';

const EVERY = 30000; // fetches changes this often while open and on screen
const SOON = 1500; // sends a change this long after it's saved, so quick edits go together
const BATCH = 200; // records per push
const ROUNDS = 5; // most back-and-forths in one sync

const fresh = () => ({ id: 'state', on: false, cursor: 0, epoch: null, dirty: {}, lastOk: null, problem: null, problemAt: null });

let st = fresh();
let token = null; // proves to the server this is our Bearings; only in memory while unlocked
let running = null;
let again = false;
let soonTimer = null;
let pendingLink = null; // a used link code's contents, kept until the passphrase works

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
  busy: !!running,
});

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
  st = { ...fresh(), ...((await db.get('sync', 'state')) || {}) };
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
    if (open && !wasOpen) syncNow();
    if (!open) token = null;
    wasOpen = open;
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, EVERY);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNow();
  });
  window.addEventListener('online', () => syncNow());
}

/* ---------- Talking to the server ---------- */

// The body goes as plain text, which browsers send without a permission check first.
async function call(route, body, withToken = true) {
  let res;
  try {
    res = await fetch(`${SYNC_URL}/${route}`, {
      method: 'POST',
      body: JSON.stringify(withToken ? { token, ...body } : body),
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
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
    return new store.Problem('Your sync server is already in use by Bearings on another device. Erase Bearings here, then link this device from the other one.');
  }
  if (!code) return err;
  return new store.Problem(`The sync server didn't accept that (${code}). Try again in a minute.`);
}

// Other requests to the sync server, such as notifications. Needs sync on.
export async function serverCall(route, body) {
  if (!available() || !st.on) throw new store.Problem('Turn on sync first.');
  if (!token) token = await store.syncToken();
  try {
    return await call(route, body);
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
  if (await pull()) await push();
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
      if (res.epoch !== st.epoch) return startOver(res.epoch);
    }
    // Anything saved again while this was on its way stays marked to go next time.
    batch.forEach((k, j) => {
      if (st.dirty[k] === seen[j]) delete st.dirty[k];
    });
    await saveState();
  }
  return true;
}

async function pull() {
  let more = true;
  while (more) {
    const res = await call('pull', { since: st.cursor });
    if (res.epoch !== st.epoch) return startOver(res.epoch);
    if (res.records.length) {
      const seen = { ...st.dirty };
      const { keep, taken } = await store.applyRemote(res.records);
      // A newer copy came in, so this device's older change doesn't need sending,
      // unless it was saved again meanwhile.
      for (const k of taken) if (k in st.dirty && st.dirty[k] === seen[k]) delete st.dirty[k];
      for (const k of keep) st.dirty[k] = (st.dirty[k] || 0) + 1;
    }
    st.cursor = res.seq;
    more = res.more;
    await saveState();
  }
  return true;
}

function startOver(epoch) {
  st.epoch = epoch;
  st.cursor = 0;
  for (const k of store.allKeys()) st.dirty[k] = (st.dirty[k] || 0) + 1;
  again = true;
  return false;
}

function failed(err) {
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
    throw plain(err);
  }
  await running;
  st = { ...fresh(), on: true, epoch: res.epoch };
  for (const k of store.allKeys()) st.dirty[k] = 1;
  await saveState();
  notify();
  await syncNow();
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
  if (!code) throw new store.Problem("That isn't a link code. It's 10 letters and numbers, like K7QM2-XPA4R.");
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
      while (more) {
        const res = await call('pull', { since });
        records.push(...res.records);
        ({ seq: since, more, epoch } = res);
      }
    } catch (err) {
      throw plain(err);
    }
    st = { ...fresh(), on: true, cursor: since, epoch, lastOk: Date.now() };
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
    if (s.problem === 'other') return 'Off. Your sync server now belongs to Bearings on another device. Link this device from that one.';
    return 'Off. Bearings is only on this device.';
  }
  const waiting = s.waiting ? ` ${s.waiting === 1 ? '1 change is' : `${s.waiting} changes are`} waiting to go out.` : '';
  if (s.problem === 'offline') return `On, but the sync server couldn't be reached ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (s.problem === 'server') return `On, but the sync server had a problem ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (!s.lastOk) return 'On. Syncing for the first time...';
  return `On. Last synced ${when(s.lastOk)}.${waiting}`;
}
