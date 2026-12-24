// In-memory state backed by encrypted IndexedDB. Nothing can be read until Bearings is unlocked.
// Every change goes through save(), which updates memory, tells the screen to redraw,
// then encrypts the record and writes it to disk.

import * as db from './db.js';
import * as cx from './crypto.js';
import { pick, after, mergeSettings, sameRecord, settingTimes, changedHere, STARTING } from './merge.js';
import { damagedWords } from './damage.js';
import * as keys from './keys.js';
import { FORMAT, formatOf, BEHIND, madeByNewer } from './format.js';

const defaultSettings = () => ({ id: 'settings', ...STARTING });

// Every store but settings is a list of records.
const LISTS = db.STORES.filter((s) => s !== 'settings');
export const state = { ...Object.fromEntries(LISTS.map((s) => [s, []])), settings: defaultSettings() };

let vault = null; // the wrapped keys; readable, but useless without a passphrase, recovery key or device
let masterKey = null; // present only while unlocked
let idKey = null; // for record ids made from their content (stableId); present only while unlocked
// What this unlocked session writes with: { key, vault: the vaultId it belongs to, known }. known has, for
// each "store:id", the iv of the copy on the disk that this tab last wrote or took in. Every sealing has
// a new iv, so another one there means that another tab changed the record since.
let ring = null;
let moved = false; // another tab put another Bearings here while this one was open or being set up
let status = 'loading'; // 'loading', 'setup', 'locked' or 'open'

// Records on this device that couldn't be opened, as "store:id". They aren't in state, but they
// aren't deleted either. So while there are any, they're never sent or backed up, and the jobs that
// work on their own (bill reminders, Google) wait: to them, a missing bill or event looks deleted.
// Each one leaves the list when a good copy arrives through sync or it's saved again.
const damaged = new Set();
export const damagedKeys = () => [...damaged];

export const getStatus = () => status;
export const deviceUnlockOn = () => !!vault?.device;

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
// One listener failing (a screen that can't be drawn) mustn't stop the others, or the save behind it.
// outside: what changed came from another tab or device, not from something done here.
const emit = (outside = false) => listeners.forEach((fn) => {
  try {
    fn(outside);
  } catch (err) {
    console.error(err);
  }
});

// sync.js keeps a list of what still has to be sent. A record and its place on that list are saved in one
// step, so there's never one without the other: note(rows, keys) gets sync.js's rows on the disk (the ones
// with the ids in hooks.rows) and the "store:id" of the records being saved, and returns the rows to have
// (null to leave them). wrote(rows) then says what they are. changed(all) is for when another tab changed
// those, or all that's here was replaced.
let hooks = {};
export const setSyncHooks = (h) => { hooks = h; };
// google.js hears about each record saved too, to send calendar changes to Google.
const writeListeners = new Set();
export const onWrite = (fn) => writeListeners.add(fn);
// Redraws after quiet saves (Google Calendar changes brought in). They don't come from something done here.
export const emitChange = () => emit(true);

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// A plain-language error the screen can show as-is.
export class Problem extends Error {
  constructor(message) {
    super(message);
    this.plain = true;
  }
}

const STARTERS = [
  ['Work', 'teal'],
  ['Errands', 'blue'],
  ['Home', 'purple'],
  ['Bills', 'red'],
  ['Health', 'green'],
  ['Social', 'orange'],
];

// Records are named "store:id" where several stores are looked at together.
const split = (k) => {
  const at = k.indexOf(':');
  return [k.slice(0, at), k.slice(at + 1)];
};
const byStore = (ks) => {
  const out = {};
  for (const [s, id] of ks.map(split)) (out[s] ||= []).push(id);
  return out;
};
// Those records as they are on the disk: Map "store:id" -> box.
async function boxesOf(ks) {
  const found = await db.getSome(byStore(ks));
  return new Map(Object.entries(found).flatMap(([s, boxes]) => boxes.map((b) => [`${s}:${b.id}`, b])));
}
// What's in a sealed record, or null when it can't be opened.
const opened = (key, s, box) => cx.open(key, s, box).catch(() => null);

/* ---------- Opening and locking ---------- */

export async function init() {
  vault = (await db.get('vault', 'vault')) || null;
  status = vault ? 'locked' : 'setup';
  // A tab that was asleep may have missed what other tabs said.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') catchUp().catch(console.error);
  });
}

// The secret behind record ids: kept with the wrapped keys once the first master key was replaced.
const idSecretOf = (v, key) => (v.ids ? cx.openSecret(key, 'record-ids', v.ids) : cx.recordIdSecret(key));

const BETWEEN = 'Bearings was changed in another tab. Try again.';

// What's here is read in line with the saves (inLine). So one made just before locking is on the disk first,
// and what another tab saves or fetches while this one is still opening records is taken in right after.
// of: the vault this key is from (vaultId). Another tab may put another one here at any moment, and this
// one's memory of it changes too, so it's looked at again until everything is open.
async function openWith(key, of) {
  const starting = await inLine(() => readIn(key, of));
  if (starting.length) {
    // All at once, and before the settings: if it's cut off here, it's done over next time.
    // Distinct times keep the starters in this order (they sort by when they were made).
    if (starting.includes('categories')) {
      const now = Date.now();
      state.categories = STARTERS.map(([name, color], i) => ({ name, color, createdAt: now + i, id: uid(), updatedAt: now }));
      await writeRecords('categories', state.categories);
    }
    await writeRecords('settings', [state.settings]);
  }
  if (masterKey !== key) throw new Problem(SWAPPED);
  moved = false;
  status = 'open';
  emit();
}

// Reads and opens everything. Returns the stores that have to be given something to start with.
async function readIn(key, of) {
  const all = await db.readAll([...db.STORES, 'vault']);
  // The key changed in another tab since it was unwrapped: nothing here would open with the old one.
  if (all.vault[0]?.createdAt !== of) {
    await latestVault();
    throw new Problem(BETWEEN);
  }
  const lists = db.STORES.map((s) => all[s]);
  const out = {};
  const bad = [];
  const known = new Map();
  for (const [i, s] of db.STORES.entries()) {
    const opened = await Promise.all(lists[i].map((box) => cx.open(key, s, box).catch(() => {
      bad.push(`${s}:${box.id}`);
      return null;
    })));
    for (const box of lists[i]) known.set(`${s}:${box.id}`, box.iv);
    out[s] = opened.filter(Boolean);
  }
  // If that secret is damaged, the records still open. Only new ones that need an id made with it have to wait.
  const ids = await idSecretOf(all.vault[0], key).then(cx.recordIdKey).catch(() => null);
  if (vaultId() !== of) throw new Problem(BETWEEN);
  damaged.clear();
  for (const k of bad) damaged.add(k);
  masterKey = key;
  ring = { key, vault: of, known };
  idKey = ids;
  for (const s of LISTS) state[s] = out[s];
  // Without any, or with damaged ones, they count as never changed, so a good copy from sync wins over these.
  state.settings = out.settings[0] ? { ...defaultSettings(), ...out.settings[0] } : { ...defaultSettings(), at: settingTimes(STARTING) };
  if (all.settings.length) return [];
  return all.categories.length ? ['settings'] : ['categories', 'settings'];
}

