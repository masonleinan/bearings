// Getting in: first set-up, the passphrase, the recovery key, changing them, a second tab, damage,
// saves that fail, and erasing.

import { check, gap, wait, plain, PASS } from './kit.js';

const NEXT = 'another invented test phrase';
const OTHER = 'a third made up test phrase';

const win = (d) => d.frame.contentWindow;
const task = (id, title, more = {}) => ({ id, title, minutes: 10, ...more });
const copyOf = (v) => JSON.parse(JSON.stringify(v));

// One thing of several kinds, with words that are easy to look for.
const WORDS = ['Water the marigolds', 'Lantern festival', 'Turnip fund', 'Purple umbrella shop'];
async function fill(d) {
  await d.store.save('tasks', task('t1', WORDS[0]));
  await d.store.save('tasks', task('t2', 'Fold the laundry'));
  await d.store.save('events', { id: 'e1', title: WORDS[1], date: '2026-03-04', start: 600, end: 660 });
  await d.store.save('accounts', { id: 'a1', name: WORDS[2], balance: 1234 });
  await d.store.save('transactions', { id: 'x1', payee: WORDS[3], amount: -550, date: '2026-03-05' });
  await d.store.saveSettings({ lockAfter: 7 });
  return d.all();
}

// Whether each of these opens it: { pass } or { code }. Anything but a plain refusal is an error.
async function opens(d, ...keys) {
  const out = [];
  for (const k of keys) {
    d.store.lock();
    try {
      await (k.code ? d.store.unlockWithRecovery(k.code) : d.unlock(k.pass));
      out.push(true);
    } catch (err) {
      if (!err.plain) throw err;
      out.push(false);
    }
  }
  return out;
}

// Only that it didn't go through, whatever it said.
const fails = (work) => work.then(() => false, () => true);

// One letter of a sealed text changed, as when a disk goes bad.
const spoil = (s) => `${s.slice(0, 20)}${s[20] === 'A' ? 'B' : 'A'}${s.slice(21)}`;

const readAll = (db) => new Promise((resolve, reject) => {
  const names = [...db.objectStoreNames];
  const tx = db.transaction(names);
  const rows = {};
  for (const s of names) tx.objectStore(s).getAll().onsuccess = (e) => { rows[s] = e.target.result; };
  tx.oncomplete = () => resolve({ version: db.version, rows });
  tx.onerror = () => reject(tx.error);
});

// Every different state the disk went through while work ran: what would be there if the app were
// closed at that moment. Each look waits in line right behind the write it follows, before the next.
async function moments(d, work) {
  const from = await d.disk();
  const P = win(d).IDBObjectStore.prototype;
  const real = { put: P.put, clear: P.clear, delete: P.delete };
  const looked = new Set();
  const looks = [];
  for (const m of Object.keys(real)) {
    P[m] = function write(...a) {
      const req = real[m].apply(this, a);
      if (!looked.has(this.transaction)) {
        looked.add(this.transaction);
        looks.push(readAll(this.transaction.db));
      }
      return req;
    };
  }
  try {
    await work();
  } finally {
    Object.assign(P, real);
  }
  const all = [from, ...copyOf(await Promise.all(looks))];
  return all.filter((x, i) => all.findIndex((y) => plain(y) === plain(x)) === i);
}

// A disk with no room left: writes go in, but are cancelled before they're kept. Returns a way to make room.
function fillUp(d, times = Infinity) {
  const P = win(d).IDBObjectStore.prototype;
  const put = P.put;
  const doomed = new Map();
  P.put = function full(...a) {
    const tx = this.transaction;
    const req = put.apply(this, a);
    if (!doomed.has(tx)) {
      if (doomed.size >= times) return req;
      doomed.set(tx, 0);
      Object.defineProperty(tx, 'error', { value: new DOMException('No room left', 'QuotaExceededError') });
    }
    doomed.set(tx, doomed.get(tx) + 1);
    req.addEventListener('success', () => {
      doomed.set(tx, doomed.get(tx) - 1);
      if (!doomed.get(tx)) tx.abort();
    });
    return req;
  };
  return () => { P.put = put; };
}

/* ---------- What's on the disk ---------- */

const latin = (bytes) => String.fromCharCode(...bytes);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

// Everything on the disk as text, also what base64 would hide. d.disk() turns raw bytes or a key
// object into {}, so this looks at what the browser really holds and names anything of that sort.
async function textOnDisk(d) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(d.dbName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const { rows } = await readAll(db).finally(() => db.close());
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') {
      out.push(v);
      try {
        const bytes = Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        out.push(latin(bytes), new TextDecoder().decode(bytes));
      } catch {
        // Not base64.
      }
    } else if (v === null || ['number', 'boolean', 'undefined'].includes(typeof v)) out.push(String(v));
    else if (Array.isArray(v)) {
      out.push(v.join(','));
      v.forEach(walk);
    } else if (Object.prototype.toString.call(v) === '[object Object]') Object.entries(v).forEach(([k, x]) => { out.push(k); walk(x); });
    else out.push(`NOT TEXT ${Object.prototype.toString.call(v)}`);
  };
  walk(rows);
  return out.join('\n');
}

// The key everything is sealed with, worked out the way unlocking does.
async function masterBytes(d, pass = PASS) {
  const v = (await d.disk()).rows.vault[0];
  const kek = await d.cx.passphraseKey(pass, d.cx.fromB64(v.kdf.salt), v.kdf.rounds);
  return new Uint8Array(await crypto.subtle.exportKey('raw', await d.cx.unwrap(v.byPass, kek)));
}

// The ways those bytes are written in the text, if any.
const formsIn = (text, d, bytes) => Object.entries({ base64: d.cx.toB64(bytes), 'base64 for links': d.cx.toB64url(bytes), hex: hex(bytes), bytes: latin(bytes), numbers: [...bytes].join(',') })
  .filter(([, form]) => text.includes(form)).map(([name]) => name);

