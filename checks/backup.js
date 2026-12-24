// Backups: what's in the file, putting one back, and what happens when the file or the moment is bad.

import { check, gap, plain, PASS } from './kit.js';

const OTHER_PASS = 'a second invented passphrase';
const NEW_PASS = 'a third invented passphrase';

/* ---------- Things to back up ---------- */

// Something in every store, with the shapes that could get lost on the way: a deleted record, one
// that Undo took back, empty and nested values, other alphabets, long text.
async function fill(d, word = 'marmalade') {
  const s = d.store;
  await s.save('categories', { id: 'c1', name: `Orchard ${word}`, color: 'teal' });
  await s.save('tasks', { id: 't1', title: `Polish the ${word} telescope`, minutes: 25, due: '2030-02-28', done: false, notes: '' });
  await s.save('tasks', { id: 't2', title: `Repaint the ${word} birdhouse`, minutes: 0, tags: [], steps: [{ text: 'Sandpaper', done: true }, { text: 'Varnish', done: null }] });
  await s.save('tasks', { id: 't3', title: `Forgotten ${word} errand`, minutes: 5 });
  await s.remove('tasks', 't3');
  await s.save('tasks', { id: 't4', title: `Undone ${word} errand`, deleted: true, undone: true });
  await s.save('events', { id: 'e1', title: `Lantern parade \u{1F3EE} caf\u00E9 \u65E5\u672C\u8A9E "${word}" \\ <b>`, date: '2030-03-01', start: 540, end: 600 });
  await s.save('accounts', { id: 'a1', name: `Teapot ${word} account`, balance: -1234.56 });
  await s.saveMany('transactions', [
    { id: 'x1', account: 'a1', amount: -19.99, payee: `Umbrella ${word} workshop`, date: '2030-01-02' },
    { id: 'x2', account: 'a1', amount: 0.1 + 0.2, payee: `Accordion ${word} repairs`, date: '2030-01-03' },
  ]);
  await s.save('moneyCats', { id: 'm1', name: `Kaleidoscope ${word}` });
  await s.save('moneyRules', { id: 'r1', text: `Umbrella ${word}`, cat: 'm1' });
  await s.save('moneyPlans', { id: 'p1', kind: 'goal', name: `Hammock ${word}`, amount: 300 });
  await s.save('life', { id: 'l1', kind: 'note', text: `Notebook ${word} `.repeat(400) });
  await s.saveSettings({ checkIn: 455, lockAfter: 30 });
  await s.flushWrites();
}

const textOf = async (d) => JSON.stringify(await d.store.makeBackup());
const restore = async (d, text, secret) => d.store.restoreBackup(d.store.readBackup(text), secret);

// The backup as text, after a change to what's in it.
const edited = (text, change) => {
  const b = JSON.parse(text);
  return JSON.stringify(change(b) || b);
};

// Another letter in place of one in the middle.
const spoil = (code) => {
  const at = Math.floor(code.length / 2);
  return `${code.slice(0, at)}${code[at] === 'A' ? 'B' : 'A'}${code.slice(at + 1)}`;
};

// A different Bearings: its file, its records and its recovery key. Its passphrase is OTHER_PASS.
// It's made once, by the first check that needs it, since only the file is used afterwards.
let other = null;
const another = (w) => {
  other ||= (async () => {
    const d = await w.ready('other', { pass: OTHER_PASS });
    await fill(d, 'gingerbread');
    await d.store.save('tasks', { id: 'only-there', title: 'Only in the other one', minutes: 3 });
    return { text: await textOf(d), all: d.all(), recovery: d.recovery };
  })();
  return other;
};

// Opening with a passphrase takes a while, on purpose. Where it isn't what's being checked, the
// recovery key does it at once.
const openAgain = async (d, recovery) => {
  await d.reopen();
  await d.store.unlockWithRecovery(recovery);
};

async function link(w, from, name) {
  const d = await w.device(name);
  await d.sync.linkThisDevice(await from.sync.makeLinkCode(), { recovery: from.recovery });
  return d;
}

// Where two things differ, as [[where, got, wanted], ...]. Whole devices are long, and this is the
// part worth reading when a check fails.
function apart(got, want, where = '') {
  if (plain(got) === plain(want)) return [];
  const nested = [got, want].every((v) => v && typeof v === 'object');
  if (!nested) return [[where, got, want]];
  const inside = [...new Set([...Object.keys(got), ...Object.keys(want)])].flatMap((k) => apart(got[k], want[k], `${where}/${k}`));
  return inside.length ? inside : [[where, got, want]];
}
const same = (w, name, got, want) => w.eq(name, apart(got, want).map(([at, x]) => [at, x]), apart(got, want).map(([at, , x]) => [at, x]));

// The disk a finished restore leaves: the file's records and keys, and nothing else.
const diskOf = (text) => {
  const b = JSON.parse(text);
  return { ...b.data, vault: [{ id: 'vault', version: 1, device: null, ...b.vault }], sync: [] };
};
// Without when it was restored, which is new every time.
const rowsNow = async (d) => {
  const { rows } = await d.disk();
  return { ...rows, vault: rows.vault.map(({ createdAt, ...v }) => v) };
};

const told = async (work) => {
  try {
    await work();
    return null;
  } catch (err) {
    return err;
  }
};

// Runs act(request, store) at the nth record written to this device's disk from now on.
function atPut(d, nth, act) {
  const proto = d.frame.contentWindow.IDBObjectStore.prototype;
  const real = proto.put;
  let n = 0;
  proto.put = function put(...a) {
    const req = real.apply(this, a);
    if (++n === nth) act(req, this);
    return req;
  };
  return () => { proto.put = real; };
}

/* ---------- The file ---------- */

