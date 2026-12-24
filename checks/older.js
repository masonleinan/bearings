// Older versions: this one has to open everything they left behind, and get along with a device that
// hasn't updated yet.
//
// checks/examples holds what each version's backups, storage and sync server really looked like,
// made by that version's own code (example.js). They're never changed: a version that can't open one
// can't open somebody's real one either.

import { check, PASS, plain, Server, World } from './kit.js';
import { change, fill } from './sample.js';

// Every file in checks/examples. Before a version goes live, its own is made (python tools/check.py
// --example) and added here.
// shortCodes: its link codes had 10 characters, which later versions turn away on purpose.
const EXAMPLES = [
  { version: 37, shortCodes: true },
  { version: 38 },
];

const NOW = '../'; // the version being checked
const WAS = '../was/'; // the version that's live
const OTHER = 'a third throwaway phrase here';

const read = async (path) => {
  const res = await fetch(new URL(path, location.href));
  return res.ok ? res.text() : null;
};
const versionOf = async (app) => Number(/bearings-v(\d+)/.exec(await read(`${app}sw.js`))[1]);

const texts = new Map();
// A copy of its own each time, so one check can't change what the next one sees.
async function example(version) {
  if (!texts.has(version)) texts.set(version, read(`examples/v${version}.json`));
  return JSON.parse(await texts.get(version));
}

// The same check for every example.
const each = (name, work) => EXAMPLES.forEach((x) => check(`version ${x.version}: ${name}`, async (w) => work(w, await example(x.version), x)));

/* ---------- Comparing ---------- */

const copy = (v) => JSON.parse(JSON.stringify(v));

// What this version's settings start as.
let starting = null;
const starts = () => {
  starting ||= (async () => {
    const w = await World.start('what settings start as');
    try {
      return copy((await w.device('blank', { sync: false })).state.settings);
    } finally {
      await w.finish();
    }
  })();
  return starting;
};

// got and want: { store: { id: record } }, from d.all(). It says only what differs, field by field.
// A newer version may have a setting the older one didn't know, still at the value it starts as, or
// a whole kind of record with none in it. Nothing else may differ. either: the two came from
// different versions, so it can be on either side.
async function holds(w, name, got, want, { either = false } = {}) {
  const start = await starts();
  const isStart = (f, v) => f in start && plain(v) === plain(start[f]);
  const diffs = [];
  let n = 0;
  for (const s of new Set([...Object.keys(got), ...Object.keys(want)])) {
    const [mine, theirs] = [got[s] || {}, want[s] || {}];
    for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const [a, b] = [mine[id], theirs[id]];
      n++;
      if (!a || !b) {
        diffs.push(`${s}:${id} is ${a ? 'extra' : 'missing'}`);
        continue;
      }
      for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (plain(a[f]) === plain(b[f])) continue;
        if (s === 'settings' && !(f in b) && isStart(f, a[f])) continue;
        if (s === 'settings' && either && !(f in a) && isStart(f, b[f])) continue;
        diffs.push(`${s}:${id} ${f}: ${plain(a[f])}, not ${plain(b[f])}`);
      }
    }
  }
  w.ok(`${name}: there is something to compare`, n > 50, `${n} records`);
  return w.eq(name, diffs, []);
}

// What a device should hold after change(): what it held, with the changed records in place of the
// old ones. Only the times of saving come from the app, and those have to be later than before.
function changed(w, had, given, setting, now) {
  const want = copy(had);
  for (const [s, list] of Object.entries(given)) {
    for (const r of list) {
      const saved = now[s][r.id] || {};
      w.ok(`${s}:${r.id} counts as changed later`, saved.updatedAt > (had[s][r.id]?.updatedAt || 0));
      want[s][r.id] = { ...copy(r), updatedAt: saved.updatedAt, createdAt: r.createdAt || saved.updatedAt };
    }
  }
  const { updatedAt, at } = now.settings.settings;
  const before = had.settings.settings;
  want.settings.settings = { ...before, ...setting, updatedAt, at: { ...before.at, ...Object.fromEntries(Object.keys(setting).map((k) => [k, at[k]])) } };
  w.ok('the setting counts as changed later', Object.keys(setting).every((k) => at[k] > (before.at?.[k] || 0)));
  return want;
}

