// Older versions: this one has to open everything they left behind, and get along with a device that
// hasn't updated yet.
//
// checks/examples holds what each version's backups, storage and sync server really looked like,
// made by that version's own code (example.js). They're never changed: a version that can't open one
// can't open somebody's real one either.

import { check, PASS, plain, wait, Server, World } from './kit.js';
import { change, fill } from './sample.js';

// Every file in checks/examples. Before a version goes live, its own is made (python tools/check.py
// --example) and added here.
// shortCodes: its link codes had 10 characters, which later versions turn away on purpose.
const EXAMPLES = [
  { version: 37, shortCodes: true },
  { version: 38 },
  { version: 39 },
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
  // Settings from before each had a time of its own are given one with the first change, no later than
  // the record they were in.
  const dated = Object.keys(at).filter((k) => !(k in setting) && !(k in (before.at || {})));
  w.ok('no other setting counts as changed now', dated.every((k) => at[k] <= (before.updatedAt || 0)));
  want.settings.settings = { ...before, ...setting, updatedAt, at: { ...before.at, ...Object.fromEntries([...dated, ...Object.keys(setting)].map((k) => [k, at[k]])) } };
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

// Every name a record's parts are kept under. An id or a date as a name isn't one of them.
const fieldsOf = (v, out = new Set()) => {
  if (Array.isArray(v)) v.forEach((x) => fieldsOf(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (/^[a-z][a-zA-Z]*$/.test(k)) out.add(k);
      fieldsOf(x, out);
    }
  }
  return out;
};

let code = null;
const appCode = () => {
  code ||= (async () => {
    const files = /const SHELL = \[(.*?)\];/s.exec(await read(`${NOW}sw.js`))[1].match(/js\/[\w/]+\.js/g);
    return (await Promise.all(files.map((f) => read(`${NOW}${f}`)))).join('\n').replace(/^\s*\/\/.*$/gm, '');
  })();
  return code;
};

// Records opening isn't enough: under another name here, what's in them would still seem to be gone.
each('everything in its records still goes by the same name here', async (w, ex) => {
  const known = new Set((await appCode()).match(/[a-zA-Z]+/g));
  for (const [s, recs] of Object.entries(ex.later.holds)) {
    const fields = [...fieldsOf(Object.values(recs))];
    w.ok(`${s}: there is something to look for`, fields.length > 3, fields.join(', '));
    w.eq(s, fields.filter((f) => f !== 'changedBy' && !known.has(f)), []); // that one is the example's own
  }
});

check('Lock now reaches a tab that still has the live version open, and the other way round', async (w) => {
  const a = await w.ready('a');
  a.app = WAS;
  const old = await a.tab('the live version');
  a.app = NOW;
  for (const [from, to] of [[a, old], [old, a]]) {
    for (const d of [a, old]) if (d.status !== 'open') await d.unlock();
    // What app.js does when it hears it.
    const heard = new Promise((resolve) => { to.store.onLockElsewhere(() => { to.store.lock(); resolve('heard'); }); });
    from.store.lockEverywhere();
    w.eq(`from ${from.label || 'this version'}`, [await Promise.race([heard, wait(5000).then(() => 'nothing')]), to.status], ['heard', 'locked']);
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

check('settings give the same answer on this version and the live one, whichever syncs first', async (w) => {
  for (const [name, order, want] of [
    // The live version counts a setting nobody touched as changed along with any other. When it's the
    // first to see both, that can't be mended here; all devices still end up the same.
    ['this one first', ['now', 'was'], null],
    ['the live one first', ['was', 'now'], [300, 5]],
  ]) {
    w.server = await Server.start({ from: WAS });
    const now = await w.ready(`${name}, now`, { sync: true });
    const was = await w.linked(now, `${name}, was`, { app: WAS });
    await now.syncs();
    // As a Bearings set up on the live version has them: no times at all.
    for (const d of [now, was]) {
      d.net.down = true;
    }
    await now.store.saveSettings({ checkIn: 300 });
    was.clock.off = 60000;
    await was.store.saveSettings({ lockAfter: 5 });
    now.net.down = false;
    was.net.down = false;
    const both = { now, was };
    for (let i = 0; i < 3; i++) for (const d of order) await both[d].syncs();
    const got = [now, was].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]);
    w.eq(`${name}: the same on both`, got[0], got[1]);
    if (want) w.eq(`${name}: both changes stay`, got[0], want);
    w.eq(`${name}: nothing keeps going round`, [syncing(now.sync.status()), syncing(was.sync.status())], [working, working]);
  }
});

check('settings on two devices set up on the live version and then updated: only what was changed counts', async (w) => {
  const old = await w.ready('old', { app: WAS, sync: true });
  const other = await w.linked(old, 'other', { app: WAS });
  await old.syncs();
  const disks = [await old.disk(), await other.disk()];
  const open = async (name, disk) => {
    const d = await w.device(name, { disk });
    await d.store.unlockWithRecovery(old.recovery);
    d.net.down = true;
    return d;
  };
  const [a, b] = [await open('a', disks[0]), await open('b', disks[1])];
  await a.store.saveSettings({ checkIn: 300 });
  b.clock.off = 60000;
  await b.store.saveSettings({ lockAfter: 5 });
  a.net.down = false;
  b.net.down = false;
  for (const d of [a, b, a, b]) await d.syncs();
  w.eq('both changes stay, on both', [a, b].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]), [[300, 5], [300, 5]]);
});