check('a backup holds every record exactly, and nothing in it can be read', async (w) => {
  const d = await w.ready();
  await fill(d);
  const text = await textOf(d);
  const b = JSON.parse(text);
  const { rows } = await d.disk();

  w.eq('what the file has', Object.keys(b).sort(), ['app', 'data', 'exportedAt', 'kind', 'vault', 'version']);
  w.eq('the keys that go with it', Object.keys(b.vault).sort(), ['byPass', 'byRecovery', 'kdf', 'passAt', 'recAt']);
  w.eq('every kind of record', Object.keys(b.data).sort(), [...d.db.STORES].sort());
  same(w, 'the same sealed records as on the disk', b.data, Object.fromEntries(d.db.STORES.map((s) => [s, rows[s]])));
  const parts = new Set(Object.values(b.data).flat().map((r) => Object.keys(r).sort().join()));
  w.eq('each record is only its name and its sealed text', [...parts], ['ct,id,iv']);

  const key = await d.cx.unwrap(b.vault.byPass, await d.cx.passphraseKey(PASS, d.cx.fromB64(b.vault.kdf.salt), b.vault.kdf.rounds));
  const opened = {};
  for (const s of d.db.STORES) opened[s] = Object.fromEntries((await Promise.all(b.data[s].map((r) => d.cx.open(key, s, r)))).map((r) => [r.id, r]));
  same(w, 'opened, it is every record', opened, d.all());

  const raw = new Uint8Array(await d.frame.contentWindow.crypto.subtle.exportKey('raw', key));
  const bytes = d.cx.parseRecovery(d.recovery);
  const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
  const low = text.toLowerCase();
  // Long words only, so none can turn up in the sealed text by chance.
  const said = Object.values(d.all()).flatMap((list) => Object.values(list)).flatMap((r) => [r.name, r.title, r.payee, r.text, ...(r.steps || []).map((x) => x.text)]);
  const words = [...new Set(said.join(' ').match(/\p{L}{8,}/gu))];
  const secrets = {
    'the passphrase': [PASS, btoa(PASS)],
    'the recovery key': [d.recovery, d.recovery.replace(/-/g, ''), d.cx.toB64(bytes), hex(bytes)],
    'the key to everything': [d.cx.toB64(raw), d.cx.toB64url(raw), hex(raw)],
    'the sync server\'s password': [await d.cx.syncToken(key)],
    'the key box\'s secret': [await d.cx.keyBoxSecret(key)],
    'words of the records': words,
  };
  w.ok('there are words to look for', ['marmalade', 'Kaleidoscope', 'Sandpaper', 'Forgotten'].every((x) => words.includes(x)));
  for (const [name, list] of Object.entries(secrets)) w.eq(`${name} can't be found in it`, list.filter((x) => low.includes(x.toLowerCase())), []);
});

check('a backup waits for what is still being saved', async (w) => {
  const d = await w.ready();
  const saves = [
    d.store.saveMany('categories', Array.from({ length: 300 }, (_, i) => ({ id: `c${i}`, name: `Shelf ${i}`, color: 'teal' }))),
    d.store.save('categories', { id: 'last', name: 'Just typed', color: 'red' }),
    d.store.saveSettings({ checkIn: 401 }),
  ];
  const text = await textOf(d);
  await Promise.all(saves);
  const e = await w.device('empty');
  await restore(e, text, { recovery: d.recovery });
  same(w, 'all of it is in the backup', e.all(), d.all());
  w.eq('the last one too', e.state.categories.find((c) => c.id === 'last')?.name, 'Just typed');
});

check('a record that is damaged on the device is left out of its backup, and Bearings says so', async (w) => {
  const { damagedWords } = await import('../js/damage.js');
  const d = await w.ready();
  await fill(d);
  const had = d.all();
  const good = await textOf(d);
  const spoilOne = () => d.tamper((rows) => {
    const r = rows.tasks.find((x) => x.id === 't1');
    r.ct = spoil(r.ct);
  });
  await spoilOne();
  await openAgain(d, d.recovery);
  // A good backup put back while it's open brings the record back, and it's in the next backup too.
  w.eq('it is damaged', d.store.damagedKeys(), ['tasks:t1']);
  await restore(d, good, { recovery: d.recovery });
  same(w, 'a good backup mends it', [d.store.damagedKeys(), d.all()], [[], had]);
  w.eq('and it counts as mended', (await d.store.makeBackup()).data.tasks.map((r) => r.id).sort(), Object.keys(had.tasks).sort());

  await spoilOne();
  await openAgain(d, d.recovery);
  const text = await textOf(d);
  delete had.tasks.t1;
  w.eq('the device knows which one', d.store.damagedKeys(), ['tasks:t1']);
  w.eq('and has words for it', damagedWords(d.store.damagedKeys()), '1 task');
  w.ok('the damaged copy stays on the device', (await d.disk()).rows.tasks.some((r) => r.id === 't1'));
  const e = await w.device('empty');
  await restore(e, text, { recovery: d.recovery });
  same(w, 'the rest restores exactly', [e.all(), e.store.damagedKeys()], [had, []]);

  // Damaged settings too: then a restore starts them afresh, and adds no starting categories.
  await d.tamper((rows) => { rows.settings[0].ct = spoil(rows.settings[0].ct); });
  await openAgain(d, d.recovery);
  const b = await d.store.makeBackup();
  w.eq('damaged settings are left out as well', [b.data.settings, damagedWords(d.store.damagedKeys())], [[], '1 task and your settings']);
  await restore(e, JSON.stringify(b), { recovery: d.recovery });
  same(w, 'and the rest still restores', e.all(), { ...had, settings: { settings: { id: 'settings', checkIn: 360, lockAfter: 15, lastBackupAt: null, at: { checkIn: 0, lockAfter: 0, lastBackupAt: 0 } } } });
});

/* ---------- Putting one back ---------- */

check('a backup restores exactly on an empty device, with the passphrase or with the recovery key', async (w) => {
  const d = await w.ready();
  await fill(d);
  const had = d.all();
  const text = await textOf(d);
  same(w, 'the deleted ones are there to restore', [had.tasks.t3.deleted, had.tasks.t4.undone], [true, true]);
  const typed = d.recovery.toLowerCase().replace(/-/g, ' ');
  for (const [name, secret] of [['passphrase', { passphrase: PASS }], ['recovery key', { recovery: typed }]]) {
    const e = await w.device(`empty, ${name}`);
    w.eq(`${name}: nothing there before`, e.status, 'setup');
    await restore(e, text, secret);
    same(w, `${name}: open, with exactly the same records`, [e.status, e.all()], ['open', had]);
    same(w, `${name}: the disk is the file, and nothing else`, await rowsNow(e), diskOf(text));
    // After a restart, with the other of the two.
    if (secret.passphrase) await openAgain(e, d.recovery);
    else {
      await e.reopen();
      await e.unlock();
    }
    same(w, `${name}: the same after a restart`, [e.all(), e.store.damagedKeys()], [had, []]);
  }
});