// Changes something of every kind, then locks and closes: all of it has to be there again, opened once
// with the recovery key and once with the passphrase.
async function staysPut(w, d, { recovery, passphrase }) {
  const had = d.all();
  const setting = { checkIn: 401 };
  const want = changed(w, had, await change(d, 'later', setting), setting, d.all());
  await d.store.flushWrites();
  d.store.lock();
  w.eq('locked, it shows nothing', d.state.life.length, 0);
  await d.store.unlockWithRecovery(recovery);
  await holds(w, 'after changes and locking', d.all(), want);
  await d.reopen();
  await d.unlock(passphrase);
  await holds(w, 'after changes and starting again', d.all(), want);
  w.eq('nothing is damaged', d.store.damagedKeys(), []);
}

/* ---------- Using an example ---------- */

const restore = (d, backup, secret) => d.store.restoreBackup(d.store.readBackup(JSON.stringify(backup)), secret);

// The sync server as it was. minutes: how long after the link code was made it is now.
async function serverThen(ex, minutes = null) {
  const s = await Server.start();
  s.load(ex.server);
  if (minutes !== null) s.off = ex.server.at + minutes * 60000 - Date.now();
  return s;
}

// The two devices as that version left them, updated to this one. The phone has changes waiting.
async function devicesThen(w, ex) {
  w.server = await serverThen(ex);
  const laptop = await w.device('laptop', { disk: ex.settled });
  const phone = await w.device('phone', { disk: ex.waiting.disk });
  return { laptop, phone };
}

const working = { on: true, waiting: 0, problem: null, keysWaiting: false };
const syncing = ({ on, waiting, problem, keysWaiting }) => ({ on, waiting, problem, keysWaiting });

/* ---------- Every example ---------- */

check('the version that is live has an example, and every example is checked', async (w) => {
  const live = await versionOf(WAS);
  const mine = await versionOf(NOW);
  const listed = EXAMPLES.map((x) => x.version);
  w.ok(`version ${live} is live, so it needs an example`, listed.includes(live), listed.join(', '));
  const there = [];
  for (let v = listed[0]; v <= Math.max(live, mine); v++) if (await read(`examples/v${v}.json`)) there.push(v);
  w.eq('the files in checks/examples are the ones listed', there, listed);
  for (const v of listed) {
    const ex = await example(v);
    w.eq(`v${v}.json is of version ${v}`, ex.version, v);
    w.ok(`v${v}.json has something of every kind`, Object.values(ex.early.holds).every((s) => Object.keys(s).length), Object.entries(ex.early.holds).map(([s, r]) => `${s} ${Object.keys(r).length}`).join(', '));
  }
});

each('its backups open with the passphrase of the day', async (w, ex) => {
  const used = await w.ready('used', { pass: OTHER });
  await used.store.save('tasks', { id: 'mine', title: 'Here before the backup' });
  await restore(used, ex.early.backup, { passphrase: ex.early.passphrase });
  w.eq('it opens', used.status, 'open');
  await holds(w, 'the early backup', used.all(), ex.early.holds);
  await used.reopen();
  await used.unlock(ex.early.passphrase);
  await holds(w, 'the early backup, after starting again', used.all(), ex.early.holds);

  const blank = await w.device('blank');
  await restore(blank, ex.later.backup, { passphrase: ex.later.passphrase });
  await holds(w, 'the later backup, on a new device', blank.all(), ex.later.holds);
  w.eq('sync is off after a restore', blank.sync.status().on, false);
  await staysPut(w, blank, ex.later);
});

each('its backups open with the recovery key of the day', async (w, ex) => {
  for (const k of ['early', 'later']) {
    const d = await w.device(k);
    await restore(d, ex[k].backup, { recovery: ex[k].recovery });
    await holds(w, `the ${k} backup`, d.all(), ex[k].holds);
    await d.reopen();
    await d.store.unlockWithRecovery(ex[k].recovery);
    await holds(w, `the ${k} backup, after starting again`, d.all(), ex[k].holds);
  }
});

