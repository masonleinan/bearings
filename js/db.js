// Local storage in the browser's IndexedDB. One object store per record type.
// Data records are stored encrypted ({ id, iv, ct }); the vault store holds the wrapped keys.
// Records are never hard-deleted (deleted: true), so encrypted sync can merge them.
// The sync store holds this device's own sync bookkeeping (not synced). It has nothing
// you wrote and nothing that opens your records, but it does have the secret of the key box (sync.js).

const DB_NAME = 'bearings';
const VERSION = 7;
export const STORES = ['categories', 'tasks', 'events', 'settings', 'accounts', 'transactions', 'moneyCats', 'moneyRules', 'moneyPlans', 'life'];
// Backups made before a store existed don't have it.
export const OPTIONAL = ['accounts', 'transactions', 'moneyCats', 'moneyRules', 'moneyPlans', 'life'];
const ALL = [...STORES, 'vault', 'sync'];

let opening = null;
let makeWay = null;
export const onTaken = (fn) => { makeWay = fn; }; // fn(go): go() lets the other tab have the storage
let erased = false; // nothing may open storage again after an erase: that would bring it back, half empty

function open() {
  if (erased) return Promise.reject(new Error('Bearings was erased on this device'));
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ALL) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab is upgrading or erasing Bearings: step aside, then start fresh. An upgrade waits
        // until this page lets go, so app.js can finish what's being typed first (onTaken).
        db.onversionchange = (e) => {
          const go = () => {
            db.close();
            location.reload();
          };
          if (e.newVersion !== null && makeWay) makeWay(go);
          else go();
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      // An older copy of Bearings in another tab is holding storage open. The request keeps
      // waiting and goes through once that tab closes; app.js tells the person meanwhile.
    });
  }
  return opening;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // The transaction's own error is set only once it has been cancelled; the request has it now.
    tx.onerror = (e) => reject(e.target?.error || tx.error || new Error('Storage write failed'));
    tx.onabort = () => reject(tx.error || new Error('Storage write was cancelled'));
  });
}

export async function getAll(store) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function get(store, id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Some records of several stores, as they are at one moment. read: { storeName: [ids] }. Returns the
// ones that are there, as { storeName: [records] }.
export async function getSome(read) {
  const names = Object.keys(read);
  const out = Object.fromEntries(names.map((name) => [name, []]));
  if (!names.length) return out;
  const db = await open();
  const tx = db.transaction(names);
  for (const name of names) {
    for (const id of read[name]) {
      const req = tx.objectStore(name).get(id);
      req.onsuccess = () => { if (req.result) out[name].push(req.result); };
    }
  }
  await done(tx);
  return out;
}

export async function put(store, value) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}

// Several stores as they are at one moment: { storeName: [records] }.
export async function readAll(names) {
  const db = await open();
  const tx = db.transaction(names);
  const out = {};
  for (const name of names) {
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => { out[name] = req.result; };
  }
  await done(tx);
  return out;
}

// Writes several stores in one transaction: all of it lands, or none of it.
// changes: { storeName: { clear?: true, drop?: [ids], put?: [records] } }
// only: { storeName: (records) => bool }, looked at in the same transaction, so nothing another tab
// does can slip in between. If one says no, nothing is written and the error has changed: true.
// safely: waits until the disk has it, not just the browser.
export async function writeAll(changes, { only = {}, safely = false } = {}) {
  const db = await open();
  const checks = Object.entries(only);
  const tx = db.transaction([...new Set([...Object.keys(changes), ...Object.keys(only)])], 'readwrite', safely ? { durability: 'strict' } : {});
  const write = () => {
    for (const [name, { clear, drop, put: recs }] of Object.entries(changes)) {
      const os = tx.objectStore(name);
      if (clear) os.clear();
      for (const id of drop || []) os.delete(id);
      for (const rec of recs || []) os.put(rec);
    }
  };
  let refused = false;
  const next = () => {
    const [name, ok] = checks.shift() || [];
    if (!name) return write();
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => {
      if (ok(req.result)) return next();
      refused = true;
      tx.abort();
    };
  };
  next();
  try {
    await done(tx);
  } catch (err) {
    throw refused ? Object.assign(new Error('Changed in another tab'), { changed: true }) : err;
  }
}

// Reads and then writes in one transaction, for changes that depend on what's on the disk at that
// moment: two tabs that change the same thing can't undo each other's change.
// read: { storeName: [ids] }. make(found) gets those records as { storeName: [records] }, without the
// ones that aren't there, and returns the changes (see writeAll) or null. If it throws, nothing is
// written. stores: the other stores it may change. ids: stores to list the ids of; found.ids has them,
// as { storeName: [ids] }.
export async function change(read, make, { stores = [], ids = [], safely = false } = {}) {
  const db = await open();
  const tx = db.transaction([...new Set([...Object.keys(read), ...stores, ...ids])], 'readwrite', safely ? { durability: 'strict' } : {});
  const found = Object.fromEntries(Object.keys(read).map((name) => [name, []]));
  found.ids = {};
  const asked = Object.entries(read).flatMap(([name, wanted]) => wanted.map((id) => [name, id]));
  let left = asked.length + ids.length;
  let wrong = null;
  const write = () => {
    try {
      for (const [name, { drop, put: recs }] of Object.entries(make(found) || {})) {
        const os = tx.objectStore(name);
        for (const id of drop || []) os.delete(id);
        for (const rec of recs || []) os.put(rec);
      }
    } catch (err) {
      wrong = err;
      tx.abort();
    }
  };
  if (!left) write();
  for (const name of ids) {
    const req = tx.objectStore(name).getAllKeys();
    req.onsuccess = () => {
      found.ids[name] = req.result;
      if (!--left) write();
    };
  }
  for (const [name, id] of asked) {
    const req = tx.objectStore(name).get(id);
    req.onsuccess = () => {
      if (req.result) found[name].push(req.result);
      if (!--left) write();
    };
  }
  try {
    await done(tx);
  } catch (err) {
    throw wrong || err;
  }
}

// Removes everything Bearings keeps on this device. It's done only once the browser says so: if
// another tab is holding storage open, onHeld is called and this keeps waiting for it to close.
export async function wipe(onHeld) {
  const db = await open().catch(() => null);
  erased = true;
  db?.close();
  opening = null;
  let held = null;
  try {
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      // Usually just the last save finishing, so it gets a moment before anyone is told.
      req.onblocked = () => { held = setTimeout(() => onHeld?.(), 1500); };
    });
  } catch (err) {
    erased = false;
    throw err;
  } finally {
    clearTimeout(held);
  }
}