check('restoring replaces a different Bearings completely, with its passphrase and recovery key', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  await d.store.save('life', { id: 'mine-only', kind: 'note', text: 'Only here' });
  await restore(d, other.text, { passphrase: OTHER_PASS });
  same(w, 'only the records of the backup', d.all(), other.all);
  same(w, 'nothing of the old one on the disk', await rowsNow(d), diskOf(other.text));
  await d.store.save('tasks', { id: 'after', title: 'Added afterwards', minutes: 1 });
  const had = d.all();
  await d.reopen();
  await w.refuses('the old passphrase', d.unlock(PASS), "didn't work");
  await w.refuses('the old recovery key', d.store.unlockWithRecovery(d.recovery), "didn't work");
  await d.unlock(OTHER_PASS);
  same(w, 'the backup\'s passphrase opens it, with what was added since', [d.all(), d.store.damagedKeys()], [had, []]);
  await openAgain(d, other.recovery);
  same(w, 'and so does its recovery key', d.all(), had);
});

check('a backup opens with the passphrase from when it was made, not a later or an earlier one', async (w) => {
  const d = await w.ready();
  await fill(d);
  const early = { text: await textOf(d), all: d.all() };
  await d.store.changePassphrase(PASS, NEW_PASS);
  const late = await textOf(d);
  const e = await w.device('empty');
  await w.refuses('the earlier one with the new passphrase', restore(e, early.text, { passphrase: NEW_PASS }), 'Use the one you had when you made it');
  await w.refuses('the later one with the earlier passphrase', restore(e, late, { passphrase: PASS }), "doesn't open this backup");
  w.eq('still empty', [e.status, (await e.disk()).rows.vault], ['setup', []]);
  await restore(d, early.text, { passphrase: PASS });
  same(w, 'the earlier one with the earlier passphrase', d.all(), early.all);
  await d.reopen();
  await w.refuses('from then on, the new passphrase', d.unlock(NEW_PASS), "didn't work");
  await openAgain(d, d.recovery);
  same(w, 'the recovery key never changed', d.all(), early.all);
});

check('a backup opens with the recovery key from when it was made, not a later or an earlier one', async (w) => {
  const d = await w.ready();
  await fill(d);
  const early = { text: await textOf(d), all: d.all() };
  const next = await d.store.newRecoveryKey(PASS);
  w.eq('a new key that was only shown is in no backup yet', (await d.store.makeBackup()).vault, JSON.parse(early.text).vault);
  await next.use();
  await d.store.save('tasks', { id: 'later', title: 'Added later', minutes: 1 });
  const late = { text: await textOf(d), all: d.all() };
  const e = await w.device('empty');
  await w.refuses('the earlier one with the new key', restore(e, early.text, { recovery: next.code }), "doesn't open this backup");
  await w.refuses('the later one with the earlier key', restore(e, late.text, { recovery: d.recovery }), "doesn't open this backup");
  w.eq('still empty', [e.status, (await e.disk()).rows.vault], ['setup', []]);
  await restore(e, late.text, { recovery: next.code });
  same(w, 'the later one with the new key', e.all(), late.all);
  await restore(e, early.text, { recovery: d.recovery });
  same(w, 'the earlier one with the earlier key', e.all(), early.all);
  await e.reopen();
  await w.refuses('from then on, the new key', e.store.unlockWithRecovery(next.code), "didn't work");
  await openAgain(e, d.recovery);
  same(w, 'the earlier key opens it again', e.all(), early.all);
});

check('going round from backup to restore and back again changes nothing', async (w) => {
  const d = await w.ready();
  await fill(d);
  const first = await d.store.makeBackup();
  const had = d.all();
  let last = first;
  for (let i = 1; i <= 3; i++) {
    const e = await w.device(`round ${i}`);
    await restore(e, JSON.stringify(last), i % 2 ? { passphrase: PASS } : { recovery: d.recovery });
    last = await e.store.makeBackup();
    same(w, `round ${i}: the same records`, e.all(), had);
    same(w, `round ${i}: the same file`, { ...last, exportedAt: '' }, { ...first, exportedAt: '' });
  }
  await restore(d, JSON.stringify(last), { recovery: d.recovery });
  same(w, 'back where it began', d.all(), had);
});

check('a backup of a few thousand records is exact, and takes no more steps than a small one', async (w) => {
  const d = await w.ready();
  await d.store.saveMany('transactions', Array.from({ length: 3000 }, (_, i) => ({ id: `x${i}`, account: 'a1', amount: -i / 100, payee: `Invented shop ${i}`, date: '2030-01-02' })));
  await d.store.saveMany('tasks', Array.from({ length: 1000 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, minutes: i % 60, deleted: i % 7 === 0 })));
  const text = await textOf(d);
  const e = await w.device('empty');
  // Counted rather than timed, since how long it takes depends on what else the computer is doing.
  const { IDBDatabase, SubtleCrypto } = e.frame.contentWindow;
  const n = { transaction: 0, deriveKey: 0 };
  for (const [of, name] of [[IDBDatabase.prototype, 'transaction'], [SubtleCrypto.prototype, 'deriveKey']]) {
    const was = of[name];
    of[name] = function counted(...a) {
      n[name]++;
      return was.apply(this, a);
    };
  }
  await restore(e, text, { recovery: d.recovery });
  w.ok('all 4000 of them', e.state.transactions.length === 3000 && e.state.tasks.length === 1000);
  w.ok('exactly the same', plain(e.all()) === plain(d.all()), 'something differs');
  w.ok('not a step for each record', n.transaction > 0 && n.transaction < 20 && n.deriveKey < 20, plain(n));
});

