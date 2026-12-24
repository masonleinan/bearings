// When another device has a newer Bearings: this one says so and changes nothing until it's updated.
// The newer one is made up here. It seals its records with the same key, and says a higher format.

import { check, plain, answer, PASS, Server } from './kit.js';
import * as cx from '../js/crypto.js';
import * as keys from '../js/keys.js';
import { FORMAT } from '../js/format.js';

const NEXT = FORMAT + 1;
const copy = (v) => JSON.parse(JSON.stringify(v));
const NEWER = 'made by a newer Bearings';
const FIRST = 'has a newer Bearings';

const quiet = (d) => new Promise((resolve) => {
  const look = () => { if (!d.sync.status().busy) resolve(); };
  d.sync.subscribe(look);
  look();
});

const keyOf = async (d) => cx.unwrap((await d.db.get('vault', 'vault')).byRecovery, await cx.secretKey(cx.parseRecovery(d.recovery), 'recovery'));

// What a newer Bearings on another device sends.
async function newerSends(w, key, recs) {
  const list = [];
  for (const [s, rec] of recs) list.push({ s, ...(await cx.seal(key, s, rec)) });
  w.server.db.putRecords(list);
}

// Everything that changes something is turned away, and leaves the disk as it was.
async function readsOnly(w, d) {
  const [had, disk] = [d.all(), (await d.disk()).rows];
  const said = [];
  for (const [name, work] of Object.entries({
    'a new task': () => d.store.save('tasks', { id: 'new', title: 'New' }),
    'several at once': () => d.store.saveMany('tasks', [{ id: 'new', title: 'New' }]),
    'a setting': () => d.store.saveSettings({ checkIn: 301 }),
    'deleting one': () => d.store.remove('tasks', 't1'),
    'a new passphrase': () => d.store.changePassphrase(PASS, 'another invented test phrase'),
    'a new recovery key': () => d.store.newRecoveryKey(PASS),
    'a link code': () => d.sync.makeLinkCode(),
  })) said.push([name, await Promise.resolve().then(work).then(() => 'it went through', (err) => (err.plain ? err.message.includes(FIRST) : String(err)))]);
  w.eq('nothing can be changed, and it says why', said.filter(([, x]) => x !== true), []);
  w.eq('nothing did change', [d.all(), copy(Object.fromEntries(Object.entries((await d.disk()).rows).filter(([s]) => s !== 'sync')))], [had, copy(Object.fromEntries(Object.entries(disk).filter(([s]) => s !== 'sync')))]);
}

check('settings from a newer version stop this one before it takes anything in, and what waits stays', async (w) => {
  const d = await w.ready('d', { sync: true });
  await d.store.save('tasks', { id: 't1', title: 'As it was' });
  await d.syncs();
  const key = await keyOf(d);
  d.net.down = true;
  await d.store.save('tasks', { id: 't2', title: 'Made with no connection' });
  await d.sync.syncNow();
  const had = d.all();
  const settings = { ...copy(d.state.settings), checkIn: 333, updatedAt: Date.now() + 1000 };
  await newerSends(w, key, [['tasks', { id: 't1', title: 'Saved in a new way', updatedAt: Date.now() + 1000 }], ['settings', { ...settings, format: NEXT }]]);
  const server = w.server.dump();
  d.net.down = false;
  await d.syncs();
  w.eq('it knows', d.store.behind(), true);
  w.eq('it took nothing in', d.all(), had);
  w.eq('it sent nothing', w.server.dump().records, server.records);
  w.eq('what waits is still on the list', Object.keys((await d.db.get('sync', 'state')).dirty), ['tasks:t2']);
  w.ok('Settings says so', d.sync.describe().startsWith('Paused.') && d.sync.describe().includes(FIRST), d.sync.describe());
  await readsOnly(w, d);
  await d.reopen();
  w.server.log.length = 0;
  await d.unlock();
  await quiet(d);
  w.eq('it still knows after starting again, before asking the server', [d.store.behind(), w.server.asked('pull').length], [true, 0]);
  // As after the update: a version that knows this format.
  const backup = await d.store.makeBackup();
  w.eq('a backup can still be made', backup.data.tasks.length, 2);
  await d.reopen();
  await d.tamper((rows) => { rows.sync.find((r) => r.id === 'state').format = FORMAT; });
  w.server.db.putRecords([{ s: 'settings', ...(await cx.seal(key, 'settings', settings)) }]);
  await d.open();
  await d.unlock();
  await quiet(d);
  await d.syncs();
  w.eq('once updated, it takes in the rest and sends what waited', [d.store.behind(), d.state.tasks.map((t) => t.title).sort(), w.server.rows().some((r) => r.id === 't2')], [false, ['Made with no connection', 'Saved in a new way'], true]);
});

