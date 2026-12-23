// In-memory state backed by encrypted IndexedDB. Nothing can be read until Bearings is unlocked.
// Every change goes through save(), which updates memory, tells the screen to redraw,
// then encrypts the record and writes it to disk.

import * as db from './db.js';
import * as cx from './crypto.js';
import { pick, after, mergeSettings, sameRecord } from './merge.js';
import { damagedWords } from './damage.js';
import * as keys from './keys.js';

const defaultSettings = () => ({ id: 'settings', checkIn: 6 * 60, lockAfter: 15, lastBackupAt: null });

// Every store but settings is a list of records.
const LISTS = db.STORES.filter((s) => s !== 'settings');
export const state = { ...Object.fromEntries(LISTS.map((s) => [s, []])), settings: defaultSettings() };

let vault = null; // the wrapped keys; readable, but useless without a passphrase, recovery key or device
let masterKey = null; // present only while unlocked
let idKey = null; // for record ids made from their content (stableId); present only while unlocked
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
const emit = () => listeners.forEach((fn) => {
  try {
    fn();
  } catch (err) {
    console.error(err);
  }
});

// sync.js hears about each record saved on this device (write), and about a restored
// backup replacing everything (reset).
let hooks = {};
export const setSyncHooks = (h) => { hooks = h; };
// google.js hears about each record saved too, to send calendar changes to Google.
const writeListeners = new Set();
export const onWrite = (fn) => writeListeners.add(fn);
// Redraws after quiet saves (Google Calendar changes brought in).
export const emitChange = () => emit();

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

/* ---------- Opening and locking ---------- */

export async function init() {
  vault = (await db.get('vault', 'vault')) || null;
  status = vault ? 'locked' : 'setup';
}

async function openWith(key) {
  const lists = await Promise.all(db.STORES.map((s) => db.getAll(s)));
  const out = {};
  const bad = [];
  for (const [i, s] of db.STORES.entries()) {
    const opened = await Promise.all(lists[i].map((box) => cx.open(key, s, box).catch(() => {
      bad.push(`${s}:${box.id}`);
      return null;
    })));
    out[s] = opened.filter(Boolean);
  }
  damaged.clear();
  for (const k of bad) damaged.add(k);
  masterKey = key;
  idKey = await cx.recordIdKey(key);
  for (const s of LISTS) state[s] = out[s];
  if (out.settings[0]) {
    state.settings = { ...defaultSettings(), ...out.settings[0] };
  } else if (damaged.has('settings:settings')) {
    // Marked as older than anything, so a good copy from sync wins over these.
    const start = defaultSettings();
    state.settings = { ...start, at: Object.fromEntries(Object.keys(start).filter((k) => k !== 'id').map((k) => [k, 0])) };
  } else {
    state.settings = defaultSettings();
    await writeRecord('settings', state.settings);
    if (!lists[db.STORES.indexOf('categories')].length) {
      // Distinct times keep the starters in this order (they sort by when they were made).
      const now = Date.now();
      for (const [i, [name, color]] of STARTERS.entries()) {
        await save('categories', { name, color, createdAt: now + i }, { quiet: true });
      }
    }
  }
  status = 'open';
  emit();
}

export function lock() {
  if (status !== 'open') return;
  masterKey = null;
  idKey = null;
  damaged.clear();
  for (const s of LISTS) state[s] = [];
  state.settings = defaultSettings();
  status = 'locked';
  emit();
}

// "Lock now" locks the other tabs and windows too.
const others = 'BroadcastChannel' in globalThis ? new BroadcastChannel('bearings-lock') : null;
export function lockEverywhere() {
  others?.postMessage('lock');
  lock();
}
export const onLockElsewhere = (fn) => others?.addEventListener('message', fn);

async function unwrapOr(wrapped, wrappingKey, message) {
  try {
    return await cx.unwrap(wrapped, wrappingKey);
  } catch {
    throw new Problem(message);
  }
}

const passKeyFor = (v, passphrase) => cx.passphraseKey(passphrase, cx.fromB64(v.kdf.salt), v.kdf.rounds);