each('its backups turn away any other passphrase or recovery key', async (w, ex) => {
  const d = await w.ready();
  await d.store.save('tasks', { id: 'mine', title: 'Still here' });
  const had = [d.all(), await d.disk()];
  const no = "doesn't open this backup";
  await w.refuses('made-up words', restore(d, ex.later.backup, { passphrase: OTHER }), no);
  await w.refuses('the early backup, the later passphrase', restore(d, ex.early.backup, { passphrase: ex.later.passphrase }), no);
  await w.refuses('the later backup, the early passphrase', restore(d, ex.later.backup, { passphrase: ex.early.passphrase }), no);
  await w.refuses('the early backup, the later recovery key', restore(d, ex.early.backup, { recovery: ex.later.recovery }), no);
  await w.refuses('the later backup, the early recovery key', restore(d, ex.later.backup, { recovery: ex.early.recovery }), no);
  w.eq('nothing here changed', [d.all(), await d.disk()], had);
});

each('its storage opens in place, as after an update', async (w, ex) => {
  const { laptop } = await devicesThen(w, ex);
  w.eq('it starts locked', laptop.status, 'locked');
  await w.refuses('the passphrase from before it was changed', laptop.unlock(ex.early.passphrase), "didn't work");
  await w.refuses('the recovery key from before it was changed', laptop.store.unlockWithRecovery(ex.early.recovery), "didn't work");
  await laptop.unlock(ex.later.passphrase);
  await holds(w, 'with the passphrase', laptop.all(), ex.later.holds);
  await laptop.reopen();
  await laptop.store.unlockWithRecovery(ex.later.recovery);
  await holds(w, 'with the recovery key', laptop.all(), ex.later.holds);
  await staysPut(w, laptop, ex.later);
});

each('sync carries on after the update, and what was waiting goes out', async (w, ex) => {
  const { laptop, phone } = await devicesThen(w, ex);
  const waiting = Object.keys(ex.waiting.disk.rows.sync.find((r) => r.id === 'state').dirty).length;
  w.eq('the phone knows what is waiting', [phone.sync.status().on, phone.sync.status().waiting], [true, waiting]);
  phone.net.down = true;
  await phone.unlock(ex.later.passphrase);
  await holds(w, 'the phone, before it can send', phone.all(), ex.waiting.holds);
  phone.net.down = false;
  w.eq('the phone sends it all', syncing(await phone.syncs()), working);
  await laptop.unlock(ex.later.passphrase);
  w.eq('the laptop is on', syncing(await laptop.syncs()), working);
  await holds(w, 'the laptop gets it', laptop.all(), ex.waiting.holds);
  await holds(w, 'the phone still has it', phone.all(), ex.waiting.holds);

  const had = laptop.all();
  const setting = { checkIn: 402 };
  const want = changed(w, had, await change(laptop, 'later', setting), setting, laptop.all());
  await laptop.syncs();
  await phone.syncs();
  await holds(w, 'a change goes the other way too', phone.all(), want);
});

each('a new passphrase and recovery key still reach the other device', async (w, ex) => {
  const { laptop, phone } = await devicesThen(w, ex);
  await laptop.unlock(ex.later.passphrase);
  await laptop.syncs();
  await laptop.store.changePassphrase(ex.later.passphrase, OTHER);
  const made = await laptop.store.newRecoveryKey(OTHER);
  await made.use();
  w.eq('they went out', syncing(await laptop.syncs()), working);
  w.eq('the phone is still locked', phone.status, 'locked');
  await phone.sync.lookForKeys();
  await w.refuses('the old passphrase on the phone', phone.unlock(ex.later.passphrase), "didn't work");
  await w.refuses('the old recovery key on the phone', phone.store.unlockWithRecovery(ex.later.recovery), "didn't work");
  await phone.unlock(OTHER);
  await holds(w, 'the new passphrase opens the phone', phone.all(), ex.waiting.holds);
  phone.store.lock();
  await phone.store.unlockWithRecovery(made.code);
  await holds(w, 'the new recovery key opens the phone', phone.all(), ex.waiting.holds);
});