/* ---------- Files that are wrong ---------- */

check('a wrong passphrase or recovery key for a backup changes nothing', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  const [disk, had] = [await d.disk(), d.all()];
  await w.refuses('this device\'s own passphrase', restore(d, other.text, { passphrase: PASS }), "doesn't open this backup");
  await w.refuses('this device\'s own recovery key', restore(d, other.text, { recovery: d.recovery }), "doesn't open this backup");
  await w.refuses('something that is no recovery key', restore(d, other.text, { recovery: 'hello there' }), "isn't a recovery key");
  await w.refuses('one letter too many', restore(d, other.text, { passphrase: `${OTHER_PASS} ` }), "doesn't open this backup");
  same(w, 'the disk is as it was', await d.disk(), disk);
  same(w, 'it is still open, with everything', [d.status, d.all()], ['open', had]);
  await openAgain(d, d.recovery);
  same(w, 'and after a restart', d.all(), had);
});

check('a file that is not a whole backup is refused in plain words, and nothing changes', async (w) => {
  const d = await w.ready();
  await fill(d);
  const text = await textOf(d);
  const [disk, had] = [await d.disk(), d.all()];
  const dropped = (s) => edited(text, (b) => { delete b.data[s]; });
  const files = {
    'an empty file': '',
    'only spaces': ' \n ',
    'not JSON': 'Dear diary, today I watered the plants.',
    'cut off halfway': text.slice(0, text.length / 2),
    'its last letter missing': text.slice(0, -1),
    'two in one file': text + text,
    nothing: 'null',
    'a number': '42',
    'some text': '"bearings"',
    'an empty list': '[]',
    'the backup in a list': `[${text}]`,
    'an export of a different app': '{"app":"calendar","version":1,"items":[]}',
    'a different app with the same shape': edited(text, (b) => { b.app = 'compass'; }),
    'something else from Bearings': edited(text, (b) => { b.kind = 'report'; }),
    'no keys': edited(text, (b) => { delete b.vault; }),
    'no recovery part': edited(text, (b) => { delete b.vault.byRecovery; }),
    'keys under a trick name': text.replace('"vault":{', '"vault":{"__proto__":{').replace(/("recAt":\d+)\}/, '$1}}'),
    'a passphrase made easy to guess': edited(text, (b) => { b.vault.kdf.rounds = 1; }),
    'a passphrase that takes hours to try': edited(text, (b) => { b.vault.kdf.rounds = 1e12; }),
    'keys that are not code': edited(text, (b) => { b.vault.kdf.salt = '***'; }),
    'no records': edited(text, (b) => { delete b.data; }),
    'a trick name among the records': text.replace('"data":{', '"data":{"__proto__":{"tasks":[]},'),
    'records under a trick name': edited(text, (b) => { delete b.data; }).replace(/\}$/, ',"data":{"__proto__":{"tasks":[]}}}'),
    'no tasks part': dropped('tasks'),
    'no categories part': dropped('categories'),
    'no settings part': dropped('settings'),
    'tasks that are no list': edited(text, (b) => { b.data.tasks = { 0: b.data.tasks[0] }; }),
    'money that is no list': edited(text, (b) => { b.data.transactions = null; }),
    'an empty place in a list': edited(text, (b) => { b.data.tasks[1] = null; }),
    'a record with nothing in it': edited(text, (b) => { delete b.data.tasks[0].ct; }),
    'a record without a name': edited(text, (b) => { delete b.data.tasks[0].id; }),
    'a number for a name': edited(text, (b) => { b.data.tasks[0].id = 7; }),
    'a name that goes on and on': edited(text, (b) => { b.data.tasks[0].id = 'x'.repeat(100000); }),
    'millions of brackets': '['.repeat(3000000),
    'huge and meaningless': JSON.stringify({ app: 'bearings', kind: 'backup', version: 1, junk: 'x'.repeat(8000000) }),
  };
  w.ok('the trick file is still JSON', '__proto__' in JSON.parse(files['keys under a trick name']).vault);
  for (const [name, file] of Object.entries(files)) {
    await w.refuses(name, restore(d, file, { recovery: d.recovery }), "isn't a Bearings backup");
  }
  same(w, 'the disk is as it was', await d.disk(), disk);
  same(w, 'it is still open, with everything', [d.status, d.all()], ['open', had]);
  await restore(d, text, { recovery: d.recovery });
  same(w, 'the whole file does restore', d.all(), had);
});

check('a backup with anything in it changed is refused, and nothing changes', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  const text = await textOf(d);
  await d.store.save('tasks', { id: 'since', title: 'Added since the backup', minutes: 2 });
  const [disk, had] = [await d.disk(), d.all()];
  const at = (b, s, id) => b.data[s].find((r) => r.id === id);
  const changed = {
    'a changed letter in one record': [(b) => { at(b, 'tasks', 't1').ct = spoil(at(b, 'tasks', 't1').ct); }, '1 task in it'],
    'a changed letter in how it was sealed': [(b) => { at(b, 'events', 'e1').iv = spoil(at(b, 'events', 'e1').iv); }, '1 event in it'],
    'a record cut short': [(b) => { at(b, 'life', 'l1').ct = at(b, 'life', 'l1').ct.slice(0, 40); }, '1 Magnetism, Plans or Records item in it'],
    'a record that is no code': [(b) => { at(b, 'tasks', 't1').ct = 'Polish the telescope'; }, '1 task in it'],
    'two records that swapped names': [(b) => {
      const [one, two] = [at(b, 'tasks', 't1'), at(b, 'tasks', 't2')];
      [one.id, two.id] = [two.id, one.id];
    }, '2 tasks in it'],
    'a record moved to another list': [(b) => { b.data.events.push(b.data.tasks.pop()); }, '1 event in it'],
    'a record given a trick name': [(b) => { at(b, 'tasks', 't1').id = '__proto__'; }, '1 task in it'],
    'a record from a different Bearings': [(b) => { b.data.tasks.push(JSON.parse(other.text).data.tasks.find((r) => r.id === 'only-there')); }, '1 task in it'],
    'changed settings': [(b) => { b.data.settings[0].ct = spoil(b.data.settings[0].ct); }, 'your settings in it'],
    'damage in several places': [(b) => { for (const s of ['tasks', 'transactions', 'settings']) b.data[s][0].ct = spoil(b.data[s][0].ct); }, '1 task, 1 transaction and your settings in it'],
    'a changed recovery part': [(b) => { b.vault.byRecovery.key = spoil(b.vault.byRecovery.key); }, "recovery key doesn't open this backup"],
    'a recovery part cut short': [(b) => { b.vault.byRecovery.key = 'AAAA'; }, "recovery key doesn't open this backup"],
  };
  for (const [name, [change, words]] of Object.entries(changed)) {
    await w.refuses(name, restore(d, edited(text, change), { recovery: d.recovery }), words);
    same(w, `${name}: the disk is as it was`, await d.disk(), disk);
  }
  const salted = edited(text, (b) => { b.vault.kdf.salt = spoil(b.vault.kdf.salt); });
  await w.refuses('a changed passphrase part', restore(d, salted, { passphrase: PASS }), "passphrase doesn't open this backup");
  const mixed = edited(text, (b) => { b.vault = JSON.parse(other.text).vault; });
  await w.refuses('the keys of a different Bearings', restore(d, mixed, { recovery: other.recovery }), 'This backup is damaged');
  same(w, 'the disk is as it was', await d.disk(), disk);
  same(w, 'it is still open, with everything', [d.status, d.all()], ['open', had]);
});