function recoveryBytes(code) {
  const bytes = cx.parseRecovery(code);
  if (!bytes) throw new Problem("That isn't a recovery key. It's 32 letters and numbers in groups of four.");
  return bytes;
}

// Another tab may have changed the passphrase or recovery key since this one read them.
// While this one is open, a different vault (a backup restored there) is for other data than it holds.
const SWAPPED = 'Bearings was set up again in another tab, so nothing was changed. Reload the page and try again.';
async function latestVault() {
  const now = await db.get('vault', 'vault');
  if (!now) return;
  if (masterKey && now.createdAt !== vault.createdAt) throw new Problem(SWAPPED);
  vault = now;
}

// Unwraps the key with what was typed. New wrapped keys can arrive from another device while that's
// being worked out (it takes a moment); those are the ones that count, so then it's tried on them.
// part: 'byPass' or 'byRecovery'.
async function unwrapTyped(part, kekFor, message) {
  await latestVault();
  for (;;) {
    const used = vault;
    const key = await cx.unwrap(used[part], await kekFor(used)).catch(() => null);
    if (vault[part].key !== used[part].key) continue;
    if (!key) throw new Problem(message);
    return key;
  }
}

export async function unlockWithPassphrase(passphrase) {
  const key = await unwrapTyped('byPass', (v) => passKeyFor(v, passphrase), "That passphrase didn't work.");
  await dropNews('pass'); // they know the new one
  await openWith(key);
}

export async function unlockWithRecovery(code) {
  const kek = await cx.secretKey(recoveryBytes(code), 'recovery');
  const key = await unwrapTyped('byRecovery', () => kek, "That recovery key didn't work.");
  await dropNews('recovery');
  await openWith(key);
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
  const kek = await cx.secretKey(secret, 'device');
  await openWith(await unwrapOr(d.wrapped, kek, `${cx.deviceName()} didn't unlock Bearings. Use your passphrase.`));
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
  await replaceVault(next, changes, () => hooks.reset?.());
  await openWith(key);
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
    const now = await db.get('vault', 'vault');
    if (vaultId() !== from || now?.createdAt !== vault.createdAt) throw new Problem(SWAPPED);
    const next = change(now);
    if (next) await db.put('vault', next);
    vault = next || now;
  });
}

// Puts another vault, and the records that go with it, in place of what's here.
function replaceVault(next, changes, then) {
  return queueVault(async () => {
    await db.writeAll(changes);
    vault = next;
    then?.();
  });
}

export const vaultId = () => vault?.createdAt;

// A new wrapped copy of the key, tried once before it replaces the one that works.
async function wrapTested(kek) {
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
  const from = vaultId();
  await checkPassphrase(current);
  await rewrapPassphrase(next, from);
}

// For after unlocking with the recovery key, when the old passphrase is forgotten.
export const resetPassphrase = (next) => rewrapPassphrase(next);

// Returns the new key to show, and use(), which puts it in place of the old one. Until then the old
// one keeps working, so closing the page before the new one is written down loses nothing.
export async function newRecoveryKey(passphrase) {
  const from = vaultId();
  await checkPassphrase(passphrase);
  const recovery = cx.randomBytes(20);
  const byRecovery = await wrapTested(await cx.secretKey(recovery, 'recovery'));
  return {
    code: cx.formatRecovery(recovery),
    use: () => saveVault((v) => ({ ...v, byRecovery, recAt: keys.nextAt(v.recAt), news: without(v.news, 'recovery') }), from),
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
  if (!masterKey) throw new Problem('Bearings is locked.');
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
  if ((took.pass || took.recovery) && status === 'open') emit();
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
  await saveVault((v) => ({ ...v, device: null }));
  emit();
}

/* ---------- Saving ---------- */

// Writes go out one at a time, in order, so a quick second change can't be overwritten by the first.
let writing = Promise.resolve();
// failed: runs if it couldn't be written.
function writeRecord(store, rec, failed) {
  const key = masterKey;
  damaged.delete(`${store}:${rec.id}`);
  const next = writing.then(async () => {
    try {
      await db.put(store, await cx.seal(key, store, rec));
    } catch (err) {
      failed?.();
      throw err;
    }
    hooks.write?.(store, rec.id);
    writeListeners.forEach((fn) => fn(store, rec.id));
  });
  writing = next.catch(() => {});
  return next;
}

// Resolves once everything saved so far is on disk.
export const flushWrites = () => writing;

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
  if (!masterKey) throw new Problem('Bearings is locked.');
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
  if (!quiet) emit();
  await writeRecord(store, rec, () => {
    if (takeBack(store, rec, prev)) emit();
  });
  return rec;
}

