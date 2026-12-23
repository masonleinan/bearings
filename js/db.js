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
        // Another tab is upgrading or erasing Bearings: step aside, then start fresh.
        db.onversionchange = () => {
          db.close();
          location.reload();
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

export async function put(store, value) {
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}

// Writes several stores in one transaction: all of it lands, or none of it.
// changes: { storeName: { clear?: true, drop?: [ids], put?: [records] } }
export async function writeAll(changes) {
  const db = await open();
  const names = Object.keys(changes);
  const tx = db.transaction(names, 'readwrite');
  for (const name of names) {
    const os = tx.objectStore(name);
    if (changes[name].clear) os.clear();
    for (const id of changes[name].drop || []) os.delete(id);
    for (const rec of changes[name].put || []) os.put(rec);
  }
  return done(tx);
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