check('unusual but good backups restore exactly', async (w) => {
  const d = await w.ready();
  await fill(d);
  // Names that mean something to JavaScript itself.
  for (const id of ['__proto__', 'constructor', 'toString', 'a:b', '\u65E5\u672C ']) await d.store.save('tasks', { id, title: `Called ${id}`, minutes: 1 });
  const had = d.all();
  w.eq('they are all there to back up', Object.keys(had.tasks).length, 9);
  const text = await textOf(d);
  const e = await w.device('second');
  await restore(e, text, { recovery: d.recovery });
  await openAgain(e, d.recovery);
  same(w, 'odd names', [e.all(), e.store.damagedKeys()], [had, []]);

  await restore(e, edited(text, (b) => { b.data.tasks.push(b.data.tasks[0]); b.data.settings.push(b.data.settings[0]); }), { recovery: d.recovery });
  same(w, 'a record that is in it twice', e.all(), had);

  // From before Bearings had money and Magnetism. What this device has there belongs to what's replaced.
  const old = ['accounts', 'transactions', 'moneyCats', 'moneyRules', 'moneyPlans', 'life'];
  await restore(e, edited(text, (b) => { for (const s of old) delete b.data[s]; }), { recovery: d.recovery });
  const want = { ...had, ...Object.fromEntries(old.map((s) => [s, {}])) };
  same(w, 'an old one without the newer lists', e.all(), want);
  await openAgain(e, d.recovery);
  same(w, 'and after a restart', e.all(), want);
});

check('a backup from a newer Bearings is not mistaken for a damaged one', async (w) => {
  const d = await w.ready();
  const [text, disk] = [await textOf(d), await d.disk()];
  const err = await told(() => restore(d, edited(text, (b) => { b.version = 2; }), { recovery: d.recovery }));
  same(w, 'the disk is as it was', await d.disk(), disk);
  w.ok('it says so in plain words', err?.plain && /newer|update/i.test(err.message) && !/isn't a Bearings backup/.test(err.message), String(err?.message));
});

check('records of a kind this version does not know are never dropped in silence', async (w) => {
  const d = await w.ready();
  await fill(d);
  const b = await d.store.makeBackup();
  const key = await d.cx.unwrap(b.vault.byRecovery, await d.cx.secretKey(d.cx.parseRecovery(d.recovery), 'recovery'));
  const kites = [await d.cx.seal(key, 'kites', { id: 'k1', name: 'Red kite' })];
  const e = await w.device('empty');
  const err = await told(() => restore(e, JSON.stringify({ ...b, data: { ...b.data, kites } }), { recovery: d.recovery }));
  const kept = err ? null : (await e.store.makeBackup()).data.kites;
  w.ok('it is refused in plain words, or they are still in the next backup', err ? err.plain : plain(kept) === plain(kites), err ? String(err) : `restored, and the next backup has ${plain(kept)}`);
});

/* ---------- When something goes wrong partway ---------- */

check('a restore that cannot be written leaves the old Bearings whole and working', async (w) => {
  const other = await another(w);
  const count = Object.values(JSON.parse(other.text).data).flat().length + 1; // and the keys
  const d = await w.ready('first', { sync: true });
  await fill(d);
  await d.syncs();
  const [disk, had] = [await d.disk(), d.all()];
  for (const [name, nth] of [['at the start', 1], ['halfway', Math.floor(count / 2)], ['at the last record', count]]) {
    // As when storage is full: the browser takes the records, then cancels all of it.
    const undo = atPut(d, nth, (req, os) => req.addEventListener('success', () => os.transaction.abort()));
    const err = await told(() => restore(d, other.text, { recovery: other.recovery }));
    undo();
    w.ok(`${name}: it doesn't say it worked`, err);
    same(w, `${name}: the disk is as it was`, await d.disk(), disk);
    same(w, `${name}: still open, with everything, and sync still on`, [d.status, d.all(), d.sync.status().on], ['open', had, true]);
  }
  await d.store.save('tasks', { id: 'since', title: 'Added after it failed', minutes: 2 });
  await d.syncs();
  const now = d.all();
  await openAgain(d, d.recovery);
  same(w, 'what is added next is kept', [d.all(), d.store.damagedKeys()], [now, []]);
  w.ok('and sent', w.server.rows().some((r) => r.id === 'since'));
  await restore(d, other.text, { recovery: other.recovery });
  same(w, 'and once there is room, it restores', d.all(), other.all);
});

check('closing the app in the middle of a restore leaves all of the old or all of the new', async (w) => {
  const other = await another(w);
  const count = Object.values(JSON.parse(other.text).data).flat().length + 1;
  const d = await w.ready();
  await fill(d);
  await d.store.save('tasks', { id: 'mine-only', title: 'Only here', minutes: 2 });
  const [disk, had] = [await d.disk(), d.all()];
  const moments = {
    'as the writing starts': [1, (close) => close()],
    'when the first record is written': [1, (close, req) => req.addEventListener('success', close)],
    'when half is written': [Math.floor(count / 2), (close, req) => req.addEventListener('success', close)],
    'when the last record is handed over': [count, (close) => close()],
    'when the last record is written': [count, (close, req) => req.addEventListener('success', close)],
    'just after it is done': [count, (close, req, os) => os.transaction.addEventListener('complete', close)],
  };
  for (const [name, [nth, act]] of Object.entries(moments)) {
    const closed = new Promise((resolve) => {
      atPut(d, nth, (req, os) => act(() => { d.close(); resolve(); }, req, os));
    });
    restore(d, other.text, { recovery: other.recovery }).catch(() => {}); // it never gets to answer
    await closed;
    await d.open();
    const rows = await rowsNow(d);
    const isNew = plain(rows) === plain(diskOf(other.text));
    if (!isNew) same(w, `${name}: all of the old`, await d.disk(), disk);
    if (name === 'just after it is done') w.ok(`${name}: all of the new`, isNew);
    await d.store.unlockWithRecovery(isNew ? other.recovery : d.recovery);
    same(w, `${name}: it opens with everything`, [d.all(), d.store.damagedKeys()], [isNew ? other.all : had, []]);
    d.close();
    await d.lay(disk);
    await openAgain(d, d.recovery);
  }
});

check('something saved in the same moment as a restore cannot spoil what was restored', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  const late = [];
  // A reminder or a change from sync can come at any moment, also while the backup is being written.
  const undo = atPut(d, 1, () => {
    late.push(d.store.save('tasks', { id: 'late', title: 'Saved just then', minutes: 1 }).catch(() => {}));
    late.push(d.store.saveSettings({ checkIn: 480 }).catch(() => {}));
  });
  await restore(d, other.text, { recovery: other.recovery });
  undo();
  await Promise.all(late);
  await d.store.flushWrites();
  w.eq('both were tried', late.length, 2);
  await openAgain(d, other.recovery);
  w.eq('nothing is damaged after a restart', d.store.damagedKeys(), []);
  same(w, 'exactly the backup', d.all(), other.all);
});