check('a sync server that counts formats stops an older device from sending, and one that does not is fine', async (w) => {
  const d = await w.ready('d', { sync: true });
  const live = w.server.asked('push').length;
  w.eq('it says which one it knows', [live > 0, w.server.asked('push').every((r) => r.body.format === FORMAT), w.server.asked('pull').every((r) => r.body.format === FORMAT)], [true, true, true]);
  await d.syncs();
  // Raised between its look and its push.
  w.server.fault = (route, body, go) => {
    if (route === 'push') w.server.db.setMeta('format', NEXT);
    return go();
  };
  const before = w.server.rows().length;
  await d.store.save('tasks', { id: 't1', title: 'Too late' });
  await d.sync.syncNow();
  w.server.fault = null;
  w.eq('nothing was taken, and it knows', [w.server.rows().length, d.store.behind(), Object.keys((await d.db.get('sync', 'state')).dirty)], [before, true, ['tasks:t1']]);
  await readsOnly(w, d);

  const e = await w.device('e');
  const code = e.cx.newLinkCode();
  const sealed = await e.cx.sealLink(e.cx.parseLinkCode(code), await d.store.vaultForLink());
  await w.server.handle('link', JSON.stringify({ token: await d.store.syncToken(), ...sealed }));
  await w.refuses('linking an older device', e.sync.linkThisDevice(code, { recovery: d.recovery }), NEWER);
  w.eq('nothing was saved there', [e.status, (await e.disk()).rows.vault], ['setup', []]);
});

check('a wrong format number from the server stops nothing for good', async (w) => {
  const d = await w.ready('d', { sync: true });
  await d.syncs();
  const wrong = (n) => async (route, body, go) => {
    const res = await go();
    if (route !== 'pull') return res;
    return answer(200, { ...(await res.json()), format: n });
  };
  w.server.fault = wrong(7);
  await d.sync.syncNow();
  w.eq('it believes the server for now', d.store.behind(), true);
  await w.refuses('a new task', d.store.save('tasks', { id: 't1', title: 'New' }), FIRST);
  await d.sync.syncNow();
  w.eq('and goes on asking', d.store.behind(), true);
  w.server.fault = null;
  await d.sync.syncNow();
  w.eq('until the server says something else', [d.store.behind(), d.sync.status().problem], [false, null]);
  await d.store.save('tasks', { id: 't1', title: 'New' });
  await d.syncs();
  w.ok('then it sends again', w.server.rows().some((r) => r.id === 't1'));

  w.server.fault = wrong(7);
  await d.sync.syncNow();
  await d.sync.turnOff();
  w.eq('nor does it count with sync off', d.store.behind(), false);
  await d.reopen();
  w.server.fault = null;
  await d.unlock();
  w.eq('nor after starting again', d.store.behind(), false);
  await d.sync.turnOn();
  w.eq('and sync can be turned on again', [(await d.syncs()).on, d.store.behind()], [true, false]);
});

check('with a server that does not count formats, settings that come last stop it before it sends anything', async (w) => {
  w.server = await Server.start({ from: '../was/' });
  const d = await w.ready('d', { sync: true });
  await d.store.save('tasks', { id: 't0', title: 'As it was' });
  await d.syncs();
  const key = await keyOf(d);
  d.net.down = true;
  await d.store.save('tasks', { id: 'mine', title: 'Made with no connection' });
  await d.store.save('tasks', { ...copy(d.state.tasks.find((t) => t.id === 't0')), title: 'Changed with no connection' });
  const later = Date.now() + 1000;
  await newerSends(w, key, Array.from({ length: 700 }, (_, i) => ['tasks', { id: `t${i}`, title: 'Saved in a new way', updatedAt: later }]));
  await newerSends(w, key, [['settings', { ...copy(d.state.settings), updatedAt: later, format: NEXT }]]);
  const server = w.server.dump();
  d.net.down = false;
  // Closed after the first page, so it knows nothing yet when it's opened again.
  let n = 0;
  d.server = { handle: (route, text) => { if (++n > 1) throw new TypeError('Failed to fetch'); return w.server.handle(route, text); } };
  await d.sync.syncNow();
  w.eq('cut off after a page, it has sent nothing', [d.store.behind(), w.server.dump().records], [false, server.records]);
  d.server = w.server;
  await d.reopen();
  await d.unlock();
  await quiet(d);
  await d.syncs();
  w.eq('it knows, and still has sent nothing', [d.store.behind(), w.server.dump().records], [true, server.records]);
  const sealed = new Map(w.server.rows().map((r) => [r.id, r.ct]));
  const here = (await d.disk()).rows.tasks.filter((r) => r.id !== 'mine');
  w.eq('what it took in is as the newer one sealed it', here.filter((r) => r.ct !== sealed.get(r.id)), []);
  w.eq('what waits is still on the list', Object.keys((await d.db.get('sync', 'state')).dirty), ['tasks:mine']);
  await readsOnly(w, d);

  // Nothing newer in the settings: then all of it comes.
  const e = await w.ready('e', { server: await Server.start({ from: '../was/' }), sync: true });
  const theirs = await keyOf(e);
  const list = [];
  for (let i = 0; i < 700; i++) list.push({ s: 'tasks', ...(await cx.seal(theirs, 'tasks', { id: `t${i}`, title: 'An ordinary one', updatedAt: later })) });
  e.server.db.putRecords(list);
  await e.syncs();
  w.eq('otherwise all of it comes', [e.state.tasks.length, e.sync.status().problem], [700, null]);
});