each('its sync server takes a new device', async (w, ex, { shortCodes }) => {
  const secrets = { passphrase: ex.later.passphrase, recovery: ex.later.recovery };
  for (const [kind, secret] of Object.entries(secrets)) {
    const server = await serverThen(ex, 9);
    const fresh = await w.device(`new by ${kind}`, { server });
    let { code } = ex.server;
    if (shortCodes) {
      // Its own codes are too short to be safe, so the other device has to be updated first.
      await w.refuses('a short code', fresh.sync.linkThisDevice(code, { [kind]: secret }), 'reload Bearings there first');
      const laptop = await w.device(`laptop for ${kind}`, { server, disk: ex.settled });
      await laptop.unlock(ex.later.passphrase);
      code = await laptop.sync.makeLinkCode();
    }
    await fresh.sync.linkThisDevice(code, { [kind]: secret });
    await holds(w, `linked with the ${kind}`, fresh.all(), ex.later.holds);
    w.eq(`linked with the ${kind}, sync is on`, syncing(await fresh.syncs()), working);
    const again = await w.device(`late by ${kind}`, { server });
    await w.refuses('a code that was used', again.sync.linkThisDevice(code, { [kind]: secret }), 'already been used');
  }
  if (shortCodes) return;
  const late = await w.device('too late', { server: await serverThen(ex, 11) });
  await w.refuses('a code from 11 minutes ago', late.sync.linkThisDevice(ex.server.code, { passphrase: ex.later.passphrase }), 'run out');
});

/* ---------- From before there were examples ---------- */

// Kinds of record that came later. Backups and storage from before them don't have them.
const LATER_KINDS = ['accounts', 'transactions', 'moneyCats', 'moneyRules', 'moneyPlans', 'life'];

each('a backup from before money and Magnetism, and before changes had times, opens', async (w, ex) => {
  const d = await w.device('d');
  const { backup, holds: held, passphrase } = ex.early;
  const old = copy(backup);
  const want = copy(held);
  for (const s of LATER_KINDS) {
    delete old.data[s];
    want[s] = {};
  }
  delete old.vault.passAt;
  delete old.vault.recAt;
  // Settings didn't say when each was changed either. They're sealed, so they're opened and sealed again.
  const { cx } = d;
  const key = await cx.unwrap(old.vault.byPass, await cx.passphraseKey(passphrase, cx.fromB64(old.vault.kdf.salt), old.vault.kdf.rounds));
  const { at, ...settings } = await cx.open(key, 'settings', old.data.settings[0]);
  w.ok('the settings had times to leave out', Object.keys(at).length > 5);
  old.data.settings = [await cx.seal(key, 'settings', settings)];
  delete want.settings.settings.at;

  await restore(d, old, { passphrase });
  await holds(w, 'restored', d.all(), want);
  w.eq('it has no times for its keys', d.store.keyTimes(), {});
  await staysPut(w, d, ex.early);

  // It can go on to change its passphrase and sync.
  await d.store.changePassphrase(passphrase, OTHER);
  await d.sync.turnOn();
  w.eq('sync works', syncing(await d.syncs()), working);
  const second = await w.linked(d, 'second', { pass: OTHER });
  w.eq('a second device has the same', second.all(), d.all());
});

each('storage from before money and Magnetism gets what it missed', async (w, ex) => {
  const bare = copy(ex.settled);
  const [state] = bare.rows.sync;
  for (const s of LATER_KINDS) delete bare.rows[s];
  const { news, passAt, recAt, ...vault } = bare.rows.vault[0];
  const { id, on, cursor, epoch, dirty, lastOk, problem, problemAt } = state;
  const devices = {
    // Before sync remembered that it passed something over, and before keys were shared.
    'one that never kept track': { version: 3, rows: { ...bare.rows, vault: [vault], sync: [{ id, on, cursor, epoch, dirty, lastOk, problem, problemAt }] } },
    // It passed over records of kinds it didn't know, and noted which ones it knew.
    'one that kept track': { version: 6, rows: { ...bare.rows, sync: [{ ...state, behind: 'categories,tasks,events,settings' }] } },
  };
  for (const [name, disk] of Object.entries(devices)) {
    const d = await w.device(name, { disk, server: await serverThen(ex) });
    d.net.down = true;
    await d.unlock(ex.later.passphrase);
    w.eq(`${name}: what it had is there`, [d.all().tasks, d.all().events], [ex.later.holds.tasks, ex.later.holds.events]);
    w.eq(`${name}: the rest is empty`, LATER_KINDS.map((s) => d.state[s].length), LATER_KINDS.map(() => 0));
    d.net.down = false;
    w.eq(`${name}: sync works`, syncing(await d.syncs()), working);
    await holds(w, `${name}: everything arrives`, d.all(), ex.later.holds);
    await d.reopen();
    await d.store.unlockWithRecovery(ex.later.recovery);
    await holds(w, `${name}: it stays`, d.all(), ex.later.holds);
  }
});