/* ---------- Other tabs ---------- */

check('a restore in one tab, and the keys and lock screen of another', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  const open = await d.tab('open');
  await open.store.unlockWithRecovery(d.recovery);
  const locked = await d.tab('locked');
  const mine = await d.store.newRecoveryKey(PASS);
  const theirs = await open.store.newRecoveryKey(PASS);
  await restore(d, other.text, { recovery: other.recovery });
  const disk = await d.disk();
  await w.refuses('a new passphrase in the open tab', open.store.changePassphrase(PASS, NEW_PASS), 'in another tab');
  await w.refuses('a recovery key it was about to use', theirs.use(), 'in another tab');
  await w.refuses('one this tab was about to use', mine.use(), 'in another tab');
  await w.refuses('the old passphrase in the locked tab', locked.unlock(PASS), "didn't work");
  same(w, 'the restored keys are as they were', (await d.disk()).rows.vault, disk.rows.vault);
  await locked.unlock(OTHER_PASS);
  same(w, 'the locked tab opens what was restored', locked.all(), other.all);
  open.store.lock();
  await open.store.unlockWithRecovery(other.recovery);
  same(w, 'and so does the open one, once locked', open.all(), other.all);
  same(w, 'nothing on the disk changed', await d.disk(), disk);
});

check('a tab left open through a restore cannot save its old records into the new ones', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  await fill(d);
  const t = await d.tab();
  await t.store.unlockWithRecovery(d.recovery);
  await restore(d, other.text, { recovery: other.recovery });
  await told(() => t.store.save('tasks', { id: 't1', title: 'Typed in the old tab', minutes: 1 }));
  await told(() => t.store.saveSettings({ checkIn: 480 }));
  await t.store.flushWrites();
  await openAgain(d, other.recovery);
  w.eq('nothing is damaged after a restart', d.store.damagedKeys(), []);
  same(w, 'exactly the backup', d.all(), other.all);
});

check('a backup made in a tab left open through a restore can be restored', async (w) => {
  const other = await another(w);
  const d = await w.ready();
  const t = await d.tab();
  await t.store.unlockWithRecovery(d.recovery);
  await restore(d, other.text, { recovery: other.recovery });
  let text = null;
  const refused = await told(async () => { text = await textOf(t); });
  if (refused) {
    w.ok('it says why it made none', refused.plain, String(refused));
    return;
  }
  const e = await w.device('empty');
  const mine = await told(() => restore(e, text, { recovery: d.recovery }));
  const theirs = mine && (await told(() => restore(e, text, { recovery: other.recovery })));
  w.ok('one of the two recovery keys restores it', !mine || !theirs, `${mine?.message} / ${theirs?.message}`);
});

check('a backup opens with the new passphrase, also from a tab that was open when it changed', async (w) => {
  const d = await w.ready();
  await fill(d);
  const t = await d.tab();
  await t.store.unlockWithRecovery(d.recovery);
  await d.store.changePassphrase(PASS, NEW_PASS);
  const text = await textOf(t);
  const e = await w.device('empty');
  const err = await told(() => restore(e, text, { passphrase: NEW_PASS }));
  w.eq('the passphrase in use when it was made', err?.message ?? 'opens it', 'opens it');
});

check('sync stays off after a restore when another tab was open', async (w) => {
  const d = await w.ready('first', { sync: true });
  await fill(d);
  await d.syncs();
  const text = await textOf(d);
  const t = await d.tab();
  await t.store.unlockWithRecovery(d.recovery);
  await t.syncs();
  await restore(d, text, { recovery: d.recovery });
  w.eq('it is off where it was restored', d.sync.status().on, false);
  await t.syncs(); // as going back to that tab does
  await d.reopen();
  w.eq('and still off after a restart', d.sync.status().on, false);
});