/* ---------- What the live version left unsent ---------- */

const titled = (d) => Object.fromEntries(d.state.tasks.map((t) => [t.id, t.title]));
const sentIds = (server) => server.asked('push').flatMap((r) => r.body.records.map((x) => x.id)).sort();

// The live version writes a record first, and after it the note that it has to be sent. Here it ends in between.
const endsBeforeNoting = (d, task) => new Promise((resolve) => {
  const { IDBObjectStore } = d.frame.contentWindow;
  const { put } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.put = function ended(v) {
    if (this.name === 'sync') {
      d.close();
      resolve();
      return undefined;
    }
    return put.call(this, v);
  };
  d.store.save('tasks', task);
});

check('what the live version saved and never noted goes out after the update', async (w) => {
  w.server = await Server.start({ from: WAS });
  const a = await w.ready('a', { app: WAS, sync: true });
  const b = await w.linked(a, 'b', { app: WAS });
  await b.syncs();
  await endsBeforeNoting(a, { id: 't1', title: 'Saved at the last moment' });
  for (const d of [a, b]) {
    d.app = NOW;
    await d.reopen();
    await d.store.unlockWithRecovery(a.recovery);
  }
  w.eq('it is on the first device', titled(a), { t1: 'Saved at the last moment' });
  for (const d of [a, b, a, b]) await d.syncs();
  w.eq('and on the other one', titled(b), { t1: 'Saved at the last moment' });
  w.eq('nothing is waiting', [syncing(a.sync.status()), syncing(b.sync.status())], [working, working]);
});