function forget() {
  masterKey = null;
  ring = null;
  idKey = null;
  damaged.clear();
  for (const s of LISTS) state[s] = [];
  state.settings = defaultSettings();
}

export function lock() {
  if (status !== 'open') return;
  forget();
  status = 'locked';
  emit();
}

// "Lock now" locks the other tabs and windows too.
const others = 'BroadcastChannel' in globalThis ? new BroadcastChannel('bearings-lock') : null;
export function lockEverywhere() {
  others?.postMessage('lock');
  lock();
}
export const onLockElsewhere = (fn) => others?.addEventListener('message', (e) => { if (e.data === 'lock') fn(); });

// wrappingKey: a promise of it, since what's damaged can also be what it's worked out from.
async function unwrapOr(wrapped, wrappingKey, message) {
  try {
    return await cx.unwrap(wrapped, await wrappingKey);
  } catch {
    throw new Problem(message);
  }
}

const passKeyFor = async (v, passphrase) => cx.passphraseKey(passphrase, cx.fromB64(v.kdf.salt), v.kdf.rounds);

function recoveryBytes(code) {
  const bytes = cx.parseRecovery(code);
  if (!bytes) throw new Problem("That isn't a recovery key. It's 32 letters and numbers in groups of four.");
  return bytes;
}

// While this one is open, a different vault (a backup restored in another tab) is for other data than it
// holds. Nothing from here may be saved among that, so this tab locks, and the lock screen says why.
const SWAPPED = 'Bearings was set up again or restored in another tab, so nothing was changed here. Unlock it again to carry on.';
export const swapped = () => moved;
const swapListeners = [];
export const onSwapped = (fn) => swapListeners.push(fn); // fn() runs before anything is redrawn
async function stepAside() {
  const mine = ring;
  const now = (await db.get('vault', 'vault')) || null;
  if (ring !== mine) return; // done already
  vault = now;
  moved = true;
  swapListeners.forEach((fn) => fn());
  lock();
  forget(); // also when it was still being opened
  status = vault ? 'locked' : 'setup';
  await hooks.changed?.(true);
  emit();
}

// Another tab may have changed the passphrase or recovery key since this one read them.
async function latestVault() {
  const now = await db.get('vault', 'vault');
  if (!now) return;
  if (now.createdAt !== vault?.createdAt) {
    if (masterKey || !vault) {
      await stepAside();
      throw new Problem(SWAPPED);
    }
    vault = now;
    await hooks.changed?.(true);
  }
  vault = now;
}
export const stillHere = latestVault; // throws, and locks, when another Bearings is here now

function needKey() {
  if (!masterKey) throw new Problem(moved ? SWAPPED : 'Bearings is locked.');
}

// Unwraps the key with what was typed. New wrapped keys can arrive from another device while that's
// being worked out (it takes a moment); those are the ones that count, so then it's tried on them.
// part: 'byPass' or 'byRecovery'. Returns the key, and which vault it's from (vaultId).
async function unwrapTyped(part, kekFor, message) {
  await latestVault();
  for (;;) {
    const used = vault;
    if (keys.isNewer(used)) throw new Problem(madeByNewer('What this device has'));
    const key = await unwrapOr(used[part], kekFor(used), message).catch(() => null);
    if (vault[part].key !== used[part].key) continue;
    if (!key) throw new Problem(message);
    return { key, of: used.createdAt };
  }
}

export async function unlockWithPassphrase(passphrase) {
  const { key, of } = await unwrapTyped('byPass', (v) => passKeyFor(v, passphrase), "That passphrase didn't work.");
  await dropNews('pass'); // they know the new one
  await openWith(key, of);
}

export async function unlockWithRecovery(code) {
  const kek = await cx.secretKey(recoveryBytes(code), 'recovery');
  const { key, of } = await unwrapTyped('byRecovery', () => kek, "That recovery key didn't work.");
  await dropNews('recovery');
  await openWith(key, of);
}

// Nothing may come before asking for the face or fingerprint: a phone only allows that right after a tap.
export async function unlockWithDevice() {
  const d = vault.device;
  let secret;
  try {
    secret = await cx.deviceSecret(cx.fromB64(d.credentialId), cx.fromB64(d.prfSalt));
  } catch {
    throw new Problem(`${cx.deviceName()} didn't finish. Try again, or use your passphrase.`);
  }
  // Another tab may have restored a backup or turned this off since the lock screen was drawn.
  await latestVault();
  if (vault.device?.credentialId !== d.credentialId) throw new Problem('Bearings was changed in another tab. Reload the page and try again.');
  const of = vaultId();
  const kek = await cx.secretKey(secret, 'device');
  await openWith(await unwrapOr(d.wrapped, kek, `${cx.deviceName()} didn't unlock Bearings. Use your passphrase.`), of);
}

/* ---------- When another device has a newer Bearings (format.js) ---------- */

let heardOf = 1; // the highest format sync has come across
export const behind = () => Math.max(heardOf, formatOf(state.settings.format)) > FORMAT;
export function noteFormat(n) {
  const was = behind();
  heardOf = formatOf(n);
  if (behind() !== was) emit(true);
}

// For everything that changes something: that has to wait for the update.
export function needCurrent() {
  needKey();
  if (behind()) throw new Problem(BEHIND);
}

// The highest format in records from the server, looked at before any of them is taken in.
export async function formatIn(list) {
  needKey();
  const key = masterKey;
  const recs = await Promise.all(list.filter((r) => isBox(r) && r.s === 'settings').map((r) => opened(key, 'settings', r)));
  return Math.max(1, ...recs.map((r) => formatOf(r?.format)));
}

/* ---------- First-time setup ---------- */

async function newVault(key, passphrase, recovery) {
  const salt = cx.randomBytes(16);
  const now = Date.now();
  return {
    id: 'vault',
    version: 1,
    createdAt: now,
    passAt: now,
    recAt: now,
    kdf: { name: 'PBKDF2-SHA-256', salt: cx.toB64(salt), rounds: cx.PBKDF2_ROUNDS },
    byPass: await cx.wrap(key, await cx.passphraseKey(passphrase, salt)),
    byRecovery: await cx.wrap(key, await cx.secretKey(recovery, 'recovery')),
    device: null,
  };
}

