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
// is a row in the sync store. It isn't encrypted: it holds record ids, counts and the secret of that
// box, nothing you wrote. Every tab of Bearings here shares the row, so each change to it is made to what
// it says at that moment, in one transaction (update), and st is only what it last said.
//
// A tab that still has version 38 or 39 open (they sync the same way, so 38 below means both) doesn't do
// that: it writes the whole row as it remembers it, which wipes what others noted there since. So a second
// row, which 38 never touches, keeps what matters (rowsOf, read). It also says whether everything here was
// compared with the server once: 38 could save a record and close before noting that it had to be sent.

import * as store from './store.js';
import * as db from './db.js';
import * as cx from './crypto.js';
import * as keys from './keys.js';
import { SYNC_URL } from './config.js';
import { damagedWords } from './damage.js';
import { FORMAT, formatOf, BEHIND, madeByNewer } from './format.js';
import { fmtTime, fmtShortDate, toKey, todayKey } from './dates.js';

const EVERY = 30000; // fetches changes this often while open and on screen
const SOON = 1500; // sends a change this long after it's saved, so quick edits go together
const BATCH = 200; // records per push, and
const BIGGEST = 4_000_000; // characters of them, which is half of what the server takes at once
const REFUSED_AGAIN = 3600000; // tries a record the server refused again after an hour, or once it's changed
const ALL_REFUSED = 20; // so many refused and none taken: that isn't about the records
const ROUNDS = 5; // most back-and-forths in one sync
const DAY = 86400000;
const MOST_PAGES = 2000; // a million records; a server that keeps saying there's more is broken
const TURN = 10000; // how long a tab waits for another one here to finish syncing

// run: made anew each time sync is turned on here, so what's left of an earlier time can't change this one.
// dirty: the records still to be sent, "store:id" with a number that's different after each change.
// refused: the ones among them that the server won't take, "store:id" with { n: that number, at }.
// format: the highest one come across in anyone's settings (format.js), which are sealed, so it counts for good.
// told: the number the server itself gave last. Nothing proves that one, so it counts until it says another.
// keysNewer: the version of a key box this one can't read.
// mark: the last record this device has read, as { seq, k, iv }. afresh: seal what goes out again (below).
// Only in the second row: check: the "store:id" of the records still to be compared with the server, while
// that's going on; checkedAt: when it was last done; older: an older version wrote the row since.
const ROW = 'state';
const OWN = 'state-own';
const fresh = () => ({ id: ROW, turn: 0, told: 1, check: null, checkedAt: 0, older: false, run: null, noted: 0, on: false, cursor: 0, mark: null, epoch: null, afresh: false, refused: {}, dirty: {}, lastOk: null, problem: null, problemAt: null, behind: null, mended: null, box: null, boxFor: null, keysSeen: null, keysSent: '', keysNewer: null, format: 1 });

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

// By the time this device looks, others may have brought such a server past where it had read to. So it
// asks for the last record it read again, each time. That one is either still in its place, or it was
// changed since and has moved further on. Anything else in its place means the server was put back.
// records: what the server gave from just before the mark on. more: there are more pages.
export function wentBack({ cursor, mark }, records, more = false) {
  if (!cursor || mark?.seq !== cursor) return false; // none kept: a device coming from version 38, or an empty server
  const there = records.find((r) => r?.seq === cursor);
  if (there) return `${there.s}:${there.id}` !== mark.k || there.iv !== mark.iv;
  const moved = records.find((r) => r && `${r.s}:${r.id}` === mark.k);
  return moved ? moved.iv === mark.iv : !more;
}
const markAt = (records, seq) => {
  const last = records.at(-1);
  return last && last.seq === seq ? { seq, k: `${last.s}:${last.id}`, iv: last.iv } : null;
};

// The two rows for this state. turn: a number that's the same in both until something else writes the first.
export function rowsOf({ check, checkedAt, older, swept, ...s }, had = 0) {
  const row = { ...s, id: ROW, turn: Math.max(s.turn || 0, had) + 1 };
  const { turn, run, noted, cursor, lastOk, format, dirty } = row;
  return [row, { id: OWN, turn, run, noted, cursor, lastOk, format, dirty: s.on ? dirty : {}, check, checkedAt, older }];
}