// Saves many records of one store with one redraw and one disk write.
export async function saveMany(store, records, { background = false } = {}) {
  if (!masterKey) throw new Problem('Bearings is locked.');
  const key = masterKey;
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
    damaged.delete(k);
    before.push(i >= 0 ? list[i] : null);
    if (i >= 0) list[i] = rec;
    else list.push(rec);
    return rec;
  });
  if (!saved.length) return saved;
  emit();
  const next = writing.then(async () => {
    const boxes = await Promise.all(saved.map((rec) => cx.seal(key, store, rec)));
    try {
      await db.writeAll({ [store]: { put: boxes } });
    } catch (err) {
      // Bearings' own saves are left as they are: it would only try again after the redraw, over and over.
      if (!background && saved.map((rec, n) => takeBack(store, rec, before[n])).some(Boolean)) emit();
      throw err;
    }
    for (const rec of saved) {
      hooks.write?.(store, rec.id);
      writeListeners.forEach((fn) => fn(store, rec.id));
    }
  });
  writing = next.catch(() => {});
  await next;
  return saved;
}

// An id made from what a record is, so the same bank transaction gets the same id on every
// device and every import. It's a keyed hash: the sync server can't work back to the details.
export async function stableId(prefix, text) {
  if (!idKey) throw new Problem('Bearings is locked.');
  return `${prefix}-${await cx.recordId(idKey, text)}`;
}

export async function saveSettings(patch) {
  if (!masterKey) throw new Problem('Bearings is locked.');
  const now = Date.now();
  const prev = state.settings;
  const at = { ...prev.at };
  // When each setting changed, so devices merge them one by one. One without a time of its own has
  // counted from the record's until now.
  for (const k of Object.keys(patch)) at[k] = after(at[k] ?? (k in prev ? prev.updatedAt : 0), now);
  const next = { ...prev, ...patch, updatedAt: after(prev.updatedAt, now), at };
  state.settings = next;
  emit();
  await writeRecord('settings', next, () => {
    unsaved.set(next, prev);
    if (state.settings !== next) return;
    state.settings = lastSaved(prev);
    emit();
  });
}