/* ---------- Sync and fingerprints ---------- */

// Stands in for the fingerprint reader. It has to be put in again after every start.
function reader(d) {
  const credential = {
    rawId: new Uint8Array(16).fill(5).buffer,
    getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: new Uint8Array(32).fill(9).buffer } } }),
  };
  Object.defineProperty(d.frame.contentWindow.navigator, 'credentials', { configurable: true, value: { create: async () => credential, get: async () => credential } });
}

check('restoring turns off sync and the fingerprint here, and leaves the sync server alone', async (w) => {
  const other = await another(w);
  const d = await w.ready('first', { sync: true });
  await fill(d);
  reader(d);
  await d.store.turnOnDeviceUnlock();
  await d.syncs();
  await d.reopen();
  reader(d);
  await d.store.unlockWithDevice();
  w.eq('both work before', [d.status, d.store.deviceUnlockOn(), (await d.syncs()).on], ['open', true, true]);
  w.eq('the fingerprint is not in a backup', 'device' in (await d.store.makeBackup()).vault, false);

  const had = w.server.dump();
  const asked = w.server.log.length;
  await restore(d, other.text, { recovery: other.recovery });
  await d.store.save('tasks', { id: 'after', title: 'Added afterwards', minutes: 1 });
  d.fire();
  await d.syncs();
  w.eq('both are off', [d.sync.status().on, d.store.deviceUnlockOn()], [false, false]);
  const now = d.all();
  await d.reopen();
  w.eq('and after a restart', [d.sync.status().on, d.store.deviceUnlockOn()], [false, false]);
  await d.store.unlockWithRecovery(other.recovery);
  d.fire();
  await d.syncs();
  same(w, 'everything is there', d.all(), now);
  w.eq('the server was not asked for anything', w.server.log.slice(asked).map((r) => r.route), []);
  same(w, 'and holds what it had', w.server.dump(), had);
});

check('a restore while sync is waiting for an answer', async (w) => {
  const other = await another(w);
  const a = await w.ready('a', { sync: true });
  const b = await link(w, a, 'b');
  await a.store.save('tasks', { id: 'news', title: 'On its way to b', minutes: 5 });
  await a.syncs();
  let release;
  const arrived = new Promise((resolve) => {
    w.server.fault = async (route, body, go) => {
      const res = await go();
      if (route !== 'pull') return res;
      w.server.fault = null;
      resolve();
      await new Promise((r) => { release = r; });
      return res;
    };
  });
  const syncing = b.sync.syncNow();
  await arrived;
  await restore(b, other.text, { recovery: other.recovery });
  const had = w.server.dump();
  release();
  await syncing;
  await b.store.flushWrites();
  same(w, 'the answer changes nothing', b.all(), other.all);
  w.eq('sync is off', b.sync.status().on, false);
  same(w, 'nothing was sent', w.server.dump(), had);
  await openAgain(b, other.recovery);
  same(w, 'and after a restart', [b.all(), b.store.damagedKeys(), b.sync.status().on], [other.all, [], false]);
});

check('restoring from the lock screen while a new passphrase is on its way from another device', async (w) => {
  const other = await another(w);
  const a = await w.ready('a', { sync: true });
  const b = await link(w, a, 'b');
  await b.syncs();
  await a.store.changePassphrase(PASS, NEW_PASS);
  await a.syncs();
  let release;
  const arrived = new Promise((resolve) => {
    w.server.fault = async (route, body, go) => {
      const res = await go();
      if (route !== 'keys/get') return res;
      resolve();
      await new Promise((r) => { release = r; });
      return res;
    };
  });
  await b.reopen(); // a locked device looks for new keys by itself
  await arrived;
  await restore(b, other.text, { recovery: other.recovery });
  const done = new Promise((resolve) => { b.sync.subscribe(resolve); });
  release();
  await done;
  same(w, 'the restored keys stay', (await rowsNow(b)).vault, diskOf(other.text).vault);
  await b.reopen();
  await w.refuses('the passphrase that was on its way', b.unlock(NEW_PASS), "didn't work");
  await b.unlock(OTHER_PASS);
  same(w, 'the backup, whole', b.all(), other.all);
});

check('an older backup, then sync on again: the latest of everything comes back', async (w) => {
  const a = await w.ready('a', { sync: true });
  await fill(a);
  await a.syncs();
  const b = await link(w, a, 'b');
  const text = await textOf(a);
  const then = a.all();
  await b.store.save('tasks', { ...b.state.tasks.find((t) => t.id === 't1'), title: 'Changed since' });
  await b.store.save('tasks', { id: 'new', title: 'Made since', minutes: 5 });
  await b.store.remove('events', 'e1');
  await b.store.saveSettings({ checkIn: 500 });
  await b.store.changePassphrase(PASS, NEW_PASS);
  await b.syncs();
  await a.syncs();
  await b.syncs(); // settings from two devices are put together, and that goes back once more
  same(w, 'both have the changes', a.all(), b.all());
  const server = w.server.dump();
  await restore(a, text, { recovery: a.recovery });
  same(w, 'a is back in time', a.all(), then);
  const edit = await a.store.save('tasks', { ...a.state.tasks.find((t) => t.id === 't2'), title: 'Changed after restoring' });
  same(w, 'alone, so far', w.server.dump(), server);

  const want = b.all();
  want.tasks.t2 = JSON.parse(JSON.stringify(edit));
  await a.sync.turnOn();
  await a.syncs();
  await b.syncs();
  same(w, 'a has the latest of everything', a.all(), want);
  same(w, 'and so does b', b.all(), want);
  await a.reopen();
  await w.refuses('the passphrase from the backup', a.unlock(PASS), "didn't work");
  await a.unlock(NEW_PASS);
  same(w, 'the passphrase changed last opens a', a.all(), want);
});