// And the state from those rows. When a tab on 38 wrote the first one since, what was noted here is put
// back. Sending something twice costs little, and missing it would lose it.
export function read(rows) {
  const row = rows.find((r) => r.id === ROW);
  const own = rows.find((r) => r.id === OWN);
  const s = afterUpdate({ ...fresh(), behind: row ? undefined : null, ...(row || {}) });
  if (!s.on) return s;
  if (own && ['turn', 'cursor', 'lastOk'].every((k) => own[k] === row[k])) return { ...s, check: own.check, checkedAt: own.checkedAt, older: own.older };
  return {
    ...s,
    turn: Math.max(s.turn, own?.turn || 0),
    run: own?.run ?? s.run,
    noted: Math.max(s.noted, own?.noted || 0),
    format: Math.max(formatOf(s.format), formatOf(own?.format)),
    dirty: { ...s.dirty, ...own?.dirty },
    checkedAt: own && !own.check ? own.checkedAt : 0, // cut off partway: it starts over
    older: true,
    swept: true,
  };
}

// Whether everything here still has to be compared with the server: once after version 38, and while a tab
// goes on using it, once a day.
export const unchecked = (s, now = Date.now()) => s.on && !s.check && (!s.checkedAt || (s.older && Math.abs(now - s.checkedAt) > DAY));

// Something on this device couldn't be opened: fetch everything again for a good copy, once, and
// then once a day while it stays that way, or when an update may have learned to open it.
export function mend(s, damaged, now = Date.now()) {
  if (!s.on) return s;
  if (!damaged.length) return s.mended ? { ...s, mended: null } : s;
  const sig = [...damaged].sort().join(' ');
  if (s.mended?.keys === sig && s.mended.format === FORMAT && now - (s.mended.at || 0) < 86400000) return s;
  return { ...s, cursor: 0, mended: { keys: sig, format: FORMAT, done: false, at: now } };
}

// The same row with these records on the list of what to send.
function noted(s, ks, now = Date.now()) {
  if (!ks.length) return s;
  const n = Math.max(now, (s.noted || 0) + 1);
  return { ...s, noted: n, dirty: { ...s.dirty, ...Object.fromEntries(ks.map((k) => [k, n])) } };
}

// And without the ones that are done. dirty: what the list said when they went out; one that was
// changed since stays.
function without(s, ks, dirty = s.dirty) {
  const left = { ...s.dirty };
  for (const k of ks) if (left[k] === dirty[k]) delete left[k];
  return { ...s, dirty: left };
}

// The records the server refused as they are now.
export const refusedOf = (s) => Object.keys(s.refused || {}).filter((k) => s.dirty[k] && s.dirty[k] === s.refused[k].n);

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
  waiting: Object.keys(st.dirty).length - refusedOf(st).length,
  refused: refusedOf(st), // records the server won't take
  mending: !!(st.on && st.mended && !st.mended.done), // still looking for good copies of damaged records
  keysWaiting: keysWaiting(), // a new passphrase or recovery key hasn't gone out yet
  busy: !!running,
  keysNewer: !!st.keysNewer?.endsWith(UNREAD), // a newer Bearings changed one of them
});

const keysWaiting = () => st.on && !!store.keysMark() && store.keysMark() !== st.keysSent;

// How a key box this version can't read is noted: with what this version does know, so it's looked at
// again after an update.
const UNREAD = ` for ${keys.READS}`;