check('settings that cannot be opened stop the sending, since they could say so', async (w) => {
  const d = await w.ready('d', { sync: true });
  await d.syncs();
  await d.reopen();
  await d.tamper((rows) => { rows.settings[0].ct = `AAAA${rows.settings[0].ct.slice(4)}`; });
  const row = w.server.db.records.get('settings:settings');
  row.ct = `AAAA${row.ct.slice(4)}`;
  await d.open();
  await d.unlock();
  await quiet(d);
  w.eq('they are damaged', d.store.damagedKeys(), ['settings:settings']);
  await d.store.save('tasks', { id: 't1', title: 'Made meanwhile' });
  await d.syncs();
  w.eq('it waits', [w.server.rows().some((r) => r.id === 't1'), d.sync.status().waiting > 0], [false, true]);
  await d.store.dropDamaged();
  await d.syncs();
  w.eq('and goes once they are mended', [w.server.rows().some((r) => r.id === 't1'), d.sync.status().waiting], [true, 0]);
});

check('a tab with a newer version makes the older one in another tab stop saving', async (w) => {
  const d = await w.ready('d', { sync: true });
  await d.syncs();
  await d.store.save('tasks', { id: 't1', title: 'As it was' });
  const tab = await d.tab('second tab');
  await tab.unlock();
  tab.frame.contentWindow.BroadcastChannel.prototype.postMessage = () => {}; // the older one hears nothing
  const key = await keyOf(d);
  await tab.db.put('settings', await cx.seal(key, 'settings', { ...copy(tab.state.settings), format: NEXT }));
  await w.refuses('a setting', d.store.saveSettings({ checkIn: 301 }), FIRST);
  w.eq('it knows from then on', [d.store.behind(), d.state.settings.format, d.state.settings.checkIn], [true, NEXT, 360]);
  await readsOnly(w, d);
});

check('backups and link codes from a newer version are refused in those words, and change nothing', async (w) => {
  const d = await w.ready('d');
  await d.store.save('tasks', { id: 't1', title: 'As it was' });
  const text = JSON.stringify(await d.store.makeBackup());
  const key = await keyOf(d);
  const newerSettings = await cx.seal(key, 'settings', { ...copy(d.state.settings), format: NEXT });
  const disk = await d.disk();
  for (const [name, edit] of Object.entries({
    'a higher number': (b) => { b.version = 2; },
    'a kind it does not know': (b) => { b.data.kites = []; },
    'a kind with a number in its name': (b) => { b.data.kites2 = [{ id: 'k1', iv: 'AAAA', ct: 'AAAA' }]; },
    'a kind kept in another shape': (b) => { b.data['paper-kites'] = { list: [] }; },
    'keys kept another way': (b) => { b.vault.version = 2; },
    'a passphrase worked out another way': (b) => { b.vault.kdf.name = 'Something-else'; },
    'a higher format in the settings': (b) => { b.data.settings = [newerSettings]; },
  })) {
    const b = JSON.parse(text);
    edit(b);
    await w.refuses(name, async () => d.store.restoreBackup(d.store.readBackup(JSON.stringify(b)), { recovery: d.recovery }), NEWER);
  }
  w.eq('nothing changed', await d.disk(), disk);

  const e = await w.device('e');
  const vault = await d.store.vaultForLink();
  const none = async () => ({ records: [], sync: null });
  await w.refuses('keys kept another way, in a link code', e.store.linkFrom({ ...vault, version: 2 }, { recovery: d.recovery }, none), NEWER);
  await w.refuses('settings with a higher format, on the server', e.store.linkFrom(vault, { recovery: d.recovery }, async () => ({ records: [{ s: 'settings', ...newerSettings }], sync: null })), NEWER);
  w.eq('and nothing was saved there', [e.status, (await e.disk()).rows.vault], ['setup', []]);
});