check('a time from the future written into a backup file does not bring an old passphrase back', async (w) => {
  const a = await w.ready('a', { sync: true });
  await fill(a);
  await a.syncs();
  const b = await link(w, a, 'b');
  const early = a.recovery;
  const far = Date.now() + 1000 * 86400000;
  const text = edited(await textOf(a), (x) => { Object.assign(x.vault, { passAt: far, recAt: far }); });
  await a.store.changePassphrase(PASS, NEW_PASS);
  const next = await a.store.newRecoveryKey(NEW_PASS);
  await next.use();
  await a.syncs();
  await b.syncs();
  await restore(a, text, { recovery: early });
  await a.sync.turnOn();
  await a.syncs();
  await b.syncs();
  for (const [name, d] of [['the restored device', a], ['the other device', b]]) {
    await d.reopen();
    await w.refuses(`${name}: the old passphrase`, d.unlock(PASS), "didn't work");
    await w.refuses(`${name}: the old recovery key`, d.store.unlockWithRecovery(early), "didn't work");
    await d.store.unlockWithRecovery(next.code);
    d.store.lock();
    await d.unlock(NEW_PASS);
    w.eq(`${name}: the new ones open it`, d.status, 'open');
  }
  same(w, 'the same everywhere', a.all(), b.all());
});

check('a restored Bearings cannot take over the server of another, and can be linked back', async (w) => {
  const other = await another(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  await a.syncs();
  const b = await link(w, a, 'b');
  await b.syncs();
  await restore(b, other.text, { recovery: other.recovery });
  const had = w.server.dump();
  await w.refuses('turning on sync', b.sync.turnOn(), 'already in use');
  same(w, 'the server is as it was', w.server.dump(), had);
  same(w, 'sync stays off, and the backup stays', [b.sync.status().on, b.all()], [false, other.all]);
  await b.store.wipeDevice();
  await b.reopen();
  w.eq('erased', b.status, 'setup');
  await b.sync.linkThisDevice(await a.sync.makeLinkCode(), { recovery: a.recovery });
  same(w, 'linked again, with everything', b.all(), a.all());
  await b.store.save('tasks', { id: 'again', title: 'From b again', minutes: 1 });
  await b.syncs();
  await a.syncs();
  same(w, 'changes go across again', [a.state.tasks.find((t) => t.id === 'again')?.title, a.all()], ['From b again', b.all()]);
});

check('sync can start from a restored backup, and other devices can link to it', async (w) => {
  const other = await another(w);
  const a = await w.device('new laptop');
  await restore(a, other.text, { recovery: other.recovery });
  await a.sync.turnOn();
  w.eq('everything goes out', [(await a.syncs()).waiting, w.server.rows().length], [0, Object.values(JSON.parse(other.text).data).flat().length]);
  const b = await w.linked(a, 'new phone', { pass: OTHER_PASS });
  same(w, 'the phone has the backup too', b.all(), other.all);
  await openAgain(b, other.recovery);
  same(w, 'and opens with the same recovery key', b.all(), other.all);
});

// Gmail as the app's own google.js sees it, with one made-up purchase alert. hold(): the next check waits
// there until the function it returns is called.
async function gmail(d) {
  const win = d.frame.contentWindow;
  const scope = 'https://www.googleapis.com/auth/gmail.readonly';
  const day = new Date();
  let held = null;
  const json = (v) => new Response(JSON.stringify(v));
  win.fetch = async (url) => {
    const { host, pathname } = new URL(url);
    if (host !== 'www.googleapis.com') throw new TypeError('Failed to fetch');
    const path = pathname.replace('/gmail/v1/users/me', '');
    if (path === '/labels') {
      if (held) { held.there(); await held.go; }
      return json({ labels: [{ id: 'L1', name: 'Bearings' }] });
    }
    if (path === '/messages') return json({ messages: [{ id: 'm1' }] });
    return json({
      id: 'm1', internalDate: String(Date.now() - 1000), snippet: '',
      payload: {
        mimeType: 'text/plain',
        headers: [{ name: 'From', value: 'My Bank <alerts@mybank.com>' }, { name: 'Authentication-Results', value: 'mx.google.com; dmarc=pass (p=NONE) header.from=mybank.com' }],
        body: { data: btoa(`Posted charge for $7.25 on ${day.getMonth() + 1}/${day.getDate()} at Corner Grocery, Springfield, IL for your Debit card ending in 1`) },
      },
    });
  };
  const google = await win.part('google');
  let state = null;
  win.open = (href) => { state = new URL(href).searchParams.get('state'); return {}; };
  const signing = google.signIn([scope]);
  const page = new win.BroadcastChannel('bearings-google');
  page.postMessage({ hash: new URLSearchParams({ state, access_token: 'made-up', expires_in: '3600', scope }).toString() });
  await signing;
  page.close();
  return {
    google,
    hold() {
      const h = {};
      const there = new Promise((r) => { h.there = r; });
      h.go = new Promise((r) => { h.release = r; });
      held = h;
      return { there, release: () => { held = null; h.release(); } };
    },
  };
}

check('a restore while bank alerts are being read: the purchase since the backup is read again', async (w) => {
  const d = await w.ready('d');
  await d.store.save('accounts', { id: 'acc', name: 'Checking', kind: 'checking' });
  const since = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  await d.store.saveSettings({ google: { granted: ['https://www.googleapis.com/auth/gmail.readonly'], alerts: { on: true, accounts: { 'mybank.com': 'acc' }, since } } });
  const backup = JSON.stringify(await d.store.makeBackup());
  const { google, hold } = await gmail(d);
  const bought = () => d.state.transactions.filter((t) => !t.deleted).map((t) => t.amount);
  await google.syncNow();
  w.eq('the purchase was read from the email', [google.status().alertProblem ?? null, bought()], [null, [-725]]);
  const { there, release } = hold();
  const checking = google.syncNow();
  await there;
  await d.store.restoreBackup(d.store.readBackup(backup), { passphrase: PASS });
  w.eq('the backup is from before it', bought(), []);
  release();
  await checking;
  w.eq('the check that was under way leaves nothing behind', (await d.disk()).rows.sync.filter((r) => r.id === 'gmail'), []);
  await google.syncNow();
  w.eq('the next one brings the purchase back', [google.status().alertProblem ?? null, bought()], [null, [-725]]);
});