const allSealed = (rows, stores) => stores.every((s) => rows[s].every((r) => plain(Object.keys(r).sort()) === plain(['ct', 'id', 'iv'])));

check('after set-up, nothing you wrote and nothing that opens it can be read on the disk', async (w) => {
  const d = await w.ready('d', { sync: true });
  await fill(d);
  await d.syncs();
  const text = await textOnDisk(d);
  const found = (list) => list.filter((x) => text.includes(x));
  w.eq('the names of the records are there, so this looks in the right place', found(['t1', 'e1', 'x1']), ['t1', 'e1', 'x1']);
  w.eq('no words of yours', found([...WORDS, 'Fold the laundry', 'Errands', 'lockAfter']), []);
  w.eq('not the passphrase', found([PASS]), []);
  const bare = d.recovery.replace(/-/g, '');
  w.eq('not the recovery key', [...found([d.recovery, bare, bare.toLowerCase()]), ...formsIn(text, d, d.cx.parseRecovery(d.recovery))], []);
  const master = await masterBytes(d);
  w.eq('a whole key was looked for', master.length, 32);
  w.eq('not the key it is sealed with', formsIn(text, d, master), []);
  w.eq('nothing but text and numbers', found(['NOT TEXT']), []);
  const { rows } = await d.disk();
  w.ok('every record is a sealed box and nothing else', allSealed(rows, d.db.STORES));
  w.ok('guessing the passphrase is slow', rows.vault[0].kdf.rounds >= 600000);
});

check('what was typed before there was a passphrase is sealed by set-up, at once and whole', async (w) => {
  const rows = {
    categories: [{ id: 'c1', name: 'Garden', color: 'green', createdAt: 5, updatedAt: 5 }],
    tasks: [task('t1', WORDS[0], { createdAt: 6, updatedAt: 7 }), task('t2', 'Fold the laundry', { createdAt: 8, updatedAt: 8, deleted: true })],
    events: [{ id: 'e1', title: WORDS[1], date: '2026-03-04', createdAt: 9, updatedAt: 9 }],
    settings: [{ id: 'settings', checkIn: 420, lockAfter: 30, lastBackupAt: null, updatedAt: 3 }],
  };
  const d = await w.device('d', { disk: { version: 1, rows } });
  w.eq('it asks to be set up', d.status, 'setup');
  w.ok('it could be read before', (await textOnDisk(d)).includes(WORDS[0]));
  const steps = await moments(d, async () => { d.recovery = await d.setUp(); });
  const want = d.all();
  w.eq('all of it is there, and no starters on top', [want.categories, want.tasks, want.events, want.settings],
    [{ c1: rows.categories[0] }, { t1: rows.tasks[0], t2: rows.tasks[1] }, { e1: rows.events[0] }, { settings: rows.settings[0] }]);
  const text = await textOnDisk(d);
  w.eq('none of it can be read now', [...WORDS, 'Garden', 'Fold the laundry'].filter((x) => text.includes(x)), []);
  w.eq('the disk went from one to the other in one step', steps.length, 2);
  w.eq('the recovery key opens it after a restart', await opens(await d.reopen(), { code: d.recovery }), [true]);
  w.eq('the same as before', d.all(), want);
});

/* ---------- Unlocking ---------- */

check('the passphrase opens it after a restart, and a wrong one does not', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  await d.reopen();
  const disk = await d.disk();
  w.eq('it starts locked', [d.status, d.state.tasks.length], ['locked', 0]);
  for (const wrong of ['not the right words', '', PASS.toUpperCase(), ` ${PASS}`, PASS.slice(0, -1)]) {
    await w.refuses(`refused: "${wrong}"`, d.unlock(wrong), "didn't work");
  }
  w.eq('still locked, with nothing shown', [d.status, d.state.tasks, d.state.settings.lockAfter], ['locked', [], 15]);
  w.eq('the disk is as it was', await d.disk(), disk);
  await d.unlock();
  w.eq('open with everything', [d.status, d.all()], ['open', had]);
  w.eq('opening it changed nothing either', await d.disk(), disk);
});

check('the starting categories stay in the order they were made', async (w) => {
  const d = await w.ready();
  const names = d.state.categories.map((c) => c.name);
  w.eq('each was made a moment after the one before', d.state.categories.map((c) => c.createdAt - d.state.categories[0].createdAt), [0, 1, 2, 3, 4, 5]);
  await d.reopen();
  await d.unlock();
  w.eq('the same after a restart', d.store.live('categories').map((c) => c.name), names);
});

check('the recovery key opens it when the passphrase is forgotten, however it is typed', async (w) => {
  const d = await w.device('d');
  // A key with every letter and number there is, so each of the ones people mix up is in it.
  const c = win(d).crypto;
  const real = c.getRandomValues;
  const bytes = [0x00, 0x44, 0x32, 0x14, 0xc7, 0x42, 0x54, 0xb6, 0x35, 0xcf, 0x84, 0x65, 0x3a, 0x56, 0xd7, 0xc6, 0x75, 0xbe, 0x77, 0xdf];
  c.getRandomValues = (a) => {
    real.call(c, a);
    if (a.length === 20) a.set(bytes);
    return a;
  };
  const key = await d.setUp();
  c.getRandomValues = real;
  w.eq('the key as it was shown', key, '0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV-WXYZ');
  const had = await fill(d);
  await d.reopen();
  const typed = {
    'as shown': key,
    'in small letters': key.toLowerCase(),
    'with spaces': ` ${key.replace(/-/g, ' ')} `,
    'without the lines': key.replace(/-/g, ''),
    'O for 0 and I for 1': key.replace('0', 'O').replace('1', 'I'),
    'o for 0 and l for 1': key.toLowerCase().replace('0', 'o').replace('1', 'l'),
    'with a new line': key.replace('-GHJK', '\nGHJK'),
  };
  for (const [how, code] of Object.entries(typed)) {
    w.eq(how, [await opens(d, { code }), d.all()], [[true], had]);
  }
  d.store.lock();
  const disk = await d.disk();
  await w.refuses('one letter wrong', d.store.unlockWithRecovery(key.replace('Z', 'Y')), "didn't work");
  await w.refuses('a letter missing', d.store.unlockWithRecovery(key.slice(0, -1)), "isn't a recovery key");
  await w.refuses('nothing', d.store.unlockWithRecovery(''), "isn't a recovery key");
  await w.refuses('the passphrase', d.store.unlockWithRecovery(PASS), "isn't a recovery key");
  w.eq('still locked, and the disk is as it was', [d.status, d.state.tasks, await d.disk()], ['locked', [], disk]);
});