/* ---------- Two versions at once ---------- */

// Two devices and a server, each on a version of its own: linked, changed apart, given new keys and
// linked the other way round.
async function together(w, { one: oneApp, two: twoApp, server }) {
  w.server = await Server.start({ from: server });
  const either = { either: true };
  const one = await w.ready('one', { app: oneApp });
  await fill(one);
  // What a version after both of them might add. Neither knows it, so neither may lose it.
  await one.store.save('life', { id: 'later-kind', kind: 'a kind from later on', parts: [{ n: 1 }, null], note: '' });
  await one.store.saveSettings({ laterSetting: { on: true, list: [3, 1, 2] } });
  await one.sync.turnOn();
  w.eq('the first sync', syncing(await one.syncs()), working);
  // Its clock is a little ahead, so which change is the later one is never a tie.
  const two = await w.linked(one, 'two', { app: twoApp, off: 1000 });
  await holds(w, 'the linked device has it all', two.all(), one.all(), either);

  // Both change things with no connection, one task on both.
  const had = one.all();
  one.net.down = true;
  two.net.down = true;
  const [first, second] = [{ lockAfter: 60 }, { overlapWarnings: true }];
  let want = changed(w, had, await change(one, 'one', first), first, one.all());
  const theirs = await change(two, 'two', second, 2);
  const [both] = theirs.tasks.slice(1);
  await one.store.save('tasks', { ...one.state.tasks.find((t) => t.id === both.id), title: 'Changed here first' });
  await two.store.save('tasks', { ...two.state.tasks.find((t) => t.id === both.id), title: 'Changed here last', minutes: 25 });
  theirs.tasks[1] = { ...both, title: 'Changed here last', minutes: 25 };
  want = changed(w, want, theirs, second, two.all());
  one.net.down = false;
  two.net.down = false;
  await one.syncs();
  await two.syncs();
  await one.syncs();
  await holds(w, 'one has the changes of both', one.all(), want, either);
  await holds(w, 'two has the changes of both', two.all(), want, either);
  w.eq('nothing is left to send', [syncing(one.sync.status()), syncing(two.sync.status())], [working, working]);

  // A passphrase from one, then a recovery key from two, each reaching the other while it's locked.
  two.store.lock();
  await one.store.changePassphrase(PASS, OTHER);
  await one.syncs();
  await two.sync.lookForKeys();
  await w.refuses('the old passphrase on two', two.unlock(PASS), "didn't work");
  await two.unlock(OTHER);
  await one.reopen();
  const made = await two.store.newRecoveryKey(OTHER);
  await made.use();
  await two.syncs();
  await one.sync.lookForKeys();
  await w.refuses('the old recovery key on one', one.store.unlockWithRecovery(one.recovery), "didn't work");
  await one.store.unlockWithRecovery(made.code);
  await holds(w, 'one opens with the key made on two', one.all(), want, either);

  const three = await w.linked(two, 'three', { app: oneApp, pass: OTHER });
  await holds(w, 'a device linked from two has it all', three.all(), want, either);
  await three.reopen();
  await three.store.unlockWithRecovery(made.code);
  await holds(w, 'and still has it after starting again', three.all(), want, either);
}

check('a device on this version and one on the live version share everything, set up on this one', (w) => together(w, { one: NOW, two: WAS, server: NOW }));
check('a device on the live version and one on this version share everything, set up on the live one', (w) => together(w, { one: WAS, two: NOW, server: NOW }));
check("this version works with the live version's sync server", (w) => together(w, { one: NOW, two: NOW, server: WAS }));
check("the live version works with this version's sync server", (w) => together(w, { one: WAS, two: WAS, server: NOW }));

check('a backup made on this version opens on the live one, and the other way round', async (w) => {
  for (const [name, from, to] of [['this to live', NOW, WAS], ['live to this', WAS, NOW]]) {
    const maker = await w.ready(`${name}, maker`, { app: from });
    await fill(maker);
    const backup = await maker.store.makeBackup();
    for (const [kind, secret] of Object.entries({ passphrase: PASS, recovery: maker.recovery })) {
      const d = await w.device(`${name}, by ${kind}`, { app: to });
      await restore(d, backup, { [kind]: secret });
      await holds(w, `${name}, with the ${kind}`, d.all(), maker.all(), { either: true });
    }
  }
});
