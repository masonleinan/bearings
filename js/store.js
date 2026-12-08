// In-memory state backed by encrypted IndexedDB. Nothing can be read until Bearings is unlocked.
// Every change goes through save(), which updates memory, tells the screen to redraw,
// then encrypts the record and writes it to disk.

import * as db from './db.js';
import * as cx from './crypto.js';

const defaultSettings = () => ({ id: 'settings', checkIn: 6 * 60, lockAfter: 15, lastBackupAt: null });

export const state = { categories: [], tasks: [], events: [], settings: defaultSettings() };

let vault = null; // the wrapped keys; readable, but useless without a passphrase, recovery key or device
let masterKey = null; // present only while unlocked
let status = 'loading'; // 'loading', 'setup', 'locked' or 'open'

export const getStatus = () => status;
export const deviceUnlockOn = () => !!vault?.device;

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());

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
  for (const [i, s] of db.STORES.entries()) out[s] = await Promise.all(lists[i].map((box) => cx.open(key, s, box)));
  masterKey = key;
  state.categories = out.categories;
  state.tasks = out.tasks;
  state.events = out.events;
  if (out.settings[0]) {
    state.settings = { ...defaultSettings(), ...out.settings[0] };
  } else {
    state.settings = defaultSettings();
    await writeRecord('settings', state.settings);
    if (!state.categories.length) {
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
  state.categories = [];
  state.tasks = [];
  state.events = [];
  state.settings = defaultSettings();
  status = 'locked';
  emit();
}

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

export async function unlockWithPassphrase(passphrase) {
  await openWith(await unwrapOr(vault.byPass, await passKeyFor(vault, passphrase), "That passphrase didn't work."));
}

export async function unlockWithRecovery(code) {
  const kek = await cx.secretKey(recoveryBytes(code), 'recovery');
  await openWith(await unwrapOr(vault.byRecovery, kek, "That recovery key didn't work."));
}

export async function unlockWithDevice() {
  const d = vault.device;
  let secret;
  try {
    secret = await cx.deviceSecret(cx.fromB64(d.credentialId), cx.fromB64(d.prfSalt));
  } catch {
    throw new Problem(`${cx.deviceName()} didn't finish. Try again, or use your passphrase.`);
  }
  const kek = await cx.secretKey(secret, 'device');
  await openWith(await unwrapOr(d.wrapped, kek, `${cx.deviceName()} didn't unlock Bearings. Use your passphrase.`));
}

/* ---------- First-time setup ---------- */

async function newVault(key, passphrase, recovery) {
  const salt = cx.randomBytes(16);
  return {
    id: 'vault',
    version: 1,
    createdAt: Date.now(),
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
  // Encrypt anything saved before Bearings had encryption.
  const changes = { vault: { put: [next] } };
  for (const s of db.STORES) {
    const plain = (await db.getAll(s)).filter((r) => !('ct' in r));
    if (plain.length) changes[s] = { put: await Promise.all(plain.map((r) => cx.seal(key, s, r))) };
  }
  await db.writeAll(changes);
  vault = next;
  await openWith(key);
  return cx.formatRecovery(recovery);
}

/* ---------- Changing how it unlocks ---------- */

async function checkPassphrase(passphrase) {
  await unwrapOr(vault.byPass, await passKeyFor(vault, passphrase), "That isn't your current passphrase.");
}

async function saveVault(next) {
  await db.put('vault', next);
  vault = next;
}

async function rewrapPassphrase(next) {
  const salt = cx.randomBytes(16);
  await saveVault({
    ...vault,
    kdf: { name: 'PBKDF2-SHA-256', salt: cx.toB64(salt), rounds: cx.PBKDF2_ROUNDS },
    byPass: await cx.wrap(masterKey, await cx.passphraseKey(next, salt)),
  });
}

export async function changePassphrase(current, next) {
  await checkPassphrase(current);
  await rewrapPassphrase(next);
}

// For after unlocking with the recovery key, when the old passphrase is forgotten.
export const resetPassphrase = (next) => rewrapPassphrase(next);

export async function newRecoveryKey(passphrase) {
  await checkPassphrase(passphrase);
  const recovery = cx.randomBytes(20);
  await saveVault({ ...vault, byRecovery: await cx.wrap(masterKey, await cx.secretKey(recovery, 'recovery')) });
  return cx.formatRecovery(recovery);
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
  const wrapped = await cx.wrap(masterKey, await cx.secretKey(made.secret, 'device'));
  await saveVault({ ...vault, device: { credentialId: made.credentialId, prfSalt: made.prfSalt, wrapped } });
  emit();
}

export async function turnOffDeviceUnlock() {
  await saveVault({ ...vault, device: null });
  emit();
}

/* ---------- Saving ---------- */

// Writes go out one at a time, in order, so a quick second change can't be overwritten by the first.
let writing = Promise.resolve();
function writeRecord(store, rec) {
  const key = masterKey;
  const next = writing.then(async () => db.put(store, await cx.seal(key, store, rec)));
  writing = next.catch(() => {});
  return next;
}

export async function save(store, record, { quiet = false } = {}) {
  if (!masterKey) throw new Problem('Bearings is locked.');
  const now = Date.now();
  const rec = { ...record, id: record.id || uid(), createdAt: record.createdAt || now, updatedAt: now };
  const list = state[store];
  const i = list.findIndex((x) => x.id === rec.id);
  const key = `${store}:${rec.id}`;
  if (recording && !recording.has(key)) recording.set(key, { store, id: rec.id, prev: i >= 0 ? list[i] : null });
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  if (!quiet) emit();
  await writeRecord(store, rec);
  return rec;
}

export async function saveSettings(patch) {
  if (!masterKey) throw new Problem('Bearings is locked.');
  state.settings = { ...state.settings, ...patch, updatedAt: Date.now() };
  emit();
  await writeRecord('settings', state.settings);
}

export async function remove(store, id) {
  const rec = state[store].find((x) => x.id === id);
  if (rec) await save(store, { ...rec, deleted: true });
}

/* ---------- Undo ---------- */

// While a change runs inside recordChanges(), save() keeps the version of each record it replaces.
let recording = null;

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

// Puts back what a recorded change replaced. Refuses if any of those records changed since.
export async function revert(changes) {
  if (changes.some((c) => findIn(c)?.updatedAt !== c.after)) {
    throw new Problem("That has changed since, so it can't be undone.");
  }
  for (const c of changes) {
    const now = findIn(c);
    if (c.prev) await save(c.store, c.prev, { quiet: true });
    else if (now) await save(c.store, { ...now, deleted: true }, { quiet: true });
  }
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
  for (const s of db.STORES) data[s] = await db.getAll(s);
  const { kdf, byPass, byRecovery } = vault;
  return { app: 'bearings', kind: 'backup', version: 1, exportedAt: new Date().toISOString(), vault: { kdf, byPass, byRecovery }, data };
}

const isWrapped = (w) => w && typeof w.iv === 'string' && typeof w.key === 'string';
const isBox = (b) => b && typeof b.id === 'string' && b.id.length <= 200 && typeof b.iv === 'string' && typeof b.ct === 'string';

export function readBackup(text) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    throw new Problem("That file isn't a Bearings backup.");
  }
  const v = b?.vault;
  const ok =
    b?.app === 'bearings' && b.kind === 'backup' && b.version === 1 &&
    v && typeof v.kdf?.salt === 'string' && Number.isInteger(v.kdf.rounds) && v.kdf.rounds >= 100000 && v.kdf.rounds <= 10000000 &&
    isWrapped(v.byPass) && isWrapped(v.byRecovery) &&
    db.STORES.every((s) => Array.isArray(b.data?.[s]) && b.data[s].every(isBox));
  if (!ok) throw new Problem("That file isn't a Bearings backup, or it's damaged.");
  return b;
}