// Returns the recovery key, to show once.
export async function setUp(passphrase) {
  onlyEmpty();
  const key = await cx.newMasterKey();
  const recovery = cx.randomBytes(20);
  const next = await newVault(key, passphrase, recovery);
  // Encrypt anything saved before Bearings had encryption. Anything already sealed was sealed with
  // a key that's gone (left behind by an erase that was cut off), so it goes.
  const changes = { vault: { put: [next] }, sync: { clear: true } };
  for (const s of db.STORES) {
    const plain = (await db.getAll(s)).filter((r) => !('ct' in r));
    changes[s] = { clear: true, put: await Promise.all(plain.map((r) => cx.seal(key, s, r))) };
  }
  await replaceVault(next, changes, undefined);
  await openWith(key, next.createdAt);
  return cx.formatRecovery(recovery);
}

/* ---------- Changing how it unlocks ---------- */

export const checkPassphrase = (passphrase) =>
  unwrapTyped('byPass', (v) => passKeyFor(v, passphrase), "That isn't your current passphrase.");

// Changes to the vault go one at a time, each from the latest copy on disk, so one made here, one
// arriving from another device and one from another tab can't undo each other.
let vaultWork = Promise.resolve();
const queueVault = (work) => {
  const next = vaultWork.then(work);
  vaultWork = next.catch(() => {});
  return next;
};

// change(vault) returns the new one, or null to leave it. from: the vault this change is meant for
// (vaultId): if a backup or another Bearings took its place meanwhile, its keys are for other data.
function saveVault(change, from = vaultId()) {
  return queueVault(async () => {
    if (vaultId() !== from) throw new Problem(SWAPPED);
    let now = null;
    let next = null;
    try {
      await db.change({ vault: ['vault'] }, ({ vault: [v] }) => {
        now = v;
        if (v?.createdAt !== from) throw new Problem(SWAPPED);
        next = change(v);
        return next && { vault: { put: [next] } };
      }, { safely: true });
    } catch (err) {
      if (err.plain && masterKey) await stepAside();
      throw err;
    }
    vault = next || now;
    if (next) tell({ vault: true });
  });
}

// Puts another vault, and the records that go with it, in place of what's here. from: the vault this tab
// had when it was asked to (undefined for none), so one made since in another tab is never replaced.
function replaceVault(next, changes, from) {
  return queueVault(async () => {
    try {
      await db.writeAll(changes, { only: { vault: ([v]) => v?.createdAt === from }, safely: true });
    } catch (err) {
      if (!err.changed) throw err;
      await stepAside();
      throw new Problem(SWAPPED);
    }
    vault = next;
    masterKey = null;
    ring = null;
    await hooks.changed?.(true);
    tell({ vault: true });
  });
}

// For setting up and linking, which are for a device with nothing on it.
function onlyEmpty() {
  if (vault) throw new Problem('Bearings is already set up on this device, so nothing was changed. Reload the page and unlock it.');
}

export const vaultId = () => vault?.createdAt;

// A new wrapped copy of the key, tried once before it replaces the one that works.
async function wrapTested(kek) {
  needCurrent();
  const wrapped = await cx.wrap(masterKey, kek);
  await cx.unwrap(wrapped, kek);
  return wrapped;
}

const without = (news, part) => {
  const { [part]: gone, ...rest } = news || {};
  return Object.keys(rest).length ? rest : undefined;
};

async function rewrapPassphrase(next, from = vaultId()) {
  const salt = cx.randomBytes(16);
  const byPass = await wrapTested(await cx.passphraseKey(next, salt));
  await saveVault((v) => ({
    ...v,
    kdf: { name: 'PBKDF2-SHA-256', salt: cx.toB64(salt), rounds: cx.PBKDF2_ROUNDS },
    byPass,
    passAt: keys.nextAt(v.passAt),
    news: without(v.news, 'pass'),
  }), from);
}

export async function changePassphrase(current, next) {
  needCurrent();
  const from = vaultId();
  await checkPassphrase(current);
  await rewrapPassphrase(next, from);
}

// For after unlocking with the recovery key, when the old passphrase is forgotten.
export const resetPassphrase = (next) => rewrapPassphrase(next);

// Returns the new key to show, and use(), which puts it in place of the old one. Until then the old
// one keeps working, so closing the page before the new one is written down loses nothing.
export async function newRecoveryKey(passphrase) {
  needCurrent();
  const from = vaultId();
  await checkPassphrase(passphrase);
  const recovery = cx.randomBytes(20);
  const byRecovery = await wrapTested(await cx.secretKey(recovery, 'recovery'));
  return {
    code: cx.formatRecovery(recovery),
    use: () => saveVault(({ pair, ...v }) => ({ ...v, byRecovery, recAt: keys.nextAt(v.recAt), news: without(v.news, 'recovery') }), from), // pair belongs to the old one (keys.js)
  };
}

/* ---------- The same passphrase and recovery key on every device ---------- */

// What this device has to share (keys.js), or null.
export const sharedKeys = () => keys.toShare(vault);
export const keysMark = () => keys.markOf(vault);

// When the passphrase and the recovery key were last changed on any device; missing if never.
export const keyTimes = () => ({ pass: vault?.passAt, recovery: vault?.recAt });

// The secret of the box they travel in.
export function keyBoxSecret() {
  needKey();
  return cx.keyBoxSecret(masterKey);
}

// Takes in what another device shared, locked or not. from: the vault it was fetched for.
// Returns true when this device has a change the others don't, so its keys should go out.
export async function adoptKeys(remote, from) {
  let ahead = false;
  let took = null;
  await saveVault((v) => {
    const m = keys.mergeKeys(v, remote);
    ({ ahead, took } = m);
    const news = { ...v.news };
    if (took.pass) news.pass = m.next.passAt;
    if (took.recovery) news.recovery = m.next.recAt;
    if (!took.pass && !took.recovery && keys.markOf(m.next) === keys.markOf(v)) return null;
    return { ...m.next, news: Object.keys(news).length ? news : undefined };
  }, from);
  if ((took.pass || took.recovery) && status === 'open') emit(true);
  return ahead;
}

// Changes that came from another device and haven't been seen here yet: { pass, recovery } times.
export const keyNews = () => vault?.news || null;

// part: 'pass' or 'recovery'; leave it out for both.
export async function dropNews(part) {
  if (!vault?.news || (part && !vault.news[part])) return;
  await saveVault((v) => ({ ...v, news: part ? without(v.news, part) : undefined })).catch(() => {});
}