// Goes on without the records that couldn't be opened: their damaged copies are deleted here.
export async function dropDamaged() {
  if (!masterKey) throw new Problem('Bearings is locked.');
  const changes = {};
  for (const k of damaged) {
    const at = k.indexOf(':');
    if (k !== 'settings:settings') (changes[k.slice(0, at)] ||= { drop: [] }).drop.push(k.slice(at + 1));
  }
  await writing;
  if (Object.keys(changes).length) await db.writeAll(changes);
  if (damaged.has('settings:settings')) await writeRecord('settings', state.settings);
  damaged.clear();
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

/* ---------- Backups ---------- */

// A backup holds the same encrypted records and wrapped keys that are on this device,
// so it's as safe as the device's own copy. It opens with the passphrase or recovery key
// that was current when it was made.
export async function makeBackup() {
  await writing;
  const data = {};
  // Without any damaged record: a backup with one in it couldn't be restored.
  for (const s of db.STORES) data[s] = (await db.getAll(s)).filter((box) => !damaged.has(`${s}:${box.id}`));
  return { app: 'bearings', kind: 'backup', version: 1, exportedAt: new Date().toISOString(), vault: keys.portable(vault), data };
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
  const ok =
    b?.app === 'bearings' && b.kind === 'backup' && b.version === 1 && keys.isVault(b.vault) &&
    [b.vault.kdf.salt, ...[b.vault.byPass, b.vault.byRecovery].flatMap((w) => [w.iv, w.key])].every(isCode) &&
    db.STORES.every((s) => (db.OPTIONAL.includes(s) && b.data?.[s] === undefined) || (Array.isArray(b.data?.[s]) && b.data[s].every(isBox)));
  if (!ok) throw new Problem("That file isn't a Bearings backup, or it's damaged.");
  for (const s of db.OPTIONAL) b.data[s] ||= [];
  return b;
}

// Replaces everything on this device with the backup. secret: { passphrase } or { recovery }.
// Sync turns off on this device, since its copy no longer follows the others.
export async function restoreBackup(b, secret) {
  const key = secret.recovery
    ? await unwrapOr(b.vault.byRecovery, await cx.secretKey(recoveryBytes(secret.recovery), 'recovery'), "That recovery key doesn't open this backup.")
    : await unwrapOr(b.vault.byPass, await passKeyFor(b.vault, secret.passphrase), "That passphrase doesn't open this backup. Use the one you had when you made it.");
  // Check every record opens before touching what's on the device.
  const bad = [];
  for (const s of db.STORES) {
    await Promise.all(b.data[s].map((box) => cx.open(key, s, box).catch(() => bad.push(`${s}:${box.id}`))));
  }
  if (bad.length) throw new Problem(`This backup is damaged: ${damagedWords(bad)} in it can't be opened. Nothing was changed. Try another backup.`);
  const next = { id: 'vault', version: 1, createdAt: Date.now(), ...keys.fromBackup(b.vault), device: null };
  const changes = { vault: { clear: true, put: [next] }, sync: { clear: true } };
  for (const s of db.STORES) changes[s] = { clear: true, put: b.data[s] };
  await writing;
  await replaceVault(next, changes, () => {
    hooks.reset?.();
    masterKey = null;
  });
  await openWith(key);
}

/* ---------- Sync ---------- */

export function syncToken() {
  if (!masterKey) throw new Problem('Bearings is locked.');
  return cx.syncToken(masterKey);
}

// The wrapped keys, for a link code. They still need the passphrase or recovery key.
export const vaultForLink = () => keys.portable(vault);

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

// Takes in records from the server ({ s, id, iv, ct }). For each, the later change wins (merge.js).
// Returns, as "store:id" keys, the records taken from the server and the ones this device has a
// newer copy of (to send again), how many couldn't be opened (damaged, or not sealed with
// this Bearings' key), and how many are of a kind this version doesn't know yet. Locking partway
// throws, so the records aren't counted as fetched.
export async function applyRemote(list) {
  const key = masterKey;
  if (!key) throw new Problem('Bearings is locked.');
  const opened = [];
  const spoiled = []; // came, but can't be opened
  let bad = 0;
  let unknown = 0;
  for (const r of list) {
    if (!isBox(r)) {
      bad++;
      continue;
    }
    const box = { id: r.id, iv: r.iv, ct: r.ct };
    if (!db.STORES.includes(r.s)) {
      unknown++;
      continue;
    }
    if (r.s === 'settings' && r.id !== 'settings') {
      bad++;
      continue;
    }
    try {
      opened.push({ s: r.s, box, rec: await cx.open(key, r.s, box) });
    } catch {
      bad++;
      if (r.s !== 'settings') spoiled.push({ s: r.s, box });
    }
  }
  await writing;
  const had = await Promise.all(spoiled.map((o) => db.get(o.s, o.box.id)));
  const sealed = await Promise.all(opened.map((o) => db.get(o.s, o.box.id).then((b) => b?.ct || '')));
  if (key !== masterKey) throw new Problem('Bearings is locked.');

  // From here to the write, nothing else can change what's in memory.
  const puts = {};
  const keep = [];
  const taken = [];
  let merged = null;
  opened.forEach((o, i) => {
    const list = o.s === 'settings' ? null : state[o.s];
    const current = list ? list.find((x) => x.id === o.box.id) : state.settings;
    const choice = list ? pick(current, o.rec, sealed[i], o.box.ct) : settingsChoice(current, o.rec, sealed[i], o.box.ct);
    if (choice === 'merge') {
      // Both devices changed different settings: keep both, save that here and send it.
      merged = { ...defaultSettings(), ...mergeSettings(current, o.rec) };
      keep.push('settings:settings');
      return;
    }
    if (choice === 'keep') keep.push(`${o.s}:${o.box.id}`);
    if (choice !== 'take') return;
    taken.push(`${o.s}:${o.box.id}`);
    damaged.delete(`${o.s}:${o.box.id}`); // a good copy
    if (!list) state.settings = { ...defaultSettings(), ...o.rec };
    else {
      const j = list.findIndex((x) => x.id === o.box.id);
      if (j >= 0) list[j] = o.rec;
      else list.push(o.rec);
    }
    (puts[o.s] ||= { put: [] }).put.push(o.box);
  });
  // A spoiled one this device has no copy of is kept as damaged, so Bearings says so and the jobs that
  // work on their own wait, instead of taking what's missing for deleted.
  let marked = false;
  spoiled.forEach((o, i) => {
    if (had[i] || state[o.s].some((x) => x.id === o.box.id)) return;
    damaged.add(`${o.s}:${o.box.id}`);
    (puts[o.s] ||= { put: [] }).put.push(o.box);
    marked = true;
  });
  if (merged) state.settings = merged;
  if (taken.length || merged || marked) emit();
  if (taken.length || marked) {
    const next = writing.then(() => db.writeAll(puts));
    writing = next.catch(() => {});
    await next;
  }
  if (merged) await writeRecord('settings', merged);
  return { keep, taken, bad, unknown };
}

// Settings from the server against this device's: 'same', 'take', 'keep', or 'merge' when each
// side has a setting the other should get.
function settingsChoice(local, remote, localCt, remoteCt) {
  if (localCt && localCt === remoteCt) return 'same';
  if (!local || sameRecord(local, remote)) return local ? 'same' : 'take';
  const m = mergeSettings(local, remote);
  if (sameRecord(m, remote)) return 'take';
  if (sameRecord(m, local)) return 'keep';
  return 'merge';
}

// Sets up this device from another one, through a link code. remote: the wrapped keys the code
// brought. fetchAll(token) gets every record from the server and returns { records, sync },
// sync being this device's sync bookkeeping to save with them.
export async function linkFrom(remote, secret, fetchAll) {
  if (!keys.isVault(remote)) throw new Problem("That code didn't bring what Bearings needs. Make a new code on your other device and try again.");
  const key = secret.recovery
    ? await unwrapOr(remote.byRecovery, await cx.secretKey(recoveryBytes(secret.recovery), 'recovery'), "That recovery key didn't work. Use the one from your other device. If it changed after you made the code, make a new code.")
    : await unwrapOr(remote.byPass, await passKeyFor(remote, secret.passphrase), "That passphrase didn't work. Use the one from your other device. If it changed after you made the code, make a new code.");
  const { records, sync } = await fetchAll(await cx.syncToken(key));
  const boxes = Object.fromEntries(db.STORES.map((s) => [s, new Map()]));
  for (const r of records) {
    if (!isBox(r) || !boxes[r.s] || (r.s === 'settings' && r.id !== 'settings')) continue;
    const box = { id: r.id, iv: r.iv, ct: r.ct };
    // One damaged on the way doesn't stop the rest. It's kept as damaged, so Bearings says so.
    const opens = await cx.open(key, r.s, box).then(() => true, () => false);
    if (opens || !boxes[r.s].has(r.id)) boxes[r.s].set(r.id, box);
  }
  const next = { id: 'vault', version: 1, createdAt: Date.now(), ...keys.portable(remote), device: null };
  const changes = { vault: { clear: true, put: [next] }, sync: { clear: true, put: [sync] } };
  for (const s of db.STORES) changes[s] = { clear: true, put: [...boxes[s].values()] };
  await writing;
  await replaceVault(next, changes, () => { masterKey = null; });
  await openWith(key);
}

// Deletes everything Bearings saved here. Anything still being saved finishes first, and nothing new
// starts, so no late save can bring part of it back. onHeld: another tab is holding storage open.
export async function wipeDevice(onHeld) {
  const key = masterKey;
  masterKey = null;
  await writing;
  await vaultWork;
  try {
    await db.wipe(onHeld);
  } catch (err) {
    masterKey = key;
    throw err;
  }
}