// Replaces everything on this device with the backup. secret: { passphrase } or { recovery }.
export async function restoreBackup(b, secret) {
  const key = secret.recovery
    ? await unwrapOr(b.vault.byRecovery, await cx.secretKey(recoveryBytes(secret.recovery), 'recovery'), "That recovery key doesn't open this backup.")
    : await unwrapOr(b.vault.byPass, await passKeyFor(b.vault, secret.passphrase), "That passphrase doesn't open this backup. Use the one you had when you made it.");
  // Check every record opens before touching what's on the device.
  for (const s of db.STORES) {
    try {
      await Promise.all(b.data[s].map((box) => cx.open(key, s, box)));
    } catch {
      throw new Problem('Part of this backup is damaged, so nothing was changed.');
    }
  }
  const { kdf, byPass, byRecovery } = b.vault;
  const next = { id: 'vault', version: 1, createdAt: Date.now(), kdf, byPass, byRecovery, device: null };
  const changes = { vault: { clear: true, put: [next] } };
  for (const s of db.STORES) changes[s] = { clear: true, put: b.data[s] };
  await writing;
  await db.writeAll(changes);
  vault = next;
  masterKey = null;
  await openWith(key);
}

export async function wipeDevice() {
  masterKey = null;
  await db.wipe();
}