export async function turnOnDeviceUnlock() {
  let made;
  try {
    made = await cx.createDeviceSecret();
  } catch (err) {
    if (err?.message === 'no-prf') {
      throw new Problem(`This browser can't use ${cx.deviceName()} to unlock Bearings yet. Your passphrase still works.`);
    }
    throw new Problem(`${cx.deviceName()} wasn't set up. Try again, or keep using your passphrase.`);
  }
  const from = vaultId();
  const wrapped = await wrapTested(await cx.secretKey(made.secret, 'device'));
  await saveVault((v) => ({ ...v, device: { credentialId: made.credentialId, prfSalt: made.prfSalt, wrapped } }), from);
  emit();
}

export async function turnOffDeviceUnlock() {
  needCurrent();
  await saveVault((v) => ({ ...v, device: null }));
  emit();
}

/* ---------- Saving ---------- */

// Writes go out one at a time, in order, so a quick second change can't be overwritten by the first.
let writing = Promise.resolve();
const inLine = (work) => {
  const next = writing.then(work);
  writing = next.catch(() => {});
  return next;
};
const waiting = new Map(); // "store:id": how many saves of it here are still on their way to the disk

// Every record gets to the disk through here, and three things are settled in the same transaction,
// so nothing another tab does can slip in between:
// - The Bearings on the disk is still the one these records belong to (to.vault). If not, nothing is
//   written, and this tab locks.
// - expect: Map "store:id" -> the iv the copy on the disk should have. If another tab changed one,
//   nothing is written and the error has stale: true.
// - note(rows) returns sync.js's rows as they should be after this, or null to leave them. Without it, the
//   records being saved go on the list of what to send. everyKey: note also gets the "store:id" of
//   every record that's here.
async function writeHere(changes, to, { expect = new Map(), note = null, everyKey = false } = {}) {
  const ofRecords = Object.entries(changes).filter(([s]) => db.STORES.includes(s));
  const puts = ofRecords.flatMap(([s, c]) => (c.put || []).map((box) => `${s}:${box.id}`));
  const drops = ofRecords.flatMap(([s, c]) => (c.drop || []).map((id) => `${s}:${id}`));
  let rows = null;
  try {
    await db.change({ ...byStore([...expect.keys()]), vault: ['vault'], sync: hooks.rows || [] }, (found) => {
      if (found.vault[0]?.createdAt !== to.vault) throw Object.assign(new Error('Another Bearings is here'), { gone: true });
      const { ids, ...recs } = found;
      const ivs = new Map(Object.entries(recs).flatMap(([s, list]) => list.map((r) => [`${s}:${r.id}`, r.iv])));
      if ([...expect].some(([k, iv]) => ivs.get(k) !== iv)) throw Object.assign(new Error('Changed in another tab'), { stale: true });
      const had = found.sync;
      rows = (note ? note(had, Object.entries(ids).flatMap(([s, list]) => list.map((id) => `${s}:${id}`))) : puts.length ? hooks.note?.(had, puts) : null) || null;
      return rows ? { ...changes, sync: { put: [...(changes.sync?.put || []), ...rows] } } : changes;
    }, { stores: Object.keys(changes), ids: everyKey ? db.STORES : [] });
  } catch (err) {
    if (!err.gone) throw err;
    if (ring === to) await stepAside(); // otherwise this tab itself has moved on since
    throw new Problem(SWAPPED);
  }
  if (rows) hooks.wrote?.(rows, !note);
  if (rows || puts.length || drops.length) tell({ keys: [...puts, ...drops], sync: !!rows });
}

// Changes sync.js's rows, and nothing else. edit(rows) returns the new ones, or null to leave them. With
// everyKey it also gets the "store:id" of every record on the disk.
export const saveSync = (edit, { everyKey = false } = {}) => writeHere({}, ring || { vault: vaultId() }, { note: edit, everyKey });
// Saves another row of this device's own bookkeeping (google.js). from: which Bearings it was made for
// (vaultId). When another one is here by now, such as a restored backup, the row says nothing about it.
export async function saveNotes(row, from) {
  if (vaultId() === from) await writeHere({ sync: { put: [row] } }, ring || { vault: from });
}

// Puts what another tab or sync saved on the disk in this tab's memory too. A record with a save of this
// tab's own still on its way (more than own) is left alone: that save compares the two when its turn
// comes. rec: what's in it, or null if it can't be opened. Returns whether anything changed.
function takeIn(k, iv, rec, mine, own = 0) {
  if (ring !== mine || (waiting.get(k) || 0) > own) return false;
  // A damaged copy can have the iv of the good one.
  if (mine.known.get(k) === iv && !(rec && damaged.has(k))) return false;
  mine.known.set(k, iv);
  const [s, id] = split(k);
  const list = s === 'settings' ? null : state[s];
  const i = list ? list.findIndex((x) => x.id === id) : -1;
  if (!rec) {
    if (i >= 0) return false; // this tab still has it, whole
    damaged.add(k);
    return true;
  }
  if (!list) state.settings = { ...defaultSettings(), ...rec };
  else if (i >= 0) list[i] = rec;
  else list.push(rec);
  damaged.delete(k);
  return true;
}

// Settings are one record, so two tabs that each change a setting change the same one. What's on the
// disk is always merged in first (merge.js), so neither change is lost.
async function writeSettings(rec, mine) {
  for (;;) {
    const box = await db.get('settings', 'settings');
    const theirs = box && await opened(mine.key, 'settings', box);
    if (formatOf(theirs?.format) > FORMAT) { // a tab with a newer Bearings saved here
      if (takeIn('settings:settings', box.iv, theirs, mine, Infinity)) emit(true);
      throw new Problem(BEHIND);
    }
    const both = theirs ? { ...defaultSettings(), ...mergeSettings(rec, theirs) } : rec;
    const news = !sameRecord(both, rec);
    const next = await cx.seal(mine.key, 'settings', news ? both : rec);
    try {
      await writeHere({ settings: { put: [next] } }, mine, { expect: new Map([['settings:settings', box?.iv]]) });
    } catch (err) {
      if (err.stale) continue;
      throw err;
    }
    mine.known.set('settings:settings', next.iv);
    if (news && ring === mine) {
      state.settings = state.settings === rec ? both : { ...defaultSettings(), ...mergeSettings(state.settings, theirs) };
      emit(true);
    }
    return;
  }
}