check('locked, it holds nothing in memory and saves nothing', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const disk = await d.disk();
  d.store.lock();
  const empty = Object.fromEntries(d.db.STORES.map((s) => [s, {}]));
  w.eq('nothing of yours is left', [d.status, d.all()], ['locked', { ...empty, settings: { settings: { id: 'settings', checkIn: 360, lockAfter: 15, lastBackupAt: null } } }]);
  const { store } = d;
  const tries = {
    'a save': () => store.save('tasks', task('t1', 'Too late')),
    'several saves': () => store.saveMany('tasks', [task('t1', 'Too late')]),
    'a setting': () => store.saveSettings({ lockAfter: 1 }),
    'deleting damaged ones': () => store.dropDamaged(),
    'records from the server': () => store.applyRemote([]),
    'an id made from a record': () => store.stableId('x', 'words'),
    'the proof for the server': () => store.syncToken(),
    'the secret of the key box': () => store.keyBoxSecret(),
  };
  for (const [what, work] of Object.entries(tries)) await w.refuses(what, work, 'Bearings is locked');
  w.ok('a new passphrase', await fails(store.resetPassphrase(NEXT)));
  await store.flushWrites();
  w.eq('memory and disk are as they were', [d.state.tasks, await d.disk()], [[], disk]);
  await d.unlock();
  w.eq('it is all there after unlocking', d.all(), had);
});

/* ---------- Changing the passphrase and the recovery key ---------- */

const recordsOf = ({ rows }) => ({ ...rows, vault: null, sync: null });

check('changing the passphrase: the old one stops, the new one and the recovery key open it', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const disk = await d.disk();
  await w.refuses('a wrong current one', d.store.changePassphrase(OTHER, NEXT), "isn't your current passphrase");
  w.eq('which changed nothing', await d.disk(), disk);
  const steps = await moments(d, () => d.store.changePassphrase(PASS, NEXT));
  w.eq('still open, with everything', [d.status, d.all()], ['open', had]);
  w.eq('the records on the disk were not touched', recordsOf(await d.disk()), recordsOf(disk));
  await d.reopen();
  w.eq('old, new, recovery key', await opens(d, { pass: PASS }, { pass: NEXT }, { code: d.recovery }), [false, true, true]);
  w.eq('the same records', d.all(), had);

  // Closed at any moment of it, there's always one that works, and the recovery key does too.
  w.eq('the disk went from the old one to the new one in one step', steps.length, 2);
  for (const [i, s] of steps.entries()) {
    const c = await w.device(`closed-${i}`, { disk: s });
    const got = await opens(c, { pass: PASS }, { pass: NEXT }, { code: d.recovery });
    w.eq(`closed at moment ${i + 1}`, [got, c.all()], [[i === 0, i > 0, true], had]);
  }
});

check('a new passphrase or recovery key that came out wrong never takes the place of one that works', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const disk = await d.disk();
  const subtle = win(d).SubtleCrypto.prototype;
  const { wrapKey } = subtle;
  subtle.wrapKey = async function wrong(...a) {
    const out = new Uint8Array(await wrapKey.apply(this, a));
    out[7] ^= 1; // one bit, as from a computer that's failing
    return out.buffer;
  };
  w.ok('the passphrase is not changed', await fails(d.store.changePassphrase(PASS, NEXT)));
  w.ok('nor the recovery key', await fails(d.store.newRecoveryKey(PASS).then((made) => made.use())));
  subtle.wrapKey = wrapKey;
  w.eq('the disk is as it was', await d.disk(), disk);
  w.eq('the ones from before still open it', await opens(d, { pass: PASS }, { pass: NEXT }, { code: d.recovery }), [true, false, true]);
  w.eq('the same records', d.all(), had);
});

check('a new recovery key: the old one works until the new one is saved, then stops', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const disk = await d.disk();
  await w.refuses('a wrong passphrase', d.store.newRecoveryKey(OTHER), "isn't your current passphrase");
  const shown = await d.store.newRecoveryKey(PASS);
  w.eq('only shown, nothing has changed', await d.disk(), disk);
  w.not('it is another key', shown.code, d.recovery);
  // Closed before saying it's written down: a copy, so this one can go on.
  const c = await w.device('closed', { disk: await d.disk() });
  w.eq('closed before saving it: old, new, passphrase', await opens(c, { code: d.recovery }, { code: shown.code }, { pass: PASS }), [true, false, true]);
  const steps = await moments(d, () => shown.use());
  w.eq('it went in one step', steps.length, 2);
  w.eq('the records were not touched', recordsOf(await d.disk()), recordsOf(disk));
  await d.reopen();
  w.eq('afterwards: old, new, passphrase', await opens(d, { code: d.recovery }, { code: shown.code }, { pass: PASS }), [false, true, true]);
  w.eq('the same records', d.all(), had);
});