check('comparing everything once after the update sends only what the server lacks, also when it is cut off, and undoes nothing', async (w) => {
  const MANY = 1300;
  const a = await w.ready('a', { sync: true });
  const b = await w.linked(a, 'b');
  await a.store.saveMany('transactions', Array.from({ length: MANY }, (_, i) => ({ id: `x${i}`, amount: -i, payee: `Shop ${i % 40}` })));
  await a.store.saveMany('tasks', ['deleted on b', 'changed on b', 'changed on a', 'deleted on a'].map((id) => ({ id, title: 'As it was' })));
  for (const d of [a, b]) await d.syncs();
  const change = (d, id, what) => d.store.save('tasks', { ...d.state.tasks.find((t) => t.id === id), ...what });
  a.net.down = true;
  await change(a, 'deleted on b', { title: 'The earlier change' });
  await change(a, 'changed on a', { title: 'New on a' });
  await change(a, 'deleted on a', { deleted: true });
  await a.store.save('tasks', { id: 'made on a', title: 'Only on a' });
  b.clock.off = 60000;
  await change(b, 'deleted on b', { deleted: true });
  await change(b, 'changed on b', { title: 'New on b' });
  await b.syncs();
  await a.store.flushWrites();
  a.close();
  // As the live version could have left it: none of those changes is on the list.
  await a.tamper((rows) => {
    const row = rows.sync.find((r) => r.id === 'state');
    row.dirty = {};
    for (const k of ['noted', 'mark', 'turn', 'format', 'told']) delete row[k];
    rows.sync = [row];
  });
  w.server.log.length = 0;
  let asked = 0;
  let cuts = 0;
  a.server = { handle: (route, text) => {
    // Every third request is lost, before or after the server had it.
    asked += 1;
    if (asked % 3 || cuts > 5) return w.server.handle(route, text);
    cuts += 1;
    const lost = () => { throw new TypeError('Failed to fetch'); };
    return cuts % 2 ? lost() : w.server.handle(route, text).then(lost);
  } };
  a.net.down = false;
  await a.open();
  await a.store.unlockWithRecovery(a.recovery);
  let most = 0;
  for (let i = 0; i < 12; i++) {
    await a.sync.syncNow();
    most = Math.max(most, a.sync.status().waiting);
    if (i === 3) {
      await a.reopen();
      await a.store.unlockWithRecovery(a.recovery);
    }
  }
  a.server = w.server;
  await a.syncs();
  await b.syncs();
  w.ok('it was cut off a few times', cuts > 2, cuts);
  w.eq('only what the server lacked was sent', [...new Set(sentIds(w.server))], ['changed on a', 'deleted on a', 'made on a']);
  w.ok('and Settings never spoke of more than that', most <= 3, most);
  w.eq('the same on both', a.all(), b.all());
  const now = Object.fromEntries(b.state.tasks.map((t) => [t.id, t.deleted ? 'deleted' : t.title]));
  w.eq('the later change of each', now, { 'deleted on b': 'deleted', 'changed on b': 'New on b', 'changed on a': 'New on a', 'deleted on a': 'deleted', 'made on a': 'Only on a' });
  // And it's done only once.
  w.server.log.length = 0;
  await a.reopen();
  await a.store.unlockWithRecovery(a.recovery);
  await a.syncs();
  w.eq('it is not done again', [w.server.asked('push').length, w.server.asked('pull').filter((r) => !r.body.since).length], [0, 0]);
});

// Two tabs of one device, one still on the live version. old: opened before or after this one has run.
async function besideTheLiveOne(w, first) {
  w.server = await Server.start({ from: WAS });
  const a = await w.ready(`a, ${first}`, { app: WAS, sync: true });
  const b = await w.linked(a, `b, ${first}`);
  await a.syncs();
  const letIn = (d) => d.store.unlockWithRecovery(a.recovery);
  let old = a;
  let tab;
  if (first === 'opened after') {
    a.app = NOW;
    await a.reopen();
    await letIn(a);
    await a.syncs();
    tab = a;
    a.app = WAS;
    old = await a.tab('the live version');
    a.app = NOW;
    await letIn(old);
    await old.syncs();
  } else {
    a.app = NOW;
    tab = await a.tab('this version');
    await letIn(tab);
    await tab.syncs();
  }
  return { b, old, tab, letIn };
}