async function writeList(store, recs, mine) {
  let todo = await Promise.all(recs.map(async (rec) => ({ k: `${store}:${rec.id}`, rec, box: await cx.seal(mine.key, store, rec) })));
  const expect = new Map(todo.map((t) => [t.k, mine.known.get(t.k)]));
  while (todo.length) {
    try {
      await writeHere({ [store]: { put: todo.map((t) => t.box) } }, mine, { expect });
      for (const t of todo) mine.known.set(t.k, t.box.iv);
      return;
    } catch (err) {
      if (!err.stale) throw err;
    }
    // Another tab changed some of them since: of each, the later change stays, as between two devices.
    const now = await boxesOf(todo.map((t) => t.k));
    const late = [];
    for (const t of todo) {
      const box = now.get(t.k);
      const theirs = box && box.iv !== expect.get(t.k) ? await opened(mine.key, store, box) : null;
      if (theirs && pick(t.rec, theirs, t.box.ct, box.ct) === 'take') {
        late.push([t.k, box.iv, theirs]);
        expect.delete(t.k);
      } else expect.set(t.k, box?.iv);
    }
    todo = todo.filter((t) => expect.has(t.k));
    if (late.map(([k, iv, theirs]) => takeIn(k, iv, theirs, mine, 1)).some(Boolean)) emit(true);
  }
}

// Writes records of one store, all of them or none. failed: runs if they couldn't be written.
function writeRecords(store, recs, failed) {
  const mine = ring;
  const ks = recs.map((rec) => `${store}:${rec.id}`);
  for (const k of ks) waiting.set(k, (waiting.get(k) || 0) + 1);
  return inLine(async () => {
    try {
      await (store === 'settings' ? writeSettings(recs[0], mine) : writeList(store, recs, mine));
      // Only now: if this hadn't reached the disk, the damaged copy would still be all there is.
      if (ring === mine) for (const k of ks) damaged.delete(k);
    } catch (err) {
      failed?.();
      throw err;
    } finally {
      for (const k of ks) {
        if (waiting.get(k) > 1) waiting.set(k, waiting.get(k) - 1);
        else waiting.delete(k);
      }
    }
    for (const rec of recs) writeListeners.forEach((fn) => fn(store, rec.id));
  });
}

// Resolves once everything saved so far is on disk.
export const flushWrites = () => writing;
// The same, with changes to the wrapped keys, and with whatever was saved in the meantime.
export async function allSaved() {
  let last;
  do {
    last = [writing, vaultWork];
    await Promise.all(last);
  } while (last[0] !== writing || last[1] !== vaultWork);
}

// A change that didn't reach the disk doesn't stay on screen as if it had: a reload would lose it.
// What was there before goes back, unless that never reached the disk either.
const unsaved = new WeakMap();
const lastSaved = (rec) => {
  let r = rec;
  while (r && unsaved.has(r)) r = unsaved.get(r);
  return r || null;
};
function takeBack(store, rec, prev) {
  unsaved.set(rec, prev);
  const at = state[store].indexOf(rec);
  if (at < 0) return false; // changed again since
  const back = lastSaved(prev);
  if (back) state[store][at] = back;
  else state[store].splice(at, 1);
  return true;
}

// background: a save Bearings makes on its own (bill reminders, imports). Undo leaves it alone,
// even when it lands while one of your changes is being recorded.
export async function save(store, record, { quiet = false, background = false } = {}) {
  needCurrent();
  const now = Date.now();
  const id = record.id || uid();
  const list = state[store];
  const i = list.findIndex((x) => x.id === id);
  const prev = i >= 0 ? list[i] : null;
  // Always later than the copy it replaces, even if that came from a device whose clock runs ahead.
  const updatedAt = after(prev?.updatedAt, now);
  const rec = keepUndone({ ...record, id, createdAt: record.createdAt || updatedAt, updatedAt });
  const key = `${store}:${rec.id}`;
  if (recording && !background && !recording.has(key)) recording.set(key, { store, id: rec.id, prev });
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  if (!quiet) emit(background);
  await writeRecords(store, [rec], () => {
    if (takeBack(store, rec, prev)) emit(background);
  });
  return rec;
}

// Saves many records of one store with one redraw and one disk write.
export async function saveMany(store, records, { background = false } = {}) {
  needCurrent();
  const now = Date.now();
  const list = state[store];
  const before = [];
  const saved = records.map((record) => {
    const id = record.id || uid();
    const i = list.findIndex((x) => x.id === id);
    const updatedAt = after(list[i]?.updatedAt, now);
    const rec = keepUndone({ ...record, id, createdAt: record.createdAt || updatedAt, updatedAt });
    const k = `${store}:${rec.id}`;
    if (recording && !background && !recording.has(k)) recording.set(k, { store, id: rec.id, prev: i >= 0 ? list[i] : null });
    before.push(i >= 0 ? list[i] : null);
    if (i >= 0) list[i] = rec;
    else list.push(rec);
    return rec;
  });
  if (!saved.length) return saved;
  emit(background);
  // Bearings' own saves are left as they are: it would only try again after the redraw, over and over.
  await writeRecords(store, saved, () => {
    if (!background && saved.map((rec, n) => takeBack(store, rec, before[n])).some(Boolean)) emit();
  });
  return saved;
}

// An id made from what a record is, so the same bank transaction gets the same id on every
// device and every import. It's a keyed hash: the sync server can't work back to the details.
export async function stableId(prefix, text) {
  needKey();
  if (!idKey) throw new Problem("Part of Bearings' keys on this device is damaged, so this can't be added here. Everything else still works. Restoring a backup mends it.");
  return `${prefix}-${await cx.recordId(idKey, text)}`;
}

export async function saveSettings(patch) {
  needCurrent();
  const now = Date.now();
  const prev = state.settings;
  // When each setting changed, so devices merge them one by one. 38 and 39 may have counted one without a time
  // of its own from the record's, so the change has to be later than that too.
  const at = settingTimes(prev);
  for (const k of Object.keys(patch)) at[k] = after(prev.at?.[k] ?? prev.updatedAt, now);
  const next = { ...prev, ...patch, updatedAt: after(prev.updatedAt, now), at };
  state.settings = next;
  emit();
  await writeRecords('settings', [next], () => {
    unsaved.set(next, prev);
    if (state.settings !== next) return;
    state.settings = lastSaved(prev);
    emit();
  });
}

// Goes on without the records that couldn't be opened: their damaged copies are deleted here.
export async function dropDamaged() {
  needCurrent();
  await inLine(async () => {
    const mine = ring;
    if (!mine) needKey();
    for (;;) {
      const now = await boxesOf([...damaged].filter((k) => k !== 'settings:settings'));
      const good = []; // another tab has saved or fetched these since: they're only taken in
      const gone = [];
      for (const [k, box] of now) {
        const rec = await opened(mine.key, split(k)[0], box);
        if (rec) good.push([k, box.iv, rec]);
        else gone.push([k, box.iv]);
      }
      const drop = byStore(gone.map(([k]) => k));
      try {
        await writeHere(Object.fromEntries(Object.entries(drop).map(([s, ids]) => [s, { drop: ids }])), mine, { expect: new Map(gone) });
      } catch (err) {
        if (err.stale) continue;
        throw err;
      }
      if (ring !== mine) return;
      for (const [k, iv, rec] of good) takeIn(k, iv, rec, mine);
      for (const k of [...damaged]) if (k !== 'settings:settings') damaged.delete(k);
      return;
    }
  });
  if (damaged.has('settings:settings')) await writeRecords('settings', [state.settings]);
  emit();
}