check('a forgotten passphrase is replaced after getting in with the recovery key', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  await d.reopen();
  await d.store.unlockWithRecovery(d.recovery);
  await d.store.resetPassphrase(NEXT);
  await d.reopen();
  w.eq('old, new, recovery key', await opens(d, { pass: PASS }, { pass: NEXT }, { code: d.recovery }), [false, true, true]);
  w.eq('the same records', d.all(), had);
});

// The passphrase as another device would send it on: changed on a copy of this one.
async function changedElsewhere(w, d, next) {
  const c = await w.device('elsewhere', { disk: await d.disk() });
  await c.unlock();
  await c.store.changePassphrase(PASS, next);
  return copyOf(c.store.sharedKeys());
}

check('a new passphrase from another device that arrives while the old one is being tried counts', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const news = await changedElsewhere(w, d, NEXT);
  await d.reopen();
  // It comes in just as the typed one is being worked out.
  const s = win(d).crypto.subtle;
  const real = s.deriveKey;
  s.deriveKey = async (...a) => {
    s.deriveKey = real;
    await d.store.adoptKeys(news, d.store.vaultId());
    return real.apply(s, a);
  };
  await w.refuses('the old one', d.unlock(PASS), "didn't work");
  w.eq('still locked', d.status, 'locked');
  await d.unlock(NEXT);
  w.eq('the new one opens it', [d.status, d.all()], ['open', had]);
});

check('the same keys from another device, with when they were changed, bring only the time', async (w) => {
  const d = await w.ready();
  const shared = copyOf(d.store.sharedKeys());
  // Set up by a version that didn't note when. Without the time, a change made here on a slow clock would lose.
  await d.reopen();
  await d.tamper((rows) => {
    delete rows.vault[0].passAt;
    delete rows.vault[0].recAt;
  });
  await d.reopen();
  w.eq('it has no times', d.store.keyTimes(), {});
  await d.store.adoptKeys(shared, d.store.vaultId());
  w.eq('now it does', d.store.keyTimes(), { pass: shared.pass.at, recovery: shared.recovery.at });
  w.eq('and nothing is said about a change', d.store.keyNews(), null);
  w.eq('the same ones open it', await opens(d, { pass: PASS }, { code: d.recovery }), [true, true]);
});

/* ---------- More than one tab ---------- */

check('changes made in two tabs one after the other both stay', async (w) => {
  const a = await w.ready();
  const had = await fill(a);
  const b = await a.tab();
  await b.unlock();
  // A new recovery key is on the screen in one tab while the passphrase is changed in the other.
  const made = await b.store.newRecoveryKey(PASS);
  await a.store.changePassphrase(PASS, NEXT);
  await made.use();
  await w.refuses('the other tab knows the old one is out', b.store.changePassphrase(PASS, OTHER), "isn't your current passphrase");
  b.close();
  await a.reopen();
  w.eq('old and new passphrase, old and new key', await opens(a, { pass: PASS }, { pass: NEXT }, { code: a.recovery }, { code: made.code }), [false, true, false, true]);
  w.eq('the same records', a.all(), had);
});

check('a passphrase arriving in one tab does not undo a new recovery key saved in another at that moment', async (w) => {
  const a = await w.ready();
  const news = await changedElsewhere(w, a, NEXT);
  const b = await a.tab();
  await b.unlock();
  const made = await b.store.newRecoveryKey(PASS);
  await Promise.all([a.store.adoptKeys(news, a.store.vaultId()), made.use()]);
  b.close();
  await a.reopen();
  w.eq('the new passphrase and the new recovery key', await opens(a, { pass: NEXT }, { code: made.code }), [true, true]);
});

check('a tab on its lock screen while Bearings is erased in another starts again, at set-up', async (w) => {
  const a = await w.ready();
  await fill(a);
  const b = await a.tab();
  w.eq('it is locked', b.status, 'locked');
  win(b).before = true;
  await a.store.wipeDevice();
  for (let i = 0; i < 1000 && win(b).before; i++) await wait(10);
  w.ok('its page loads again by itself', !win(b).before);
  a.close();
  await b.reopen();
  w.eq('it can be set up', b.status, 'setup');
});

check('Lock now locks the other tabs too', async (w) => {
  const a = await w.ready();
  const had = await fill(a);
  const b = await a.tab();
  await b.unlock();
  // What app.js does when it hears it.
  const heard = new Promise((resolve) => {
    b.store.onLockElsewhere(() => {
      b.store.lock();
      resolve('heard');
    });
  });
  a.store.lockEverywhere();
  w.eq('this one at once', [a.status, a.state.tasks], ['locked', []]);
  w.eq('the other one hears it', await Promise.race([heard, wait(5000)]), 'heard');
  w.eq('and locks', [b.status, b.state.tasks], ['locked', []]);
  await b.unlock();
  w.eq('nothing is lost', b.all(), had);
});

// Another Bearings' backup, restored on d.
async function restoreOther(w, d) {
  const o = await w.ready('other', { pass: OTHER });
  await o.store.save('tasks', task('o1', 'Paint the fence'));
  const file = JSON.stringify(await o.store.makeBackup());
  await d.store.restoreBackup(d.store.readBackup(file), { passphrase: OTHER });
  return o.all();
}

check('a tab from before a backup was restored in another cannot change how the new one opens', async (w) => {
  const a = await w.ready();
  const b = await a.tab();
  await b.unlock();
  const made = await b.store.newRecoveryKey(PASS);
  const now = await restoreOther(w, a);
  const disk = await a.disk();
  const words = 'set up again or restored in another tab';
  await w.refuses('a new passphrase', b.store.changePassphrase(PASS, NEXT), words);
  await w.refuses('one after the recovery key', b.store.resetPassphrase(NEXT), words);
  await w.refuses('a recovery key made before', made.use(), words);
  await w.refuses('another recovery key', b.store.newRecoveryKey(OTHER), words);
  await w.refuses('turning off the fingerprint', b.store.turnOffDeviceUnlock(), words);
  w.eq('nothing changed', await a.disk(), disk);
  b.close();
  await a.reopen();
  w.eq('the restored one opens with its own passphrase', [await opens(a, { pass: PASS }, { pass: OTHER }), a.all()], [[false, true], now]);
});