let missed = false; // a tab on 38 was busy here, and it never says which records it changed
const look = (rows) => {
  const s = read(rows);
  if (s.swept) missed = true;
  return s;
};
function now(s) {
  st = s;
  store.noteFormat(Math.max(formatOf(s.format), formatOf(s.told)));
}
// Another device's settings say a newer version is in use. Only an update changes that.
const outdated = () => Math.max(formatOf(st.format), formatOf(store.state.settings.format)) > FORMAT;
const reread = async () => now(look((await db.getSome({ sync: [ROW, OWN] })).sync));
// Changes the row. edit(s) returns what it should say, or null to leave it as it is.
async function update(edit, o) {
  let last;
  await store.saveSync((rows, all) => {
    const s = look(rows);
    const next = edit(s, all);
    last = next || s;
    return next && rowsOf(next, s.turn);
  }, o);
  now(last);
}
// The same, only while sync is still the way it was when this began.
const updateOf = (run, edit, o) => update((s, all) => (s.on && s.run === run ? edit(s, all) : null), o);

class SyncError extends Error {
  constructor(code, data = null) {
    super(code);
    this.code = code;
    this.data = data;
  }
}

/* ---------- Starting ---------- */

let wasOpen = false;
let opened = false; // not synced yet since Bearings was unlocked