export async function remove(store, id) {
  const rec = state[store].find((x) => x.id === id);
  if (rec) await save(store, { ...rec, deleted: true });
}

/* ---------- Undo ---------- */

// While a change runs inside recordChanges(), save() keeps the version of each record it replaces.
let recording = null;
export const recordingNow = () => recording !== null;

export async function recordChanges(work) {
  const before = new Map();
  recording = before;
  let result;
  try {
    result = await work();
  } finally {
    recording = null;
  }
  const changes = [...before.values()].map((c) => ({ ...c, after: findIn(c)?.updatedAt }));
  return { result, changes };
}

const findIn = (c) => state[c.store].find((x) => x.id === c.id);

// A record that Undo took away again is marked "undone": it was never really there, so it isn't
// one you deleted on purpose (a suggested category, an import, a transfer's other side). The mark
// goes as soon as the record is saved as a live one again.
export const wasUndone = (r) => !!(r?.deleted && r.undone);
function keepUndone(rec) {
  if (rec.deleted || !('undone' in rec)) return rec;
  const { undone, ...rest } = rec;
  return rest;
}

// Puts back what a recorded change replaced. Refuses if any of those records changed since.
export async function revert(changes) {
  if (changes.some((c) => findIn(c)?.updatedAt !== c.after)) {
    throw new Problem("That has changed since, so it can't be undone.");
  }
  const byStore = {};
  for (const c of changes) {
    const now = findIn(c);
    const back = c.prev || (now ? { ...now, deleted: true, undone: true } : null);
    if (back) (byStore[c.store] ||= []).push(back);
  }
  for (const [store, recs] of Object.entries(byStore)) await saveMany(store, recs);
  emit();
}

export const live = (store) =>
  state[store].filter((r) => !r.deleted).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

export const category = (id) => (id ? state.categories.find((c) => c.id === id && !c.deleted) || null : null);
export const findTask = (id) => state.tasks.find((t) => t.id === id) || null;
export const findEvent = (id) => state.events.find((e) => e.id === id) || null;

// What a form saves (or deletes): was is the record it opened with, next that one with its changes. What was
// saved since, here or on another device, stays unless it was changed in the form too. One deleted since comes
// back. was can be only an id, for something that wasn't there yet.
export function onTopOf(store, was, next, parts) {
  const cur = was?.id ? state[store].find((x) => x.id === was.id) : null;
  if (!cur || cur === was || (cur.deleted && !was.updatedAt)) return next;
  const { deleted, ...now } = cur;
  return changedHere(was, next, now, parts);
}

/* ---------- Backups ---------- */

// A backup holds the same encrypted records and wrapped keys that are on this device,
// so it's as safe as the device's own copy. It opens with the passphrase or recovery key
// that was current when it was made.
export async function makeBackup() {
  await writing;
  // The keys and the records as they are on the disk at one moment, not the keys this tab last knew.
  const all = await db.readAll([...db.STORES, 'vault']);
  const v = all.vault[0];
  if (v?.createdAt !== vaultId()) {
    if (masterKey) await stepAside();
    throw new Problem('Bearings was set up again or restored in another tab, so no backup was made. Unlock it again, then make one.');
  }
  const data = {};
  // Without any damaged record: a backup with one in it couldn't be restored.
  for (const s of db.STORES) data[s] = all[s].filter((box) => !damaged.has(`${s}:${box.id}`));
  // Nor the secret of the record ids when it's damaged, for the same reason.
  const sound = idKey || !masterKey ? v : { ...v, ids: undefined };
  return { app: 'bearings', kind: 'backup', version: 1, exportedAt: new Date().toISOString(), vault: keys.portable(sound), data };
}

export const isBox = (b) => !!b && typeof b.id === 'string' && b.id.length <= 200 && typeof b.iv === 'string' && typeof b.ct === 'string';

// Whether text is the kind of code sealed things are kept in.
const isCode = (s) => {
  try {
    return !!atob(s);
  } catch {
    return false;
  }
};

export function readBackup(text) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    throw new Problem("That file isn't a Bearings backup.");
  }
  if (b?.app === 'bearings' && b.kind === 'backup') {
    // Whatever the name of a kind this version doesn't know: it's never left out without a word.
    const kinds = b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? Object.keys(b.data) : [];
    if (b.version > 1 || keys.isNewer(b.vault) || kinds.some((s) => !db.STORES.includes(s) && !(s in {}))) throw new Problem(madeByNewer('This backup'));
  }
  const ok =
    b?.app === 'bearings' && b.kind === 'backup' && b.version === 1 && keys.isVault(b.vault) &&
    [b.vault.kdf.salt, ...[b.vault.byPass, b.vault.byRecovery].flatMap((w) => [w.iv, w.key])].every(isCode) &&
    !!b.data && Object.keys(b.data).every((s) => db.STORES.includes(s)) &&
    db.STORES.every((s) => (db.OPTIONAL.includes(s) && b.data?.[s] === undefined) || (Array.isArray(b.data?.[s]) && b.data[s].every(isBox)));
  if (!ok) throw new Problem("That file isn't a Bearings backup, or it's damaged.");
  for (const s of db.OPTIONAL) b.data[s] ||= [];
  return b;
}

// Replaces everything on this device with the backup. secret: { passphrase } or { recovery }.
// Sync turns off on this device, since its copy no longer follows the others.
export async function restoreBackup(b, secret) {
  const from = vaultId();
  if (masterKey) needCurrent();
  const key = secret.recovery
    ? await unwrapOr(b.vault.byRecovery, cx.secretKey(recoveryBytes(secret.recovery), 'recovery'), "That recovery key doesn't open this backup.")
    : await unwrapOr(b.vault.byPass, passKeyFor(b.vault, secret.passphrase), "That passphrase doesn't open this backup. Use the one you had when you made it.");
  const settings = b.data.settings[0] && await opened(key, 'settings', b.data.settings[0]);
  if (formatOf(settings?.format) > FORMAT) throw new Problem(madeByNewer('This backup'));
  // Check every record opens before touching what's on the device.
  const bad = [];
  for (const s of db.STORES) {
    await Promise.all(b.data[s].map((box) => cx.open(key, s, box).catch(() => bad.push(`${s}:${box.id}`))));
  }
  if (bad.length) throw new Problem(`This backup is damaged: ${damagedWords(bad)} in it can't be opened. Nothing was changed. Try another backup.`);
  await idSecretOf(b.vault, key).catch(() => { throw new Problem("This backup is damaged: part of its keys can't be opened. Nothing was changed. Try another backup."); });
  const next = { id: 'vault', version: 1, createdAt: Date.now(), ...keys.fromBackup(b.vault), device: null };
  const changes = { vault: { clear: true, put: [next] }, sync: { clear: true } };
  for (const s of db.STORES) changes[s] = { clear: true, put: b.data[s] };
  await writing;
  await replaceVault(next, changes, from);
  await openWith(key, next.createdAt);
}