check('a tab from before a backup was restored in another cannot spoil the restored records', async (w) => {
  const a = await w.ready();
  const b = await a.tab();
  await b.unlock();
  const now = await restoreOther(w, a);
  // Whether these are refused or not, what was restored has to stay whole.
  await b.store.saveSettings({ lockAfter: 5 }).catch(() => {});
  await b.store.save('tasks', task('t9', 'From the old tab')).catch(() => {});
  b.close();
  await a.reopen();
  await a.unlock(OTHER);
  w.eq('nothing is damaged', a.store.damagedKeys(), []);
  w.eq('the restored records', a.all(), now);
});

check('a tab from before a backup was restored in another locks, says why, and opens the restored one', async (w) => {
  const a = await w.ready();
  await fill(a);
  const b = await a.tab();
  await b.unlock();
  const now = await restoreOther(w, a);
  await w.refuses('saving there', b.store.save('tasks', task('t9', 'From the old tab')), 'set up again or restored in another tab');
  w.eq('it locked, with nothing left in it', [b.status, b.store.swapped(), b.state.tasks.length], ['locked', true, 0]);
  await b.unlock(OTHER);
  w.eq('it opens the restored one', [b.store.swapped(), b.all()], [false, now]);
  await b.store.save('tasks', task('t9', 'Saved after unlocking'));
  await a.reopen();
  await a.unlock(OTHER);
  w.eq('and saves there', [a.state.tasks.some((t) => t.id === 't9'), a.store.damagedKeys()], [true, []]);
});

check('a backup restored in another tab in the moment a passphrase was accepted', async (w) => {
  const a = await w.ready();
  await fill(a);
  const b = await a.tab(); // on its lock screen
  // The word that the other tab restored something is still on its way.
  const { prototype } = win(a).BroadcastChannel;
  prototype.postMessage = () => {};
  const { subtle } = win(b).crypto;
  const { unwrapKey } = subtle;
  let now = null;
  let looked = null;
  subtle.unwrapKey = async (...x) => {
    const key = await unwrapKey.apply(subtle, x);
    now ||= await restoreOther(w, a);
    looked ||= b.store.catchUp(); // and now it's here, just after the passphrase was
    return key;
  };
  let err = null;
  await b.unlock().catch((e) => { err = e; });
  await looked;
  w.ok('the old passphrase opens nothing any more, in plain words', err?.plain, String(err));
  await fails(b.store.save('tasks', task('t9', 'From the old tab')));
  subtle.unwrapKey = unwrapKey;
  w.eq('the restored one opens there', [await fails(b.unlock(OTHER)), b.all()], [false, now]);
  b.close();
  await a.reopen();
  await a.unlock(OTHER);
  w.eq('and nothing in it is spoiled', [a.store.damagedKeys(), a.all()], [[], now]);
});

check('a tab from before a backup was restored in another does not turn sync back on', async (w) => {
  const a = await w.ready('d', { sync: true });
  await a.store.save('tasks', task('t1', 'As it was'));
  await a.syncs();
  const file = JSON.stringify(await a.store.makeBackup());
  await a.store.save('tasks', task('t1', 'Changed later'));
  await a.syncs();
  const b = await a.tab(); // on its lock screen
  await a.store.restoreBackup(a.store.readBackup(file), { passphrase: PASS });
  await b.unlock();
  await b.syncs();
  b.close();
  await a.reopen();
  await a.unlock();
  await a.syncs();
  // With sync back on from where the old tab was, it says all is well while the server has another copy.
  w.eq('sync stays off, and the restored copy stays', [a.sync.status().on, a.state.tasks.map((t) => t.title)], [false, ['As it was']]);
});

check('setting up in a tab left on the set-up screen does not delete what another tab set up', async (w) => {
  const a = await w.device('d');
  const b = await a.tab();
  w.eq('both ask to be set up', [a.status, b.status], ['setup', 'setup']);
  await a.setUp();
  const had = await fill(a);
  await b.setUp(OTHER).catch(() => {});
  b.close();
  await a.reopen();
  w.eq('the first one still opens, with everything', [await opens(a, { pass: PASS }), a.all()], [[true], had]);
});

/* ---------- Damage ---------- */

check('one damaged record does not keep you out, is counted, and stays until you let it go', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  await d.reopen();
  await d.tamper((rows) => {
    const box = rows.tasks.find((r) => r.id === 't1');
    box.ct = spoil(box.ct);
  });
  const bad = (await d.disk()).rows.tasks.find((r) => r.id === 't1');
  await d.unlock();
  const rest = copyOf(had);
  delete rest.tasks.t1;
  w.eq('it opens with all the others', [d.status, d.all()], ['open', rest]);
  w.eq('and says which one is missing', d.store.damagedKeys(), ['tasks:t1']);
  w.eq('it is never sent', await d.store.localBox('tasks', 't1'), null);
  w.eq('a backup leaves it out, or it could not be restored', (await d.store.makeBackup()).data.tasks.map((r) => r.id), ['t2']);
  await d.store.save('tasks', task('t3', 'Something new'));
  rest.tasks.t3 = d.all().tasks.t3;
  await d.reopen();
  w.eq('locked, it does not say so', d.store.damagedKeys(), []);
  await d.unlock();
  d.store.lock();
  w.eq('nor once it is locked again', d.store.damagedKeys(), []);
  await d.unlock();
  w.eq('it is still there and still counted', [d.store.damagedKeys(), (await d.disk()).rows.tasks.find((r) => r.id === 't1')], [['tasks:t1'], bad]);
  await d.store.dropDamaged();
  w.eq('let go, it is gone from the disk', [d.store.damagedKeys(), (await d.disk()).rows.tasks.map((r) => r.id).sort()], [[], ['t2', 't3']]);
  await d.reopen();
  await d.unlock();
  w.eq('and nothing else is', [d.store.damagedKeys(), d.all()], [[], rest]);
});