export async function init() {
  if (!available()) return;
  await reread();
  store.setSyncHooks({
    rows: [ROW, OWN],
    note(rows, ks) {
      const s = look(rows);
      return s.on ? rowsOf(noted(s, ks)) : null;
    },
    wrote(rows, saved) {
      now(read(rows));
      if (!saved) return;
      clearTimeout(soonTimer);
      soonTimer = setTimeout(syncNow, SOON);
    },
    // Another tab changed the row, or put another Bearings here.
    async changed(all) {
      if (all) token = null;
      await reread();
      notify();
    },
  });
  store.subscribe(() => {
    const open = store.getStatus() === 'open';
    if (open && !wasOpen) {
      opened = true;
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
    if (visible || status().waiting || keysWaiting()) syncNow();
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
  if (code === 'old-format') return new store.Problem(madeByNewer("What's on your other device"));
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

// One tab at a time. Two sending the same change put it on the server twice, and to the next pull that
// looks as if the server had been put back (wentBack). One that's asleep may never finish, so after a
// while this goes ahead without it: that costs a second look at everything, and loses nothing.
async function inTurn(work) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), TURN);
  let began = false;
  const begin = () => {
    began = true;
    clearTimeout(timer);
    return work();
  };
  try {
    return await (navigator.locks ? navigator.locks.request('bearings-sync', { signal: late.signal }, begin) : begin());
  } catch (err) {
    if (began) throw err;
    return begin();
  }
}

export function syncNow() {
  if (!available() || !st.on || store.getStatus() !== 'open' || outdated()) return Promise.resolve();
  clearTimeout(soonTimer);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    const { run } = st;
    try {
      await inTurn(async () => {
        let rounds = 0;
        do {
          again = false;
          await cycle();
        } while (again && st.on && ++rounds < ROUNDS);
      });
      if (!store.behind()) await updateOf(run, (s) => ({ ...s, problem: null, problemAt: null, lastOk: Date.now() }));
    } catch (err) {
      await failed(err, run).catch(console.error);
    } finally {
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
  if (opened) {
    await update((s) => mend(s, store.damagedKeys()));
    opened = false;
  } else await reread();
  if (!st.on || outdated()) return; // another tab turned it off, or heard of a newer Bearings
  if (missed) {
    missed = false;
    await store.catchUp(true);
  }
  if (!(await pull())) return;
  if (unchecked(st)) {
    await startCheck();
    if (!(await pull())) return;
  }
  // The settings say whether this version may still change things, so without them nothing goes out.
  if (store.damagedKeys().includes('settings:settings') || !(await push())) return;
  try {
    await shareKeys(serverKeys);
  } catch (err) {
    const code = err instanceof SyncError ? err.code : '';
    if (code === 'keys-changed') again = true; // another device got in first: take its change in, then send
    else if (['offline', 'unclaimed', 'wrong-token'].includes(code)) throw err;
    else console.error(err); // the records are fine; status() says the keys are still waiting
  }
}

// Compares everything here with everything on the server. All of it is fetched once more. What comes back
// is off the list (check), and at the end only what's left there is sent (pull). So what the server has
// already isn't sent again, the later change still wins, and if it's cut off, it goes on from there.
const startCheck = () => update((s, all) => (unchecked(s) ? { ...s, cursor: 0, mark: null, check: all, older: false } : null), { everyKey: true });

// The secret of the key box is only good for the vault it was made from. After a backup of another
// Bearings is restored in another tab, what's in that box would be keys to other data.
const boxHere = () => !!st.box && st.boxFor === store.vaultId();

// Takes in a passphrase or recovery key changed on another device, and sends one changed here.
async function shareKeys(version) {
  if (!Number.isSafeInteger(version)) return; // a sync server from before this
  const { run } = st;
  if (!boxHere()) {
    const mine = { boxFor: store.vaultId(), box: await store.keyBoxSecret(), keysSeen: null, keysSent: '' };
    await updateOf(run, (s) => ({ ...s, ...mine }));
  }
  const proof = await cx.keyBoxProof(st.box);
  let base = version;
  let ahead = !version || store.keysMark() !== st.keysSent;
  if (st.keysNewer === `${version}${UNREAD}`) return;
  if (version && version !== st.keysSeen) {
    const from = store.vaultId();
    const got = await call('keys/get', { proof }, false);
    const remote = await cx.openKeyBox(st.box, got).catch(() => null);
    base = got.at;
    if (keys.isNewer(remote)) {
      // Left as it is, with nothing sent, or an old passphrase could take the place of a new one.
      await updateOf(run, (s) => ({ ...s, keysNewer: `${base}${UNREAD}` }));
      return;
    }
    // A damaged box is only replaced once something is changed here.
    if (remote) ahead = await store.adoptKeys(remote, from);
    const mark = store.keysMark();
    await updateOf(run, (s) => ({ ...s, keysSeen: base, keysNewer: null, ...(ahead ? {} : { keysSent: mark }) }));
  }
  const mine = store.sharedKeys();
  if (!ahead || !mine) return;
  const mark = store.keysMark();
  const res = await call('keys/put', { proof, base, ...(await cx.sealKeyBox(st.box, mine)) });
  await updateOf(run, (s) => ({ ...s, keysSeen: res.at, keysSent: mark }));
}

// For a locked device: looks for a passphrase or recovery key changed elsewhere. It's only a look,
// so when the server can't be reached, this device goes on with the ones it has.
// within: skips it if the last look was this recent. wait: gives up waiting after this long.
let looking = null;
let lookedAt = 0;
let heard = false; // whether the last look got an answer
export function lookForKeys({ within = 0, wait = 0 } = {}) {
  if (!available() || !st.on || !boxHere() || store.getStatus() !== 'locked') return Promise.resolve();
  if (!looking && Date.now() - lookedAt >= within) looking = askForKeys().finally(() => { looking = null; });
  if (!looking) return Promise.resolve();
  return wait ? Promise.race([looking, new Promise((r) => { setTimeout(r, wait); })]) : looking;
}

// Whether this locked device may have missed a change: it can't reach the server, or hasn't been
// opened since it learned to look.
export const mayBeBehind = () => available() && st.on && (!boxHere() || !heard);

async function askForKeys() {
  const mine = st;
  const from = store.vaultId();
  heard = false;
  try {
    const got = await call('keys/get', { proof: await cx.keyBoxProof(mine.box) }, false, false, AbortSignal.timeout?.(8000));
    lookedAt = Date.now();
    heard = true;
    if (got.at === mine.keysSeen) return;
    const remote = await cx.openKeyBox(mine.box, got);
    const note = (what) => updateOf(mine.run, (s) => (s.boxFor === from ? { ...s, ...what } : null));
    if (keys.isNewer(remote)) return void (await note({ keysNewer: `${got.at}${UNREAD}` })); // the lock screen says so
    const ahead = await store.adoptKeys(remote, from);
    const mark = store.keysMark();
    // With something new here, the next sync looks again and sends it.
    await note({ keysNewer: null, ...(ahead ? {} : { keysSeen: got.at, keysSent: mark }) });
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
  const { run } = st;
  if (st.afresh) {
    await store.sealAgain(Object.keys(st.dirty));
    await updateOf(run, (s) => ({ ...s, afresh: false }));
  }
  const { dirty, epoch, refused } = st;
  const lately = refusedOf(st).filter((k) => Math.abs(Date.now() - refused[k].at) < REFUSED_AGAIN);
  const left = Object.keys(dirty).filter((k) => !lately.includes(k));
  let taken = 0;
  const not = [];

  // Sends these. If the server won't have them, halves them until it's clear which one it is, so one
  // record never holds up the others. Returns false when everything has to start over.
  const send = async (records) => {
    const ks = records.map((r) => `${r.s}:${r.id}`);
    const { cursor } = st;
    let res;
    try {
      res = await call('push', { records, format: FORMAT });
      if (res.epoch !== epoch || isAhead(cursor, res.seq)) return await startOver(res, run);
    } catch (err) {
      if (err?.code === 'old-format') {
        await updateOf(run, (s) => ({ ...s, told: Math.max(formatOf(err.data?.format), FORMAT + 1) }));
        return false;
      }
      if (!['bad-records', 'too-big'].includes(err?.code)) throw err;
      if (records.length > 1) {
        const half = Math.ceil(records.length / 2);
        return (await send(records.slice(0, half))) && send(records.slice(half));
      }
      const [k] = ks;
      not.push(k);
      if (!taken && not.length >= ALL_REFUSED) {
        await updateOf(run, (s) => ({ ...s, refused }));
        throw err;
      }
      await updateOf(run, (s) => {
        const still = Object.fromEntries(refusedOf(s).map((x) => [x, s.refused[x]]));
        return { ...s, refused: { ...still, [k]: { n: dirty[k], at: Date.now() } } };
      });
      return true;
    }
    taken += records.length;
    // These are off the list once this device has also read past them. Without that it couldn't tell, if
    // the server is put back to an earlier copy, that they were ever there. Anything saved again while this
    // was on its way stays on the list to go next time.
    await updateOf(run, (s) => {
      const at = s.epoch === epoch ? s.cursor : -1;
      if (at >= res.seq) return without(s, ks, dirty); // another tab has
      if (at === res.seq - records.length) return { ...without(s, ks, dirty), cursor: res.seq, mark: markAt([{ ...records.at(-1), seq: res.seq }], res.seq) };
      again = true; // others came in between: these come back with them on the next round
      return null;
    });
    return true;
  };

  let batch = [];
  let size = 0;
  const gone = []; // on the list, with nothing here to send
  for (const k of left) {
    const [s, id] = split(k);
    const box = db.STORES.includes(s) ? await store.localBox(s, id) : null;
    if (!box?.ct) {
      gone.push(k);
      continue;
    }
    if (batch.length === BATCH || (batch.length && size + box.ct.length > BIGGEST)) {
      if (!(await send(batch))) return false;
      batch = [];
      size = 0;
    }
    batch.push({ s, id, iv: box.iv, ct: box.ct });
    size += box.ct.length;
  }
  if (batch.length && !(await send(batch))) return false;
  if (gone.length) await updateOf(run, (s) => without(s, gone, dirty));
  return true;
}

// One page of records from the server, checked: every page has to get further than the last.
async function page(since, n) {
  const res = await call('pull', { since, format: FORMAT });
  const ok = Array.isArray(res.records) && Number.isSafeInteger(res.seq) && typeof res.epoch === 'string';
  if (!ok || n >= MOST_PAGES || (res.more && !(res.records.length && res.seq > since))) throw new SyncError('bad-answer');
  return { ...res, records: res.records.filter((r) => r && typeof r === 'object') };
}

// Whether this version may take this page in. A newer Bearings may have saved things it would spoil.
// A server from before formats can't say so. Only the settings can, and they may come on a later page than
// what they're about. Nothing is sent before every page has been looked at, so the server's copies are safe.
async function mayTake(res, run) {
  const told = formatOf(res.format);
  const sealed = await store.formatIn(res.records);
  if (told !== formatOf(st.told) || sealed > formatOf(st.format)) await updateOf(run, (s) => ({ ...s, told, format: Math.max(formatOf(s.format), sealed) }));
  return Math.max(told, sealed) <= FORMAT;
}

async function pull() {
  let more = true;
  for (let n = 0; more; n++) {
    const { run, epoch, mark, cursor } = st;
    const res = await page(n ? cursor : Math.max(0, cursor - 1), n);
    if (res.epoch !== epoch || isAhead(cursor, res.seq) || (!n && wentBack({ cursor, mark }, res.records, res.more))) return startOver(res, run);
    if (!(await mayTake(res, run))) return false;
    serverKeys = res.keys;
    more = res.more;
    let looked = false;
    const came = new Set(res.records.map((r) => `${r.s}:${r.id}`));
    await store.applyRemote(res.records, (rows, { taken, same, keep, unknown }) => {
      const s = look(rows);
      // Turned off meanwhile, or another Bearings is here now: none of this belongs here any more.
      if (!s.on || s.run !== run) throw new SyncError('stopped');
      // What came is newer than what was waiting here, or the same: that doesn't need sending any more.
      let next = without(s, [...taken, ...same]);
      next = noted(next, keep.filter((k) => !(k in next.dirty)));
      if (unknown) next.behind = KNOWN;
      if (next.check) next.check = next.check.filter((k) => !came.has(k));
      // Another tab may have started over meanwhile: then what came before this page isn't here yet.
      if (s.epoch === epoch && s.cursor >= cursor && res.seq >= s.cursor) {
        next.mark = markAt(res.records, res.seq) || (s.mark?.seq === res.seq ? s.mark : null);
        next.cursor = res.seq;
        // All of it has been here now, so the server doesn't have what's left.
        if (next.check && !more) next = { ...noted(next, next.check.filter((k) => !(k in next.dirty))), check: null, checkedAt: Date.now() };
      }
      looked = !more && !!s.mended && !s.mended.done;
      if (looked) next.mended = { ...s.mended, done: true };
      return rowsOf(next);
    });
    if (looked) store.emitChange(); // Today says what's still missing, if anything
  }
  return true;
}

// The server isn't the one this device knew: it was erased and set up again (another epoch), or put back to
// an earlier copy. Everything is fetched again, and what the server doesn't have is sent again. After
// it was put back, that's sealed afresh first: the same sealed record in the same place as before would
// look to another device as if nothing had happened.
async function startOver({ epoch }, run) {
  await updateOf(run, (s, all) => noted({ ...s, epoch, cursor: 0, mark: null, afresh: s.afresh || epoch === s.epoch, keysSeen: null, keysSent: '', check: null, checkedAt: Date.now(), older: false }, all), { everyKey: true });
  again = true;
  return false;
}

async function failed(err, run) {
  if (store.getStatus() !== 'open') return; // locked partway; it carries on after unlocking
  const code = err instanceof SyncError ? err.code : 'app';
  if (code === 'unclaimed' || code === 'wrong-token') {
    // The server was erased from another device, or belongs to a different Bearings now.
    // Stop here; everything on this device stays as it is.
    await updateOf(run, () => ({ ...fresh(), problem: code === 'unclaimed' ? 'erased' : 'other', problemAt: Date.now() }));
    token = null;
    return;
  }
  if (code === 'app') console.error(err);
  await updateOf(run, (s) => ({ ...s, problem: { offline: 'offline', app: 'here' }[code] || 'server', problemAt: Date.now() }));
}

/* ---------- Turning it on and off ---------- */

export async function turnOn() {
  store.needCurrent();
  await store.stillHere(); // or this would claim the server for data that's gone from here
  token = await store.syncToken();
  let res;
  try {
    res = await call('claim', {});
  } catch (err) {
    if (err?.code === 'taken') {
      await update(() => ({ ...fresh(), problem: 'taken', problemAt: Date.now() }));
      notify();
    }
    throw plain(err);
  }
  await running;
  await update((s, all) => noted({ ...fresh(), run: store.uid(), on: true, epoch: res.epoch, checkedAt: Date.now() }, all), { everyKey: true });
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
    await store.stillHere();
    if (!token) token = await store.syncToken();
    try {
      await call('reset', {});
    } catch (err) {
      throw plain(err);
    }
  }
  await update((s) => ({ ...fresh(), format: s.format }));
  notify();
}

/* ---------- Linking another device ---------- */

// On the device that already has Bearings: a one-time code for the new device.
export async function makeLinkCode() {
  if (!st.on) throw new store.Problem('Turn on sync first.');
  store.needCurrent();
  // Until all of it has been on the server once, a new device would start with less, or with nothing.
  if (!st.lastOk) await syncNow();
  if (!st.lastOk) throw new store.Problem("What's on this device hasn't all reached your sync server yet, so another device would miss some of it. Check the connection, wait until this page says it synced, then try again.");
  if (!token) token = await store.syncToken();
  const code = cx.newLinkCode();
  const sealed = await cx.sealLink(cx.parseLinkCode(code), await store.vaultForLink());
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
  await store.linkFrom(pendingLink.vault, secret, async (t, box) => {
    token = t;
    const records = [];
    let since = 0;
    let more = true;
    let epoch = null;
    let mark = null;
    try {
      for (let n = 0; more; n++) {
        const res = await page(since, n);
        records.push(...res.records);
        mark = markAt(res.records, res.seq) || mark;
        if (formatOf(res.format) > FORMAT) throw new store.Problem(madeByNewer("What's on your other device"));
        ({ seq: since, more, epoch } = res);
      }
    } catch (err) {
      throw plain(err);
    }
    // Without these it would make starting ones of its own, and every device would have two sets.
    if (!records.some((r) => r.s === 'settings' || r.s === 'categories')) {
      throw new store.Problem("Your other device hasn't sent what it has yet. Open Bearings there and wait until Settings says it synced. Then try again here.");
    }
    const next = { ...fresh(), ...box, run: store.uid(), on: true, cursor: since, mark, epoch, checkedAt: Date.now(), lastOk: Date.now(), behind: records.some((r) => !db.STORES.includes(r.s)) ? KNOWN : null };
    return { records, sync: rowsOf(next) };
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

export function refusedLine(ks) {
  if (!ks.length) return '';
  const [they, them] = ks.length === 1 && ks[0] !== 'settings:settings' ? ['It', 'it'] : ['They', 'them'];
  return ` ${damagedWords(ks).replace(/^./, (c) => c.toUpperCase())} couldn't be sent to your other devices. ${they} may be too long. Shorten ${them}, and Bearings tries again.`;
}

export function describe() {
  const s = status();
  if (!s.on) {
    if (s.problem === 'erased') return "Off. Sync stopped because the sync server's copy was erased from another device. Turn sync on to send this device's copy.";
    if (s.problem === 'taken') return "Off. Your sync server is in use by a different Bearings, one this device isn't linked to.";
    if (s.problem === 'other') return 'Off. Your sync server now belongs to Bearings on another device. Link this device from that one.';
    return 'Off. Bearings is only on this device.';
  }
  if (store.behind()) return `Paused. ${BEHIND}${s.waiting ? ` What waits to be sent stays here until then.` : ''}`;
  const newer = s.keysNewer ? " A newer Bearings changed your passphrase or recovery key, and this device can't read the change yet. Reload this page while you're online to update." : '';
  const waiting = `${s.waiting ? ` ${s.waiting === 1 ? '1 change is' : `${s.waiting} changes are`} waiting to go out.` : ''}${s.keysWaiting && !s.busy ? " Your new passphrase or recovery key hasn't reached your other devices yet." : ''}`;
  if (s.problem === 'offline') return `On, but the sync server couldn't be reached ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (s.problem === 'here') return `On, but something on this device stopped it ${when(s.problemAt)}. It may be out of space.${waiting} Bearings keeps trying.`;
  if (s.problem === 'server') return `On, but the sync server had a problem ${when(s.problemAt)}.${waiting} Bearings keeps trying.`;
  if (!s.lastOk) return 'On. Syncing for the first time...';
  return `On. Last synced ${when(s.lastOk)}.${waiting}${refusedLine(s.refused)}${newer}`;
}