/* ---------- Sync ---------- */

export function syncToken() {
  needKey();
  return cx.syncToken(masterKey);
}

// The wrapped keys, for a link code. They still need the passphrase or recovery key.
export async function vaultForLink() {
  await latestVault();
  return keys.portable(vault);
}

// Every record on this device, as "store:id".
export function allKeys() {
  const keys = [];
  for (const s of LISTS) for (const r of state[s]) keys.push(`${s}:${r.id}`);
  keys.push('settings:settings');
  return keys;
}

// The record as it's sealed on disk, ready to send. Never a damaged one: that would replace the
// good copy on the server.
export const localBox = async (store, id) => (damaged.has(`${store}:${id}`) ? null : db.get(store, id));

// Takes in records from the server ({ s, id, iv, ct }). For each, the later change wins (merge.js), against
// the copy on the disk, which every tab here shares. Returns, as "store:id" keys: taken, now here as the
// server has them; same, already here; keep, the ones to send again, because this device has a newer copy,
// or a good one where the server's is damaged. And how many couldn't be opened (bad: damaged, or not
// sealed with this Bearings' key), or are of a kind this version doesn't know yet (unknown).
// note(rows, result) returns sync.js's rows for after this, saved in the same step as the records: how far
// this device has read always fits what it has. Locking partway throws, with nothing saved.
export async function applyRemote(list, note = () => null) {
  needKey();
  const mine = ring;
  const come = [];
  let unknown = 0;
  for (const r of list) {
    if (isBox(r) && !db.STORES.includes(r.s)) unknown++;
    else if (isBox(r) && (r.s !== 'settings' || r.id === 'settings')) come.push({ s: r.s, k: `${r.s}:${r.id}`, box: { id: r.id, iv: r.iv, ct: r.ct } });
  }
  await Promise.all(come.map(async (o) => { o.rec = await opened(mine.key, o.s, o.box); }));
  const bad = list.length - unknown - come.filter((o) => o.rec).length;
  return inLine(async () => {
    for (;;) {
      const had = await boxesOf(come.map((o) => o.k));
      // A tab on 38 or 39 may have put its older copy over a change from here while the server was answering.
      // That change goes back first, or the older copy would now seem to be the one everyone has.
      const strange = [...had].filter(([k, box]) => mine.known.get(k) !== box.iv).map(([k]) => k);
      if (strange.length) await takeFromDisk(strange);
      if (ring !== mine) needKey();
      const here = new Map(await Promise.all([...had].map(async ([k, box]) => [k, { box, rec: await opened(mine.key, split(k)[0], box) }])));
      const result = { taken: [], same: [], keep: [], bad, unknown };
      const puts = new Map();
      for (const o of come) {
        const now = here.get(o.k);
        const choice = choose(o.s, now, o);
        if (choice === 'take' || choice === 'damaged') puts.set(o.k, o);
        if (choice === 'merge') {
          const rec = { ...defaultSettings(), ...mergeSettings(now.rec, o.rec) };
          puts.set(o.k, { box: await cx.seal(mine.key, 'settings', rec), rec });
        }
        if (puts.has(o.k)) here.set(o.k, puts.get(o.k));
        (choice === 'take' ? result.taken : choice === 'same' ? result.same : choice === 'keep' || choice === 'merge' ? result.keep : []).push(o.k);
      }
      if (ring !== mine) needKey();
      const changes = {};
      for (const [k, { box }] of puts) (changes[split(k)[0]] ||= { put: [] }).put.push(box);
      try {
        await writeHere(changes, mine, { expect: new Map(come.map((o) => [o.k, had.get(o.k)?.iv])), note: (rows) => note(rows, result) });
      } catch (err) {
        if (err.stale) continue; // another tab saved one of these meanwhile: look again
        throw err;
      }
      // It's on the disk now, so this tab can show it.
      if ([...here].map(([k, { box, rec }]) => takeIn(k, box.iv, rec, mine)).some(Boolean)) emit(true);
      return result;
    }
  });
}

// What to do with a record from the server, against the copy here (each { box, rec }, rec null when it
// can't be opened): 'take' it, 'keep' the one here, 'same', or 'merge' for settings when each side has one
// the other should get. 'damaged': it can't be opened and nothing is here. It's kept as damaged, so
// Bearings says so and the jobs that work on their own wait, instead of taking what's missing for deleted.
function choose(s, here, o) {
  if (!o.rec) return here?.rec ? 'keep' : here || s === 'settings' ? null : 'damaged';
  if (!here?.rec) return 'take';
  if (here.box.ct === o.box.ct) return 'same';
  // The same record, sealed another time: the server's copy will do.
  if (sameRecord(here.rec, o.rec)) return 'take';
  if (s !== 'settings') return pick(here.rec, o.rec, here.box.ct, o.box.ct);
  const m = mergeSettings(here.rec, o.rec);
  if (sameRecord(m, o.rec)) return 'take';
  return sameRecord(m, here.rec) ? 'keep' : 'merge';
}

/* ---------- Other tabs ---------- */

// Tabs and windows of Bearings on this device share the disk, but each has a memory of its own. They tell
// each other what changed there: the names of records ("store:id"), never what's in them.
const tabs = 'BroadcastChannel' in globalThis ? new BroadcastChannel('bearings-tabs') : null;
const tell = (what) => tabs?.postMessage(what);
let heard = null; // the names heard since the last look
tabs?.addEventListener('message', ({ data }) => {
  if (data?.vault || data?.keys?.length) {
    if (!heard) {
      inLine(() => {
        const ks = [...heard];
        heard = null;
        return takeFromDisk(ks);
      }).catch(console.error);
    }
    heard = new Set([...(heard || []), ...(data.keys || [])]);
  }
  if (data?.vault || data?.sync) inLine(() => hooks.changed?.()).catch(console.error);
  if (data?.all) catchUp().catch(console.error);
});

// For a tab that may have missed something: takes in everything that's different on the disk. others: the
// other tabs may have missed it too.
export const catchUp = (others = false) => {
  if (others) tell({ all: true });
  return inLine(() => takeFromDisk());
};