check('a damaged record stays marked while its new copy cannot be saved, so a backup still leaves it out', async (w) => {
  const d = await w.ready();
  await fill(d);
  await d.reopen();
  await d.tamper((rows) => {
    const box = rows.tasks.find((r) => r.id === 't1');
    box.ct = spoil(box.ct);
  });
  await d.open();
  await d.unlock();
  const room = fillUp(d);
  w.ok('saving it again fails', await fails(d.store.save('tasks', task('t1', 'Typed again'))));
  room();
  w.eq('it still counts as damaged', d.store.damagedKeys(), ['tasks:t1']);
  w.eq('a backup leaves it out', (await d.store.makeBackup()).data.tasks.map((r) => r.id), ['t2']);
  await d.store.save('tasks', task('t1', 'Typed again'));
  w.eq('saved, it no longer does', [d.store.damagedKeys(), (await d.store.makeBackup()).data.tasks.length], [[], 2]);
});

check('keys that are damaged beyond reading are turned away in plain words', async (w) => {
  const d = await w.ready();
  await d.reopen();
  await d.tamper((rows) => { rows.vault[0].byPass.key = '*** not base64 ***'; });
  await d.open();
  await w.refuses('the passphrase', d.unlock(), "didn't work");
  await d.tamper((rows) => { rows.vault[0].kdf.salt = '*** not base64 ***'; });
  await d.open();
  await w.refuses('what it is worked out with', d.unlock(), "didn't work");
});

check('damaged settings go back to how they started, and everything else opens', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  await d.reopen();
  await d.tamper((rows) => { rows.settings[0].ct = spoil(rows.settings[0].ct); });
  const bad = (await d.disk()).rows.settings;
  await d.unlock();
  // Times of 0, so a good copy from another device wins over these.
  const start = { id: 'settings', checkIn: 360, lockAfter: 15, lastBackupAt: null, at: { checkIn: 0, lockAfter: 0, lastBackupAt: 0 } };
  w.eq('the rest is there', d.all(), { ...had, settings: { settings: start } });
  w.eq('it says so, and keeps the damaged copy', [d.store.damagedKeys(), (await d.disk()).rows.settings], [['settings:settings'], bad]);
  await d.store.dropDamaged();
  await d.reopen();
  await d.unlock();
  w.eq('let go, they are saved as new', [d.store.damagedKeys(), d.all()], [[], { ...had, settings: { settings: start } }]);
});

check('a damaged passphrase lock still opens with the recovery key, and both damaged deletes nothing', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  await d.reopen();
  await d.tamper((rows) => { rows.vault[0].byPass.key = spoil(rows.vault[0].byPass.key); });
  w.eq('the passphrase, then the recovery key', await opens(d, { pass: PASS }, { code: d.recovery }), [false, true]);
  w.eq('everything is there', d.all(), had);
  const half = await d.disk();
  await d.store.resetPassphrase(NEXT);
  await d.reopen();
  w.eq('a new passphrase mends it', [await opens(d, { pass: NEXT }), d.all()], [[true], had]);

  half.rows.vault[0].byRecovery.key = spoil(half.rows.vault[0].byRecovery.key);
  const c = await w.device('both', { disk: half });
  w.eq('both damaged: neither opens it', await opens(c, { pass: PASS }, { code: d.recovery }), [false, false]);
  w.eq('it stays locked instead of offering to start over, and the disk is as it was', [c.status, await c.disk()], ['locked', half]);
});

/* ---------- Saving ---------- */

check('when the disk is full, what could not be saved does not stay on the screen', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const disk = await d.disk();
  let shown = null;
  d.store.subscribe(() => { shown = d.all(); });
  const why = (p) => p.then(() => 'saved', (err) => err.name);
  const QUOTA = 'QuotaExceededError';

  let room = fillUp(d);
  w.eq('a change', [await why(d.store.save('tasks', task('t1', 'Changed'))), shown], [QUOTA, had]);
  w.eq('a new one', [await why(d.store.save('tasks', task('t9', 'New'))), shown], [QUOTA, had]);
  w.eq('a setting', [await why(d.store.saveSettings({ lockAfter: 60 })), shown], [QUOTA, had]);
  w.eq('deleting one', [await why(d.store.remove('tasks', 't1')), shown], [QUOTA, had]);
  w.eq('several at once', [await why(d.store.saveMany('tasks', [task('t2', 'Changed'), task('t8', 'New')])), shown], [QUOTA, had]);
  const two = [d.store.save('tasks', task('t1', 'First')), d.store.save('tasks', task('t1', 'Second'))];
  w.eq('two quick changes go back to what is saved, not to the first', [await Promise.all(two.map(why)), shown], [[QUOTA, QUOTA], had]);
  room();
  w.eq('memory and disk are as they were', [d.all(), await d.disk()], [had, disk]);

  // Only the first of two fails: the second is newer and did land, so it stays.
  room = fillUp(d, 1);
  const pair = [d.store.save('tasks', task('t1', 'First')), d.store.save('tasks', task('t1', 'Second'))];
  w.eq('one of two', await Promise.all(pair.map(why)), [QUOTA, 'saved']);
  room();
  await d.store.save('tasks', task('t9', 'Now there is room'));
  const now = d.all();
  w.eq('the later one stays', [now.tasks.t1.title, now.tasks.t9.title], ['Second', 'Now there is room']);
  await d.reopen();
  await d.unlock();
  w.eq('the same after a restart', d.all(), now);
});