for (const first of ['opened before', 'opened after']) {
  check(`a tab with the live version, ${first} this one, does not make it forget what has to be sent`, async (w) => {
    const { b, old, tab, letIn } = await besideTheLiveOne(w, first);
    await tab.store.save('tasks', { id: 't1', title: 'From the new tab' });
    await old.store.save('tasks', { id: 't2', title: 'From the old tab' });
    await old.syncs();
    await tab.syncs();
    await b.syncs();
    w.eq('both reach the other device', titled(b), { t1: 'From the new tab', t2: 'From the old tab' });
    w.eq('and the new tab has what the old one saved', titled(tab), { t1: 'From the new tab', t2: 'From the old tab' });

    // The old tab hears of the first task only now, from the server, and puts that copy over a later change.
    tab.net.down = true;
    await tab.store.save('tasks', { ...tab.state.tasks.find((t) => t.id === 't1'), title: 'Changed offline' });
    await old.store.save('tasks', { id: 't3', title: 'From the old tab again' });
    await old.syncs();
    tab.net.down = false;
    await tab.syncs();
    await b.syncs();
    w.eq('the later change stays', [titled(b).t1, titled(tab).t1], ['Changed offline', 'Changed offline']);

    // Closed and started again before it could send anything.
    tab.net.down = true;
    await tab.store.save('tasks', { id: 't4', title: 'Made offline' });
    await tab.store.flushWrites();
    await old.store.save('tasks', { id: 't5', title: 'And again' });
    await old.syncs();
    await tab.reopen();
    await letIn(tab);
    tab.net.down = false;
    await tab.syncs();
    await b.syncs();
    w.eq('all of it, after starting again', titled(b), { t1: 'Changed offline', t2: 'From the old tab', t3: 'From the old tab again', t4: 'Made offline', t5: 'And again' });
    w.eq('nothing is waiting', syncing(tab.sync.status()), working);

    // It compares everything again once a day at most while the old tab goes on.
    w.server.log.length = 0;
    for (let i = 0; i < 3; i++) {
      await old.syncs();
      await tab.syncs();
    }
    w.eq('and everything is not fetched each time', w.server.asked('pull').filter((r) => !r.body.since).length, 0);
  });
}

for (const first of ['opened before', 'opened after']) {
  check(`a setting changed beside a tab with the live version, ${first} this one, is not put back by it`, async (w) => {
    const { b, old, tab } = await besideTheLiveOne(w, first);
    const [checkIn, lockAfter, lastBackupAt] = [300, 5, 1700000000000];
    const has = (d) => Object.fromEntries(['checkIn', 'lockAfter', 'lastBackupAt'].map((k) => [k, d.state.settings[k]]));
    // The live version saves all of them as it remembers them.
    await tab.store.saveSettings({ checkIn });
    await old.store.saveSettings({ lockAfter });
    for (const d of [tab, old, tab, b]) await d.syncs();
    w.eq('both changes stay, here and on the other device', [has(tab), has(b)], [has(tab), has(tab)].map((x) => ({ ...x, checkIn, lockAfter })));
    // With no connection, and as soon as this tab is looked at again.
    tab.net.down = true;
    await tab.store.saveSettings({ checkIn: checkIn + 15 });
    await old.store.saveSettings({ lastBackupAt });
    await tab.store.catchUp();
    w.eq('all three, before anything is sent', has(tab), { checkIn: checkIn + 15, lockAfter, lastBackupAt });
    const saved = await tab.db.get('settings', 'settings');
    await tab.store.catchUp();
    w.eq('and it saves them again only once', (await tab.db.get('settings', 'settings')).iv, saved.iv);
    tab.net.down = false;
    for (const d of [tab, old, tab, b, tab]) await d.syncs();
    w.eq('and on the other device', [has(b), has(tab)], [1, 2].map(() => ({ checkIn: checkIn + 15, lockAfter, lastBackupAt })));
    w.eq('nothing is waiting', syncing(tab.sync.status()), working);
  });
}

check('what a tab with the live version saved as it was closed reaches the other devices within a day', async (w) => {
  const { b, old, tab } = await besideTheLiveOne(w, 'opened before');
  await old.syncs(); // as it does every half minute
  await tab.syncs();
  await old.db.get('sync', 'state');
  await endsBeforeNoting(old, { id: 't1', title: 'Saved at the last moment' });
  await tab.store.catchUp();
  w.eq('it is on this device', titled(tab), { t1: 'Saved at the last moment' });
  tab.clock.off = 25 * 3600000;
  await tab.syncs();
  await b.syncs();
  w.eq('and on the other one a day later', titled(b), { t1: 'Saved at the last moment' });
});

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