async function takeFromDisk(ks = null) {
  try {
    await latestVault();
  } catch (err) {
    if (err.plain) return; // this tab has just locked
    throw err;
  }
  const mine = ring;
  if (!mine) return;
  let boxes;
  if (ks) boxes = await boxesOf(ks);
  else {
    const all = await db.readAll(db.STORES);
    boxes = new Map(db.STORES.flatMap((s) => all[s].map((box) => [`${s}:${box.id}`, box])));
  }
  const news = [...boxes].filter(([k, box]) => mine.known.get(k) !== box.iv || damaged.has(k));
  const recs = await Promise.all(news.map(([k, box]) => opened(mine.key, split(k)[0], box)));
  if (ring !== mine) return;
  // A tab on 38 or 39 can put an older copy over a change it hasn't heard of: one from the server, or all the
  // settings as it remembers them. This tab still has that change, so it's saved again.
  const back = new Map();
  news.forEach(([k], i) => {
    const [s, id] = split(k);
    if (!recs[i] || waiting.has(k)) return;
    const rec = s === 'settings' ? settingsOver(recs[i]) : state[s].find((x) => x.id === id);
    if (rec && (s === 'settings' || pick(rec, recs[i]) === 'keep')) back.set(k, rec);
  });
  if (!behind()) {
    for (const s of new Set([...back.keys()].map((k) => split(k)[0]))) {
      const again = [...back].filter(([k]) => split(k)[0] === s).map(([, rec]) => rec);
      if (s !== 'settings') await writeList(s, again, mine);
      else {
        [state.settings] = again;
        await writeSettings(state.settings, mine);
      }
    }
  }
  if (ring !== mine) return;
  // Damaged copies that another tab let go of.
  const gone = [...damaged].filter((k) => !boxes.has(k) && (!ks || ks.includes(k)));
  for (const k of gone) damaged.delete(k);
  const changed = news.map(([k, box], i) => !back.has(k) && takeIn(k, box.iv, recs[i], mine)).some(Boolean) || gone.length > 0 || back.has('settings:settings');
  if (changed && status === 'open') emit(true); // while it's still being opened, that draws the screen
}

// The settings on the disk with the ones changed later in this tab put back, or null when there are none.
function settingsOver(theirs) {
  if (formatOf(theirs.format) > FORMAT) return null;
  const now = { ...defaultSettings(), ...theirs };
  const both = { ...defaultSettings(), ...mergeSettings(state.settings, theirs) };
  const what = ({ at, updatedAt, ...rest }) => rest;
  return sameRecord(what(both), what(now)) ? null : both;
}

// Seals these records anew, as they are, and leaves sync.js's list alone.
export const sealAgain = (ks) => inLine(async () => {
  const mine = ring;
  if (!mine) needKey();
  for (let i = 0; i < ks.length;) {
    const had = [...await boxesOf(ks.slice(i, i + 200))];
    const next = [];
    for (const [k, box] of had) {
      const [s] = split(k);
      const rec = await opened(mine.key, s, box);
      if (rec) next.push([k, s, await cx.seal(mine.key, s, rec)]);
    }
    const changes = {};
    for (const [, s, box] of next) (changes[s] ||= { put: [] }).put.push(box);
    try {
      await writeHere(changes, mine, { expect: new Map(had.map(([k, box]) => [k, box.iv])), note: () => null });
    } catch (err) {
      if (err.stale) continue; // another tab saved one of these meanwhile
      throw err;
    }
    for (const [k,, box] of next) if (mine.known.get(k) === had.find(([h]) => h === k)[1].iv) mine.known.set(k, box.iv);
    i += 200;
  }
});

const NOT_WHOLE = "That code didn't bring what Bearings needs. Make a new code on your other device and try again.";

// Sets up this device from another one, through a link code. remote: the wrapped keys the code
// brought. fetchAll(token) gets every record from the server and returns { records, sync },
// sync being the rows of this device's sync bookkeeping to save with them.
export async function linkFrom(remote, secret, fetchAll) {
  onlyEmpty();
  if (keys.isNewer(remote)) throw new Problem(madeByNewer('That code'));
  if (!keys.isVault(remote)) throw new Problem(NOT_WHOLE);
  const key = secret.recovery
    ? await unwrapOr(remote.byRecovery, cx.secretKey(recoveryBytes(secret.recovery), 'recovery'), "That recovery key didn't work. Use the one from your other device. If it changed after you made the code, make a new code.")
    : await unwrapOr(remote.byPass, passKeyFor(remote, secret.passphrase), "That passphrase didn't work. Use the one from your other device. If it changed after you made the code, make a new code.");
  await idSecretOf(remote, key).catch(() => { throw new Problem(NOT_WHOLE); });
  const next = { id: 'vault', version: 1, createdAt: Date.now(), ...keys.portable(remote), device: null };
  // With the secret of the box that new passphrases come in, it hears of one even if it locks before it syncs.
  const { records, sync } = await fetchAll(await cx.syncToken(key), { boxFor: next.createdAt, box: await cx.keyBoxSecret(key) });
  const settings = await Promise.all(records.filter((r) => isBox(r) && r.s === 'settings').map((r) => opened(key, 'settings', r)));
  if (settings.some((r) => formatOf(r?.format) > FORMAT)) throw new Problem(madeByNewer("What's on your other device"));
  const boxes = Object.fromEntries(db.STORES.map((s) => [s, new Map()]));
  for (const r of records) {
    if (!isBox(r) || !boxes[r.s] || (r.s === 'settings' && r.id !== 'settings')) continue;
    const box = { id: r.id, iv: r.iv, ct: r.ct };
    // One damaged on the way doesn't stop the rest. It's kept as damaged, so Bearings says so.
    const opens = await cx.open(key, r.s, box).then(() => true, () => false);
    if (opens || !boxes[r.s].has(r.id)) boxes[r.s].set(r.id, box);
  }
  const changes = { vault: { clear: true, put: [next] }, sync: { clear: true, put: sync } };
  for (const s of db.STORES) changes[s] = { clear: true, put: [...boxes[s].values()] };
  await replaceVault(next, changes, undefined);
  await openWith(key, next.createdAt);
}

// Deletes everything Bearings saved here. Anything still being saved finishes first, and nothing new
// starts, so no late save can bring part of it back. onHeld: another tab is holding storage open.
export async function wipeDevice(onHeld) {
  const [key, mine] = [masterKey, ring];
  masterKey = null;
  ring = null;
  await writing;
  await vaultWork;
  try {
    await db.wipe(onHeld);
  } catch (err) {
    masterKey = key;
    ring = mine;
    throw err;
  }
}