check('quick changes to one record land in the order they were made', async (w) => {
  const d = await w.ready();
  // The first is the biggest, so it takes the longest to seal and would land last if nothing kept order.
  const all = [];
  for (let i = 0; i < 12; i++) all.push(d.store.save('tasks', task('t1', `Change ${i}`, { notes: 'x'.repeat(i ? 10 : 3000000) })));
  all.push(d.store.saveMany('tasks', [task('t1', 'Change 12'), task('t2', 'Beside it')]));
  all.push(d.store.save('tasks', task('t1', 'The last change')));
  for (let i = 5; i <= 9; i++) all.push(d.store.saveSettings({ lockAfter: i }));
  await Promise.all(all);
  const had = d.all();
  w.eq('on the screen', [had.tasks.t1.title, had.tasks.t2.title, had.settings.settings.lockAfter], ['The last change', 'Beside it', 9]);
  await d.reopen();
  await d.unlock();
  w.eq('on the disk', d.all(), had);
});

check('closing or locking the app right after a save keeps it', async (w) => {
  const d = await w.ready();
  await fill(d);
  await d.store.save('tasks', task('t1', 'Saved, then closed'));
  let had = d.all();
  await d.reopen();
  await d.unlock();
  w.eq('closed once it was saved', d.all(), had);

  const saving = [d.store.save('tasks', task('t1', 'Saved, then locked')), d.store.saveMany('tasks', [task('t3', 'With it')])];
  had = d.all();
  d.store.lock();
  await Promise.all(saving);
  w.eq('locked while it was being saved: it does not come back on the screen', d.state.tasks, []);
  await d.unlock();
  w.eq('and it was saved', d.all(), had);

  // Closed in the middle of it: the old one or the new one, whole, and nothing else changed.
  const old = d.all();
  const P = win(d).IDBObjectStore.prototype;
  const put = P.put;
  const began = new Promise((resolve) => {
    P.put = function first(...a) {
      put.apply(this, a);
      resolve();
    };
  });
  d.store.save('tasks', task('t1', 'Cut off')).catch(() => {});
  const cut = d.all();
  await began;
  await d.reopen();
  await d.unlock();
  w.eq('nothing is damaged', d.store.damagedKeys(), []);
  w.ok('the old one or the new one', [plain(old), plain(cut)].includes(plain(d.all())), plain(d.all().tasks));
});

check('what Undo puts back is still there after a restart', async (w) => {
  const d = await w.ready();
  const had = await fill(d);
  const { changes } = await d.store.recordChanges(async () => {
    await d.store.save('tasks', task('t1', 'Changed by mistake'));
    await d.store.save('tasks', task('t1', 'Changed twice'));
    await d.store.remove('events', 'e1');
    await d.store.save('tasks', task('t9', 'Made by mistake'));
  });
  await d.store.revert(changes);
  await d.reopen();
  await d.unlock();
  const now = d.all();
  const made = now.tasks.t9;
  delete now.tasks.t9;
  // Undo is a change of its own, so only the times differ.
  const noTimes = (all) => JSON.parse(JSON.stringify(all, (k, v) => (k === 'updatedAt' ? undefined : v)));
  w.eq('everything as it was', noTimes(now), noTimes(had));
  w.eq('the new one is gone, and marked as undone', [made.deleted, made.undone, d.store.wasUndone(made)], [true, true, true]);

  const again = await d.store.recordChanges(() => d.store.save('tasks', task('t2', 'One change')));
  await d.store.save('tasks', task('t2', 'A later change'));
  const later = d.all();
  await w.refuses('undoing something that changed since', d.store.revert(again.changes), 'has changed since');
  w.eq('which leaves the later change', d.all(), later);
});

/* ---------- Erasing ---------- */

check('erasing leaves nothing, and nothing late brings it back', async (w) => {
  const d = await w.ready('d', { sync: true });
  const near = await w.ready('near');
  const nearHad = await fill(near);
  await fill(d);
  const b = await d.tab();
  await b.unlock();
  // A sync is waiting for its answer and a save is on its way when it's erased.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const asked = new Promise((resolve) => {
    w.server.fault = async (route, body, go) => {
      resolve();
      await held;
      return go();
    };
  });
  const syncing = d.sync.syncNow();
  await asked;
  const saving = d.store.save('tasks', task('t9', 'On its way'));
  await d.store.wipeDevice();
  await saving;
  w.eq('it is all gone', await d.exists(), false);
  await w.refuses('a save after that', d.store.save('tasks', task('t9', 'Too late')), 'Bearings is locked');
  release();
  await syncing;
  d.fire();
  await d.sync.syncNow();
  await d.store.flushWrites();
  w.eq('still gone', await d.exists(), false);
  b.close();
  await d.reopen();
  w.eq('it asks to be set up, with nothing in it', [d.status, d.state.tasks, (await d.disk()).rows.vault], ['setup', [], []]);
  w.eq('another device is untouched', [await opens(await near.reopen(), { pass: PASS }), near.all()], [[true], nearHad]);
});