check('a damaged secret for record ids replaces nothing, and keeps nobody out', async (w) => {
  const a = await w.ready('a', { sync: true });
  await a.store.save('tasks', { id: 't1', title: 'In the backup' });
  await a.syncs();
  const key = await keyOf(a);
  const ids = await cx.sealSecret(key, 'record-ids', await cx.recordIdSecret(await cx.newMasterKey()));
  ids.ct = `${ids.ct.slice(0, 5)}${ids.ct[5] === 'A' ? 'B' : 'A'}${ids.ct.slice(6)}`;
  const b = await w.ready('b');
  await b.store.save('tasks', { id: 'mine', title: 'Still here' });
  const disk = await b.disk();
  const backup = copy(await a.store.makeBackup());
  backup.vault.ids = ids;
  for (const secret of [{ passphrase: PASS }, { recovery: a.recovery }]) {
    await w.refuses(`a backup, with the ${Object.keys(secret)}`, async () => b.store.restoreBackup(b.store.readBackup(JSON.stringify(backup)), secret), 'This backup is damaged');
  }
  w.eq('nothing here changed', [await b.disk(), b.state.tasks.map((t) => t.title)], [disk, ['Still here']]);
  const c = await w.device('c');
  await w.refuses('a link code', c.store.linkFrom({ ...(await a.store.vaultForLink()), ids }, { recovery: a.recovery }, async () => ({ records: [], sync: [] })), 'Make a new code');
  w.eq('nothing was saved there', [c.status, (await c.disk()).rows.vault], ['setup', []]);

  // Damaged on this device's own disk.
  await a.reopen();
  await a.tamper((rows) => { rows.vault[0].ids = ids; });
  await a.open();
  await a.unlock();
  w.eq('it still opens', [a.status, a.state.tasks.map((t) => t.title)], ['open', ['In the backup']]);
  await w.refuses('what needs that secret', a.store.stableId('task', 'x'), 'is damaged');
  const d = await w.device('d');
  await d.store.restoreBackup(d.store.readBackup(JSON.stringify(await a.store.makeBackup())), { recovery: a.recovery });
  w.eq('and a backup made then can be restored', d.state.tasks.map((t) => t.title), ['In the backup']);
});

check('what a later version adds to the wrapped keys is carried along', async (w) => {
  const a = await w.ready('a', { sync: true });
  await a.syncs();
  const key = await keyOf(a);
  const id = await a.store.stableId('task', 'same purchase');
  // The record id secret of a master key from before, and a key pair for the recovery key.
  const before = await cx.newMasterKey();
  const ids = await cx.sealSecret(key, 'record-ids', await cx.recordIdSecret(before));
  const pair = { pub: 'cHVi', priv: { iv: 'aXY=', key: 'cHJpdg==' } };
  await a.reopen();
  await a.tamper((rows) => { Object.assign(rows.vault[0], { ids, pair }); });
  await a.open();
  await a.unlock();
  const now = await a.store.stableId('task', 'same purchase');
  w.ok('ids are made with the secret that was kept', now !== id);
  await a.syncs();
  const b = await w.linked(a, 'b');
  const kept = async (d) => { const v = await d.db.get('vault', 'vault'); return [v.ids, v.pair]; };
  w.eq('a linked device has both, and makes the same ids', [await kept(b), await b.store.stableId('task', 'same purchase')], [[ids, pair], now]);
  const c = await w.device('c');
  await c.store.restoreBackup(c.store.readBackup(JSON.stringify(await a.store.makeBackup())), { recovery: a.recovery });
  w.eq('so has a restored one', [await kept(c), await c.store.stableId('task', 'same purchase')], [[ids, pair], now]);
  await a.store.changePassphrase(PASS, 'another invented test phrase');
  w.eq('they stay through a new passphrase', await kept(a), [ids, pair]);
  await (await a.store.newRecoveryKey('another invented test phrase')).use();
  w.eq('a new recovery key ends the pair, which only the old one opens', await kept(a), [ids, undefined]);
  w.eq('the others hear that too', plain(keys.toShare(await a.db.get('vault', 'vault')).recovery.pair), plain(undefined));
});