check('erasing waits for a window that holds the storage open, and says so', async (w) => {
  const d = await w.ready();
  const hold = await new Promise((resolve, reject) => {
    const req = indexedDB.open(d.dbName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  let said = 0;
  let done = false;
  let erasing;
  try {
    erasing = d.store.wipeDevice(() => { said++; }).then(() => { done = true; });
    while (!done && !win(d).waitingTimers().includes(1500)) await wait(5); // the browser says it's held
    w.eq('it is not said at once', said, 0);
    d.fire(1500);
    w.eq('it says so, and is not done', [said, done], [1, false]);
  } finally {
    hold.close(); // or clearing up after this check would wait for it too
  }
  await erasing;
  w.eq('then it finishes', [said, await d.exists()], [1, false]);
});

check('set-up after an erase that was cut off starts clean', async (w) => {
  const d = await w.ready('d', { sync: true });
  await fill(d);
  await d.syncs();
  const old = await d.disk();
  await d.reopen();
  await d.tamper((rows) => { rows.vault = []; }); // the keys went, the rest didn't
  await d.reopen();
  w.eq('it asks to be set up', d.status, 'setup');
  const asked = w.server.log.length;
  const recovery = await d.setUp(NEXT);
  const had = d.all();
  w.eq('nothing old, and nothing damaged', [d.store.damagedKeys(), had.tasks, had.events, had.settings.settings.lockAfter], [[], {}, {}, 15]);
  w.eq('the starting categories', Object.values(had.categories).map((c) => c.name), ['Work', 'Errands', 'Home', 'Bills', 'Health', 'Social']);
  const boxes = ({ rows }) => d.db.STORES.flatMap((s) => rows[s].map((r) => r.ct));
  const now = await d.disk();
  w.eq('no old record is left on the disk', boxes(now).filter((ct) => boxes(old).includes(ct)), []);
  await d.syncs();
  w.eq('sync is off and the old server was left alone', [d.sync.status().on, now.rows.sync, w.server.log.length], [false, [], asked]);
  await d.reopen();
  w.eq('old passphrase, old key, new passphrase, new key', await opens(d, { pass: PASS }, { code: d.recovery }, { pass: NEXT }, { code: recovery }), [false, false, true, true]);
  w.eq('the same after a restart', d.all(), had);
});

/* ---------- Face ID, Touch ID and Windows Hello ---------- */

// A pretend fingerprint reader. As in a real one, each passkey has a secret that never leaves it,
// and what it gives out depends on that secret and on what it's given.
class Reader {
  constructor() {
    this.keys = new Map();
    this.cancel = false;
    this.able = true; // whether it can give out secrets at all
  }

  // Again after each reopen: the reader stays, the page is new.
  attach(d) {
    Object.defineProperty(win(d).navigator, 'credentials', { value: this, configurable: true });
    return d;
  }

  asked(o) {
    if (this.cancel) throw new DOMException('Cancelled', 'NotAllowedError');
    if (o.publicKey.userVerification !== 'required' && o.publicKey.authenticatorSelection?.userVerification !== 'required') throw new Error('it has to ask for the finger');
  }

  async create(o) {
    this.asked(o);
    if (o.publicKey.authenticatorSelection.authenticatorAttachment !== 'platform') throw new Error('it has to be the reader in this device, not a key or a phone that can be lost');
    const id = crypto.getRandomValues(new Uint8Array(16));
    this.keys.set(hex(id), await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
    // Most only say here that they can, and give the secret when asked the first time.
    return { rawId: id.buffer, getClientExtensionResults: () => ({ prf: { enabled: this.able } }) };
  }

  async get(o) {
    this.asked(o);
    const key = o.publicKey.allowCredentials.map((c) => this.keys.get(hex(c.id))).find(Boolean);
    if (!key) throw new DOMException('No such passkey', 'NotAllowedError');
    const first = await crypto.subtle.sign('HMAC', key, o.publicKey.extensions.prf.eval.first);
    this.gave = new Uint8Array(first);
    return { getClientExtensionResults: () => ({ prf: { results: { first } } }) };
  }
}

check('a fingerprint opens it, only with the right finger, until it is turned off', async (w) => {
  const reader = new Reader();
  const d = reader.attach(await w.ready());
  const had = await fill(d);
  const before = await d.disk();
  reader.able = false;
  await w.refuses('a browser that cannot do it', d.store.turnOnDeviceUnlock(), 'Your passphrase still works');
  reader.able = true;
  reader.cancel = true;
  await w.refuses('cancelled', d.store.turnOnDeviceUnlock(), "wasn't set up");
  reader.cancel = false;
  w.eq('neither turned it on', [d.store.deviceUnlockOn(), await d.disk()], [false, before]);

  await d.store.turnOnDeviceUnlock();
  const text = await textOnDisk(d);
  w.eq('its secret is not on the disk, nor is the key', [formsIn(text, d, reader.gave), formsIn(text, d, await masterBytes(d))], [[], []]);
  reader.attach(await d.reopen());
  w.eq('it is offered after a restart', [d.status, d.store.deviceUnlockOn()], ['locked', true]);
  await d.store.unlockWithDevice();
  w.eq('it opens', [d.status, d.all()], ['open', had]);
  await d.store.changePassphrase(PASS, NEXT);
  d.store.lock();
  await d.store.unlockWithDevice();
  w.eq('also after the passphrase was changed', [d.status, d.all()], ['open', had]);

  d.store.lock();
  reader.cancel = true;
  await w.refuses('cancelled', d.store.unlockWithDevice(), "didn't finish");
  reader.cancel = false;
  const real = [...reader.keys];
  for (const [id] of real) reader.keys.set(id, await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
  await w.refuses('another secret', d.store.unlockWithDevice(), "didn't unlock");
  w.eq('still locked', [d.status, d.state.tasks], ['locked', []]);
  reader.keys = new Map(real);

  // Turned off in another tab while this one shows its lock screen.
  const b = reader.attach(await d.tab());
  await b.unlock(NEXT);
  await b.store.turnOffDeviceUnlock();
  await w.refuses('turned off in another tab', d.store.unlockWithDevice(), 'changed in another tab');
  b.close();
  reader.attach(await d.reopen());
  w.eq('off, and nothing of it is left', [d.store.deviceUnlockOn(), (await d.disk()).rows.vault[0].device], [false, null]);
  w.eq('the others still work', [await opens(d, { pass: NEXT }, { code: d.recovery }), d.all()], [[true, true], had]);
});
