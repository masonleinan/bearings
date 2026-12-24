// Sync: several devices and the server, compared by everything they hold rather than by counts.

import { check, gap, answer, wait, plain, PASS, Server } from './kit.js';
import * as cx from '../js/crypto.js';

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const YEAR = 365 * DAY;
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const find = (d, store, id) => copy(d.state[store].find((r) => r.id === id));
const cutOff = () => { throw new TypeError('Failed to fetch'); };

/* ---------- Devices that are linked ---------- */

// The recovery key opens a device much faster than the passphrase, so that's used where it doesn't matter.
const letIn = (w, d) => d.store.unlockWithRecovery(w.recovery);

// Working out a key from a passphrase is slow on purpose, and would take most of the time here. How
// that works is checked elsewhere, so these devices do it with fewer rounds.
async function device(w, name, o = {}) {
  const d = await w.device(name, o);
  const quicken = () => {
    const subtle = d.frame.contentWindow.SubtleCrypto.prototype;
    const { deriveKey } = subtle;
    subtle.deriveKey = function fewer(how, ...rest) { return deriveKey.call(this, how.iterations ? { ...how, iterations: 1000 } : how, ...rest); };
  };
  const { open } = d;
  d.open = async () => {
    await open.call(d);
    quicken();
    return d;
  };
  quicken();
  return d;
}

async function join(w, from, name, o = {}) {
  const d = await device(w, name, o);
  await d.sync.linkThisDevice(await from.sync.makeLinkCode(), { recovery: w.recovery });
  await quiet(d);
  return d;
}

// The first device, set up with sync on.
async function first(w, name) {
  const a = await device(w, name);
  w.recovery = await a.setUp();
  await a.sync.turnOn();
  await a.syncs();
  const vault = await a.db.get('vault', 'vault');
  w.key = await cx.unwrap(vault.byRecovery, await cx.secretKey(cx.parseRecovery(w.recovery), 'recovery'));
  return a;
}

// One device and the others linked to it, all open and in step.
async function linkedUp(w, ...names) {
  const a = await first(w, names[0]);
  // Gives each setting a time of its own. What goes wrong before they have one is a check below.
  await a.store.saveSettings({ checkIn: 360, lockAfter: 15, lastBackupAt: null });
  await a.syncs();
  const out = [a];
  for (const name of names.slice(1)) out.push(await join(w, a, name));
  return out;
}

async function restart(w, d) {
  await d.db.get('sync', 'state'); // whatever it was still noting down is on disk once this answers
  await d.reopen();
  await letIn(w, d);
  await quiet(d);
}

// Resolves once a device isn't syncing, without asking it to sync.
const quiet = (d) => new Promise((resolve) => {
  const look = () => { if (!d.sync.status().busy) resolve(); };
  d.sync.subscribe(look);
  look();
});

// Stands between one device and the server. fault gets each of its requests: { n, route, body, go },
// n counting from 0. go() passes it on.
function between(d, fault) {
  let n = 0;
  d.server = { handle: (route, text) => fault({ n: n++, route, body: JSON.parse(text), go: () => d.world.server.handle(route, text) }) };
}
const clear = (d) => { d.server = d.world.server; };

/* ---------- Comparing everything ---------- */

// Says only which records differ, since everything a device holds is too long to read.
function alike(w, name, got, want) {
  const differ = (v, other) => Object.fromEntries(Object.keys({ ...v, ...other }).map((s) => [s, Object.fromEntries(Object.entries(v[s] || {}).filter(([id, r]) => plain(r) !== plain(other[s]?.[id])))]).filter(([, recs]) => Object.keys(recs).length));
  const ok = plain(got) === plain(want);
  return w.add(name, ok, ok ? 'the same' : plain(differ(got, want)), ok ? 'the same' : plain(differ(want, got)));
}

const BAD = "can't be opened";

// Sealed records, opened: { store: { id: record } }.
async function read(w, stores, boxes) {
  const out = Object.fromEntries(stores.map((s) => [s, {}]));
  await Promise.all(boxes.map(async (r) => { (out[r.s] ||= {})[r.id] = await cx.open(w.key, r.s, r).catch(() => BAD); }));
  return out;
}
const onServer = (w, d) => read(w, d.db.STORES, w.server.rows());
async function onDisk(w, d) {
  const { rows } = await d.disk();
  return read(w, d.db.STORES, d.db.STORES.flatMap((s) => rows[s].map((r) => ({ s, ...r }))));
}

// The devices, their disks and the server all hold the same, and nothing is waiting or in trouble.
async function same(w, what, ...devices) {
  const want = devices[0].all();
  for (const d of devices) {
    const name = `${what}: ${d.label || d.name}`;
    const s = d.sync.status();
    w.eq(`${name} is done, with nothing waiting`, [s.on, s.problem, s.waiting, s.keysWaiting, d.store.damagedKeys()], [true, null, 0, false, []]);
    const twice = d.db.STORES.filter((k) => k !== 'settings' && new Set(d.state[k].map((r) => r.id)).size !== d.state[k].length);
    w.eq(`${name} has nothing twice`, twice, []);
    if (d !== devices[0]) alike(w, `${name} holds the same as ${devices[0].name}`, d.all(), want);
    alike(w, `${name} has it on disk`, await onDisk(w, d), want);
  }
  alike(w, `${what}: the server holds the same`, await onServer(w, devices[0]), want);
  return want;
}

// Two rounds, since what the last one sends has to reach the first.
async function settle(w, what, ...devices) {
  for (const d of [...devices, ...devices]) await d.syncs();
  return same(w, what, ...devices);
}

// The quick version for checks that go round many times: what's on screen. Each of them ends with settle().
async function quick(w, what, ...devices) {
  for (const d of [...devices, ...devices]) await d.syncs();
  const want = devices[0].all();
  for (const d of devices) {
    if (d !== devices[0]) alike(w, `${what}: ${d.name} holds the same as ${devices[0].name}`, d.all(), want);
    w.eq(`${what}: ${d.name} has nothing waiting`, [d.sync.status().on, d.sync.status().problem, d.sync.status().waiting], [true, null, 0]);
  }
  return want;
}

// Everything a device has sent, as sealed records.
const sent = (w) => w.server.asked('push').flatMap((r) => r.body.records);

// A sealed record with one letter changed, so it no longer opens.
const spoil = (ct) => `${ct.slice(0, 8)}${ct[8] === 'A' ? 'B' : 'A'}${ct.slice(9)}`;

/* ---------- Changes going both ways ---------- */

check('new things, changes, deletions and Undo go both ways', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const task = copy(await a.store.save('tasks', { id: 't1', title: 'Water the plants', minutes: 10 }));
  const event = copy(await b.store.save('events', { id: 'e1', title: 'Picnic', date: '2030-05-04' }));
  let all = await settle(w, 'new', a, b);
  w.eq('both new ones, exactly', [all.tasks, all.events], [{ t1: task }, { e1: event }]);

  const changed = copy(await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'Water the garden' }));
  const { changes } = await a.store.recordChanges(() => a.store.remove('events', 'e1'));
  const gone = find(a, 'events', 'e1');
  all = await settle(w, 'changed and deleted', a, b);
  w.eq('the change and the deletion', [all.tasks, all.events], [{ t1: changed }, { e1: gone }]);
  w.eq('deleted, and otherwise as it was', gone, { ...event, deleted: true, updatedAt: gone.updatedAt });

  await a.store.revert(changes);
  const back = find(a, 'events', 'e1');
  w.eq('Undo puts it back as it was', back, { ...event, updatedAt: back.updatedAt });
  const added = await b.store.recordChanges(() => b.store.save('life', { id: 'l1', kind: 'note', text: 'By mistake' }));
  await b.syncs();
  await a.syncs();
  w.eq('the mistake arrived first', find(a, 'life', 'l1').text, 'By mistake');
  await b.store.revert(added.changes);
  all = await settle(w, 'undone', a, b);
  w.eq('the event is back on both', all.events, { e1: back });
  w.eq('the mistake is taken away on both', [all.life.l1.deleted, all.life.l1.undone, a.store.live('life').length], [true, true, 0]);
});

check('one thing changed on two devices while both are offline: the later change wins, whichever syncs first', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const by = { a, b };
  for (const first of ['a', 'b']) {
    const cases = [];
    for (const later of ['a', 'b']) for (const how of ['changed', 'deleted', 'changed after a deletion']) cases.push({ id: `${first}-${later}-${how}`, later, how });
    await a.store.saveMany('tasks', cases.map((c) => ({ id: c.id, title: 'As it was' })));
    await settle(w, `before, ${first} first`, a, b);
    a.net.down = true;
    b.net.down = true;
    const want = {};
    for (const c of cases) {
      const late = by[c.later];
      const early = c.later === 'a' ? b : a;
      early.clock.off = MINUTE;
      late.clock.off = 2 * MINUTE;
      if (c.how === 'changed after a deletion') await early.store.remove('tasks', c.id);
      else await early.store.save('tasks', { ...find(early, 'tasks', c.id), title: 'The earlier change', extra: 'only here' });
      if (c.how === 'deleted') await late.store.remove('tasks', c.id);
      else await late.store.save('tasks', { ...find(late, 'tasks', c.id), title: 'The later change' });
      want[c.id] = find(late, 'tasks', c.id);
    }
    a.net.down = false;
    b.net.down = false;
    for (const d of first === 'a' ? [a, b, a] : [b, a, b]) await d.syncs();
    const all = await same(w, `${first} first`, a, b);
    for (const c of cases) w.eq(`${c.how} later on ${c.later}, ${first} syncs first`, all.tasks[c.id], want[c.id]);
  }
});

check('changes made in the very same instant on two devices end the same on both', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const T = Date.now() + MINUTE;
  for (const d of [a, b]) d.frame.contentWindow.Date.now = () => T; // their clocks stand still
  for (const first of [a, b]) {
    const ids = Array.from({ length: 6 }, (_, i) => `${first.name}${i}`);
    for (const d of [a, b]) for (const id of ids) await d.store.save('tasks', { id, title: `From ${d.name}` });
    await a.store.saveSettings({ checkIn: 301 });
    await b.store.saveSettings({ checkIn: 302 });
    const mine = { a: a.all().tasks, b: b.all().tasks };
    // Nothing tells them apart but how they're sealed: the one whose sealed text sorts last is kept (merge.js).
    const [ofA, ofB] = await Promise.all([a, b].map((d) => Promise.all(ids.map(async (id) => (await d.store.localBox('tasks', id)).ct))));
    w.eq('the times really are equal', ids.map((id) => mine.a[id].updatedAt), ids.map((id) => mine.b[id].updatedAt));
    for (const d of first === a ? [a, b, a] : [b, a, b]) await d.syncs();
    const all = await same(w, `${first.name} first`, a, b);
    for (const [i, id] of ids.entries()) w.eq(`${id}, ${first.name} first`, all.tasks[id], (ofA[i] > ofB[i] ? mine.a : mine.b)[id]);
  }
});

check('a clock days ahead, days behind or years off never makes an old change win', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const CLOCKS = { 'three days ahead': 3 * DAY, 'three days behind': -3 * DAY, 'twenty years ahead': 20 * YEAR, 'twenty years behind': -20 * YEAR, 'a hundred years ahead': 100 * YEAR };
  for (const [words, off] of Object.entries(CLOCKS)) {
    b.clock.off = off;
    const id = words;
    const turns = [
      [a, 'made with the right clock', (d) => d.store.save('tasks', { id, title: 'One' })],
      [b, 'changed with the wrong clock', (d) => d.store.save('tasks', { ...find(d, 'tasks', id), title: 'Two' })],
      [a, 'changed with the right clock', (d) => d.store.save('tasks', { ...find(d, 'tasks', id), title: 'Three' })],
      [b, 'deleted with the wrong clock', (d) => d.store.remove('tasks', id)],
      [a, 'brought back with the right clock', (d) => d.store.save('tasks', { ...find(d, 'tasks', id), deleted: undefined, title: 'Four' })],
      [b, 'made with the wrong clock', (d) => d.store.save('tasks', { id: `${id} b`, title: 'Five' }), `${id} b`],
      [a, 'that one changed with the right clock', (d) => d.store.save('tasks', { ...find(d, 'tasks', `${id} b`), title: 'Six' }), `${id} b`],
    ];
    for (const [i, [d, what, work, which = id]] of turns.entries()) {
      await work(d);
      await d.store.saveSettings({ checkIn: 100 + i });
      const want = find(d, 'tasks', which);
      const other = d === a ? b : a;
      await d.syncs();
      await other.syncs();
      for (const x of [d, other]) w.eq(`${words}: ${what}, on ${x.name}`, [find(x, 'tasks', which), x.state.settings.checkIn], [want, 100 + i]);
    }
    // At the same time, a wrong clock can't be told from a right one, but both still end the same.
    await a.store.save('tasks', { ...find(a, 'tasks', id), title: 'From a' });
    await b.store.save('tasks', { ...find(b, 'tasks', id), title: 'From b' });
    const mine = find(a, 'tasks', id);
    const all = await settle(w, `${words}, both at once`, a, b);
    // A clock that makes no sense at all doesn't count, so there the right one wins.
    if (off > 50 * YEAR) w.eq(`${words}, both at once: the one with the right clock`, all.tasks[id], mine);
  }
});

check('different settings changed on two devices both stay, and the same one goes to the later change', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  let round = 0;
  for (const first of [a, b]) {
    const second = first === a ? b : a;
    const n = 10 * ++round;
    const had = a.all().settings.settings;
    a.clock.off = n * MINUTE;
    b.clock.off = (n + 1) * MINUTE;
    await a.store.saveSettings({ checkIn: 300 + n, weekStart: `a${n}` });
    await b.store.saveSettings({ lockAfter: n, weekStart: `b${n}` });
    const [mine, theirs] = [a.all().settings.settings, b.all().settings.settings];
    for (const d of [first, second, first]) await d.syncs();
    const all = await same(w, `${first.name} first`, a, b);
    const at = Object.fromEntries(Object.keys(theirs).filter((k) => !['id', 'updatedAt', 'at'].includes(k)).map((k) => [k, had.at?.[k] ?? had.updatedAt]));
    w.eq(`all of them, ${first.name} first`, all.settings.settings, {
      ...had, checkIn: 300 + n, lockAfter: n, weekStart: `b${n}`, updatedAt: theirs.updatedAt,
      at: { ...at, checkIn: mine.at.checkIn, lockAfter: theirs.at.lockAfter, weekStart: theirs.at.weekStart },
    });
  }
});

check('a setting nobody touched on one device does not undo a change to it on another', async (w) => {
  // Fresh from being set up: no setting has a time of its own yet.
  const a = await first(w, 'a');
  const b = await join(w, a, 'b');
  await a.store.saveSettings({ checkIn: 300 });
  b.clock.off = MINUTE;
  await b.store.saveSettings({ lockAfter: 5 });
  for (const d of [a, b, a, b]) await d.syncs();
  w.eq('both changes stay, on both', [a, b].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]), [[300, 5], [300, 5]]);
});

/* ---------- Offline, and connections that break ---------- */

check('many changes made offline go out later, also after closing and reopening the app', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
  await settle(w, 'before', a, b);
  a.net.down = true;
  await a.store.saveMany('transactions', Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, amount: -100 * i, payee: `Shop ${i}` })));
  await a.store.save('tasks', { ...find(a, 'tasks', 't0'), title: 'Changed offline' });
  await a.store.save('tasks', { ...find(a, 'tasks', 't0'), title: 'Changed offline twice' });
  await a.store.remove('tasks', 't1');
  await a.store.saveSettings({ checkIn: 432 });
  const had = a.all();
  const before = w.server.dump();
  w.eq('it knows how many wait', a.sync.status().waiting, 43);
  await b.store.save('tasks', { ...find(b, 'tasks', 't2'), title: 'Changed on b meanwhile' });
  const theirs = find(b, 'tasks', 't2');
  await restart(w, a);
  alike(w, 'all there after reopening offline', a.all(), had);
  w.eq('still waiting, and it says why', [a.sync.status().problem, a.sync.status().waiting], ['offline', 43]);
  w.eq('nothing reached the server', w.server.dump(), before);
  a.net.down = false;
  const all = await settle(w, 'back online', a, b);
  alike(w, 'everything from both', all, { ...had, tasks: { ...had.tasks, t2: theirs } });
});

check('a change saved while a sync is running is not missed', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 't1', title: 'As it was' });
  await settle(w, 'before', a, b);
  for (const route of ['pull', 'push']) {
    for (const when of ['before', 'after']) {
      const id = `${route}-${when}`;
      await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: `From b, ${id}` });
      await b.syncs();
      await a.store.save('events', { id, title: 'On its way' });
      await a.store.save('life', { id, text: 'So the sync has something to send' });
      let done = false;
      let want;
      between(a, async (q) => {
        if (q.route !== route || done) return q.go();
        done = true;
        const res = when === 'after' ? await q.go() : null;
        await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: `Saved ${id}` });
        await a.store.save('events', { ...find(a, 'events', id), title: `Changed ${id}` });
        await a.store.save('accounts', { id, name: `New ${id}` });
        want = [find(a, 'tasks', 't1'), find(a, 'events', id), find(a, 'accounts', id)];
        return res || q.go();
      });
      await a.sync.syncNow();
      w.ok(`${id}: the change was made during the sync`, done);
      w.eq(`${id}: what missed that sync still counts as waiting`, a.sync.status().waiting, route === 'push' ? 3 : 0);
      clear(a);
      // Only what the app does by itself from here.
      a.fire(1500);
      await quiet(a);
      await b.syncs();
      const all = await same(w, id, a, b);
      w.eq(`${id}: the changes made meanwhile are the ones that stay`, [all.tasks.t1, all.events[id], all.accounts[id]], want);
    }
  }
});

check('the connection lost at any request of a sync, before or after the server got it, loses and doubles nothing', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const want = {};
  const put = async (d, rec) => { want[rec.id] = copy(await d.store.save('tasks', { ...find(d, 'tasks', rec.id), ...rec })); };
  await put(a, { id: 'shared', title: 'Changed by both' });
  await settle(w, 'before', a, b);
  const lost = new Set();
  for (const after of [false, true]) {
    let hit = true;
    for (let n = 0; hit; n++) {
      const id = `${after ? 'after' : 'before'} ${n}`;
      await put(b, { id: `b ${id}`, title: 'From b' });
      await b.store.save('tasks', { ...find(b, 'tasks', 'shared'), title: `b ${id}` });
      await b.store.resetPassphrase(`b invented words ${id}`);
      await b.syncs();
      a.clock.off += MINUTE; // so a's are the later ones
      await put(a, { id: `a ${id}`, title: 'From a' });
      await put(a, { id: 'shared', title: `a ${id}` });
      await a.store.resetPassphrase(`a invented words ${id}`);
      const mark = a.store.keysMark();
      hit = false;
      between(a, async (q) => {
        if (q.n !== n) return q.go();
        hit = true;
        lost.add(q.route);
        if (after) await q.go();
        return cutOff();
      });
      await a.sync.syncNow();
      if (hit) w.eq(`${id}: it says the server couldn't be reached`, a.sync.status().problem, 'offline');
      clear(a);
      if (n % 2) await restart(w, a);
      b.clock.off = a.clock.off;
      const all = await quick(w, id, a, b);
      w.eq(`${id}: exactly what was saved`, all.tasks, want);
      w.eq(`${id}: the later passphrase on both`, [a.store.keysMark(), b.store.keysMark()], [mark, mark]);
    }
  }
  await settle(w, 'at the end', a, b);
  w.eq('every kind of request was lost once', [...lost].sort(), ['keys/get', 'keys/put', 'pull', 'push']);
});

check('errors and nonsense from the server change nothing, and it carries on afterwards', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const epoch = w.server.db.getMeta('epoch');
  const html = (status) => new Response('<!doctype html><p>Back soon</p>', { status, headers: { 'content-type': 'text/html' } });
  const ANY = {
    'a 502 page': () => html(502),
    'a page that says 200': () => html(200),
    'nothing at all': () => new Response('', { status: 200 }),
    null: () => answer(200, null),
    'an empty object': () => answer(200, {}),
    'a list': () => answer(200, []),
    'too many requests': () => answer(429, { error: 'slow-down' }),
    'an error without a reason': () => answer(500, {}),
    'a route it does not know': () => answer(404, { error: 'not-found' }),
  };
  const PULLS = {
    'records that are no list': () => answer(200, { records: 'none', seq: 1, more: false, epoch }),
    'a count that is no number': () => answer(200, { records: [], seq: '9', more: false, epoch }),
    'no epoch': () => answer(200, { records: [], seq: 1, more: false }),
    'more, without end': () => answer(200, { records: [], seq: 1, more: true, epoch }),
  };
  const want = {};
  let i = 0;
  const attempt = async (words, reply, only) => {
    const id = `n${++i}`;
    want[`a${id}`] = copy(await a.store.save('tasks', { id: `a${id}`, title: words }));
    want[`b${id}`] = copy(await b.store.save('tasks', { id: `b${id}`, title: words }));
    await b.syncs();
    const had = a.all();
    let asked = 0;
    between(a, (q) => {
      if (only && q.route !== only) return q.go();
      asked++;
      return reply();
    });
    await a.syncs();
    const what = `${words}${only ? `, to a ${only}` : ''}`;
    w.ok(`${what}: it was asked`, asked > 0);
    w.ok(`${what}: the change is still waiting`, a.sync.status().on && a.sync.status().waiting > 0, plain(a.sync.status()));
    if (only !== 'push') {
      w.eq(`${what}: it says there's a problem`, a.sync.status().problem, 'server');
      alike(w, `${what}: nothing here changed`, a.all(), had);
    }
    clear(a);
    const all = await quick(w, what, a, b);
    w.eq(`${what}: exactly what was saved`, all.tasks, want);
  };
  for (const [words, reply] of Object.entries(ANY)) {
    await attempt(words, reply);
    await attempt(words, reply, 'push');
  }
  for (const [words, reply] of Object.entries(PULLS)) await attempt(words, reply, 'pull');

  // Good answers with rubbish among the records: the good ones are taken, the rest passed over.
  const good = copy(await b.store.save('tasks', { id: 'good', title: 'Between the rubbish' }));
  await b.syncs();
  between(a, async (q) => {
    const res = await q.go();
    if (q.route !== 'pull') return res;
    const body = await res.json();
    const rubbish = [null, 7, 'text', {}, { s: 'tasks' }, { s: 'tasks', id: 7, iv: 'AAAA', ct: 'AAAA' }, { s: 'settings', id: 'other', iv: 'AAAA', ct: 'AAAA' }];
    return answer(200, { ...body, records: [...rubbish, ...body.records, ...rubbish] });
  });
  await a.syncs();
  clear(a);
  const all = await settle(w, 'rubbish among the records', a, b);
  w.eq('only the good one came', all.tasks, { ...want, good });
});

check('more than five hundred changes at once, with the connection lost partway on both sides', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const MANY = 610;
  const made = copy(await a.store.saveMany('transactions', Array.from({ length: MANY }, (_, i) => ({ id: `x${i}`, amount: -i, payee: `Shop ${i % 40}` }))));
  w.server.log.length = 0;
  between(a, async (q) => {
    if (q.n !== 3) return q.go();
    await q.go(); // the server has this batch, but the answer is lost
    return cutOff();
  });
  await a.sync.syncNow();
  w.eq('it stopped partway', [a.sync.status().problem, a.sync.status().waiting], ['offline', MANY - 400]);
  clear(a);
  await restart(w, a);
  await a.syncs();
  w.ok('never more than 200 in one go', w.server.asked('push').every((r) => r.body.records.length <= 200));
  between(b, (q) => (q.route === 'pull' && q.n === 1 ? cutOff() : q.go()));
  await b.sync.syncNow();
  // 500 to a page, and the first of them is the last one it had already.
  w.eq('b has the first page so far', [b.sync.status().problem, b.state.transactions.length], ['offline', 499]);
  clear(b);
  await restart(w, b);
  const all = await settle(w, 'all of them', a, b);
  w.eq('every one, exactly', all.transactions, Object.fromEntries(made.map((r) => [r.id, r])));
});

/* ---------- The server starting over ---------- */

for (const [name, from] of [["this version's server", '../'], ["the live version's server", '../was/']]) {
  check(`a lot to fetch over a bad connection goes on where it was cut off, with ${name}`, async (w) => {
    w.server = await Server.start({ from });
    const [a, b] = await linkedUp(w, 'a', 'b');
    const MANY = 2200; // five pages
    await a.store.saveMany('transactions', Array.from({ length: MANY }, (_, i) => ({ id: `x${i}`, amount: -i })));
    await a.syncs();
    await b.store.save('tasks', { id: 'mine', title: 'Made on b' });
    const all = () => [b.state.transactions.length, w.server.rows().some((r) => r.id === 'mine')];
    // A phone that's closed after two requests, each time it's opened.
    let n = 0;
    b.server = { handle: (route, text) => (++n > 2 ? cutOff() : w.server.handle(route, text)) };
    const had = [];
    for (let i = 0; i < 3; i++) {
      n = 0;
      await b.sync.syncNow();
      had.push(b.state.transactions.length);
      await restart(w, b);
    }
    w.ok('each time it gets further', had[0] > 0 && had[1] > had[0] && had[2] > had[1], plain(had));
    // Every third request lost.
    n = 0;
    b.server = { handle: (route, text) => (++n % 3 ? w.server.handle(route, text) : cutOff()) };
    for (let i = 0; i < 6 && plain(all()) !== plain([MANY, true]); i++) await b.sync.syncNow();
    w.eq('all of it is here, and what was made here went out', all(), [MANY, true]);
    clear(b);
    await settle(w, 'at the end', a, b);
  });
}

check('the server erased and set up again from one device: the other joins in, with its own changes', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', [1, 2, 3].map((n) => ({ id: `t${n}`, title: `Task ${n}` })));
  await settle(w, 'before', a, b);
  const mine = copy(await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'Changed on b, not sent yet' }));
  await a.sync.turnOff({ erase: true });
  w.eq('the server is empty', w.server.rows(), []);
  const theirs = copy(await a.store.save('tasks', { ...find(a, 'tasks', 't2'), title: 'Changed on a with sync off' }));
  await a.sync.turnOn();
  const all = await settle(w, 'set up again', a, b);
  w.eq('the changes from both', [all.tasks.t1, all.tasks.t2, all.tasks.t3.title], [mine, theirs, 'Task 3']);

  // Erased, and b finds it before anyone sets it up again.
  await a.sync.turnOff({ erase: true });
  const late = copy(await b.store.save('tasks', { id: 't4', title: 'Made as the server was erased' }));
  const had = b.all();
  await b.syncs();
  w.eq('b stops, and says why', [b.sync.status().on, b.sync.status().problem], [false, 'erased']);
  alike(w, 'b keeps everything', b.all(), had);
  w.eq('b sends nothing to an erased server', w.server.rows(), []);
  await b.sync.turnOn();
  await a.sync.turnOn();
  w.eq('on again from b, with the last change', (await settle(w, 'from b', a, b)).tasks.t4, late);
});

check('a server that belongs to a different Bearings now is left alone, and nothing here is lost', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.store.save('tasks', { id: 't1', title: 'Only on b' });
  await a.sync.turnOff({ erase: true });
  const c = await w.ready('c', { sync: true });
  const had = b.all();
  const before = w.server.dump();
  await b.syncs();
  w.eq('b stops, and says why', [b.sync.status().on, b.sync.status().problem], [false, 'other']);
  await w.refuses('b turning it on again', b.sync.turnOn(), 'already in use');
  alike(w, 'b keeps everything', b.all(), had);
  w.eq("the other one's copy is untouched", w.server.dump(), before);
  await c.syncs();
  w.eq('and that one still works', [c.sync.status().problem, c.state.tasks.length], [null, 0]);
});

check('the server put back to an earlier copy gets everything again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 't1', title: 'As it was' });
  await settle(w, 'before', a, b);
  const earlier = w.server.dump();
  await a.store.saveMany('events', Array.from({ length: 8 }, (_, i) => ({ id: `e${i}`, title: `Event ${i}` })));
  await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Changed since' });
  await a.store.saveSettings({ checkIn: 345 });
  await settle(w, 'later', a, b);
  w.server.load(earlier);
  await a.store.save('life', { id: 'l1', text: 'After it was put back' });
  const had = a.all();
  await a.syncs();
  alike(w, 'a and the server', await same(w, 'put back', a), had);
  const c = await join(w, a, 'c');
  alike(w, 'a device linked now gets all of it', c.all(), had);

  // The same, but the earlier copy is from before the server was erased and set up again.
  await a.sync.turnOff({ erase: true });
  await a.sync.turnOn();
  await b.syncs();
  await c.syncs();
  w.server.load(earlier);
  const mine = copy(await b.store.save('tasks', { id: 't2', title: 'From b, after' }));
  const all = await settle(w, 'from before an erase', a, b, c);
  alike(w, 'nothing lost', all, { ...had, tasks: { ...had.tasks, t2: mine } });
});

check('a server put back is noticed by a device that comes from version 38, which kept no mark of what it had seen', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const earlier = w.server.dump();
  await a.store.saveMany('tasks', Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
  await settle(w, 'before', a, b);
  const had = a.all();
  await a.close();
  w.server.load(earlier);
  await a.tamper((rows) => { delete rows.sync.find((r) => r.id === 'state').mark; });
  await a.open();
  await letIn(w, a);
  await a.syncs();
  alike(w, 'the server has everything again', await onServer(w, a), had);
});

check('after the server is put back to an earlier copy, a change made then reaches the other device', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const earlier = w.server.dump();
  await a.store.saveMany('tasks', Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
  await a.syncs();
  await b.syncs();
  w.server.load(earlier);
  // b counted further than the server is now, so it has to notice that it's being passed over.
  await a.store.save('tasks', { ...find(a, 'tasks', 't0'), title: 'Changed after' });
  for (const d of [a, b, a, b]) await d.syncs();
  w.eq('b has the change', find(b, 'tasks', 't0'), find(a, 'tasks', 't0'));
  await settle(w, 'both the same', a, b);
  w.server.log.length = 0;
  for (const d of [a, b, a, b]) await d.syncs();
  w.eq('and nothing keeps going round', [sent(w).length, w.server.asked('pull').filter((r) => !r.body.since)], [0, []]);
});

check('a server put back is noticed on the live server too, whichever device comes first', async (w) => {
  for (const [name, order] of [['the one with changes first', 'abab'], ['the other one first', 'baba']]) {
    w.server = await Server.start({ from: '../was/' });
    const [a, b] = await linkedUp(w, `a, ${name}`, `b, ${name}`);
    const both = { a, b };
    const earlier = w.server.dump();
    await a.store.saveMany('tasks', Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
    await settle(w, `${name}: before`, a, b);
    const had = b.all();
    w.server.load(earlier);
    // Only these two know of the tasks now. The one that was changed takes the place in the server's count
    // that another had.
    await a.store.save('tasks', { ...find(a, 'tasks', 't3'), title: 'Changed after' });
    await b.store.save('events', { id: 'e1', title: 'New on b after' });
    for (const d of order) await both[d].syncs();
    const now = await settle(w, `${name}: after`, a, b);
    alike(w, `${name}: nothing lost`, now, { ...had, tasks: { ...had.tasks, t3: find(a, 'tasks', 't3') }, events: { e1: find(b, 'events', 'e1') } });
    w.eq(`${name}: a device linked now gets all of it`, (await join(w, a, `c, ${name}`)).all(), now);
  }
});

check('a server put back to just before a device sent something gets that again, however the device was closed', async (w) => {
  for (const [name, from] of [['this version', '../'], ['the live one', '../was/']]) {
    w.server = await Server.start({ from });
    const [a, b] = await linkedUp(w, `a, ${name}`, `b, ${name}`);
    await settle(w, `${name}: before`, a, b);
    let earlier = w.server.dump();
    await a.store.save('tasks', { id: 't1', title: 'Sent, then the server was put back' });
    await a.sync.syncNow();
    w.eq(`${name}: it was sent`, a.sync.status().waiting, 0);
    a.close();
    w.server.load(earlier);
    await a.open();
    await letIn(w, a);
    for (const d of [a, b, a, b]) await d.syncs();
    w.eq(`${name}: the other device gets it`, find(b, 'tasks', 't1')?.title, 'Sent, then the server was put back');

    // The same when another device sent something between this one's look and its sending, and it's closed
    // right after, before it could look again.
    await settle(w, `${name}: once more`, a, b);
    earlier = w.server.dump();
    await a.store.save('tasks', { id: 't2', title: 'Sent beside another' });
    await b.store.save('tasks', { id: 't3', title: 'The other' });
    let pushed = false;
    between(a, async (q) => {
      if (pushed) return cutOff();
      if (q.route !== 'push') return q.go();
      pushed = true;
      await b.sync.syncNow();
      return q.go();
    });
    await a.sync.syncNow();
    clear(a);
    w.ok(`${name}: it happened`, pushed && w.server.rows().some((r) => r.id === 't2'));
    a.close();
    w.server.load(earlier);
    await a.open();
    await letIn(w, a);
    for (const d of [a, b, a, b]) await d.syncs();
    const all = await settle(w, `${name}: after`, a, b);
    w.eq(`${name}: both are there`, [all.tasks.t2?.title, all.tasks.t3?.title], ['Sent beside another', 'The other']);
  }
});

check('sync turned off and on again catches up with everything both devices did meanwhile', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', [1, 2, 3, 4].map((n) => ({ id: `t${n}`, title: `Task ${n}` })));
  await settle(w, 'before', a, b);
  await a.sync.turnOff();
  const before = w.server.dump();
  await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Changed on a while off' });
  await a.store.remove('tasks', 't2');
  await a.store.save('tasks', { ...find(a, 'tasks', 't4'), title: 'The earlier change' });
  await a.syncs();
  w.eq('nothing goes out while it is off', w.server.dump(), before);
  await b.store.save('tasks', { ...find(b, 'tasks', 't3'), title: 'Changed on b meanwhile' });
  b.clock.off = MINUTE;
  await b.store.save('tasks', { ...find(b, 'tasks', 't4'), title: 'The later change' });
  await b.syncs();
  const want = { t1: find(a, 'tasks', 't1'), t2: find(a, 'tasks', 't2'), t3: find(b, 'tasks', 't3'), t4: find(b, 'tasks', 't4') };
  await restart(w, a);
  w.eq('still off after reopening', a.sync.status().on, false);
  between(a, async (q) => { await q.go(); return cutOff(); });
  await w.refuses('turning it on without a connection', a.sync.turnOn(), "couldn't reach");
  clear(a);
  w.eq('still off', a.sync.status().on, false);
  await a.sync.turnOn();
  w.eq('every change, from both', (await settle(w, 'on again', a, b)).tasks, want);
});

/* ---------- Damaged and tampered records ---------- */

check('a damaged record on one device is mended from the server, and the damaged copy is never sent', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', [1, 2].map((n) => ({ id: `t${n}`, title: `Task ${n}` })));
  await a.store.saveSettings({ checkIn: 333, lockAfter: 7 });
  const had = await settle(w, 'before', a, b);
  a.net.down = true;
  await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Not sent before it was damaged' });
  await a.db.get('sync', 'state');
  a.close();
  const broken = [];
  await a.tamper((rows) => {
    for (const r of [rows.tasks.find((x) => x.id === 't1'), rows.settings[0]]) {
      r.ct = spoil(r.ct);
      broken.push(r.ct);
    }
  });
  w.server.log.length = 0;
  await a.open();
  await letIn(w, a);
  await quiet(a);
  w.eq('it knows which', [...a.store.damagedKeys()].sort(), ['settings:settings', 'tasks:t1']);
  w.eq('it opens without them', [Object.keys(a.all().tasks), a.sync.status().mending], [['t2'], true]);
  const added = copy(await a.store.save('tasks', { id: 't3', title: 'Made meanwhile' }));
  await a.store.saveSettings({ lockAfter: 30 });
  a.net.down = false;
  const all = await settle(w, 'mended', a, b);
  w.eq('the task is as it was on the server', all.tasks, { ...had.tasks, t3: added });
  w.eq('the settings too, with the one changed meanwhile', [all.settings.settings.checkIn, all.settings.settings.lockAfter], [333, 30]);
  w.eq('it stopped looking', a.sync.status().mending, false);
  w.eq('neither damaged copy was sent', sent(w).filter((r) => broken.includes(r.ct) || r.id === 't1'), []);

  // Damaged before it was ever sent, so there's no good copy anywhere.
  a.net.down = true;
  await a.store.save('tasks', { id: 't4', title: 'Never sent' });
  await a.db.get('sync', 'state');
  a.close();
  await a.tamper((rows) => { const r = rows.tasks.find((x) => x.id === 't4'); r.ct = spoil(r.ct); });
  a.net.down = false;
  await a.open();
  await letIn(w, a);
  await a.syncs();
  await b.syncs();
  w.eq('it stays marked as damaged here', a.store.damagedKeys(), ['tasks:t4']);
  alike(w, 'and is not sent', await onServer(w, a), all);
  w.eq('so the other device has nothing damaged', b.store.damagedKeys(), []);
});

check('saving many records at once writes the list of what to send once, not once for each', async (w) => {
  const a = await w.ready('a', { sync: true });
  await a.syncs();
  a.net.down = true;
  const { prototype } = a.frame.contentWindow.IDBObjectStore;
  const { put } = prototype;
  let lists = 0;
  prototype.put = function counted(...args) {
    if (this.name === 'sync') lists += 1;
    return put.apply(this, args);
  };
  await a.store.saveMany('transactions', Array.from({ length: 2000 }, (_, i) => ({ id: `x${i}`, amount: -100 * i, payee: `Shop ${i}` })));
  prototype.put = put;
  w.ok('a few writes at most', lists >= 1 && lists <= 3, lists);
  w.eq('and all of them are on it', Object.keys((await a.db.get('sync', 'state')).dirty).length, 2000);
});

check('a damaged copy on the server is not taken over a good one, and shows as damaged where there is no copy', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', [1, 2].map((n) => ({ id: `t${n}`, title: `Task ${n}` })));
  await settle(w, 'before', a, b);
  await a.store.save('events', { id: 'e1', title: "b doesn't have this yet" });
  await a.syncs();
  const had = a.all();
  const broken = w.server.rows().filter((r) => ['t1', 'e1', 'settings'].includes(r.id)).map((r) => ({ s: r.s, id: r.id, iv: r.iv, ct: spoil(r.ct) }));
  w.server.db.putRecords(broken);
  w.server.log.length = 0;
  a.net.down = true;
  await b.syncs();
  alike(w, 'b keeps its good ones, without the event', b.all(), { ...had, events: {} });
  w.eq('b knows the event is damaged', b.store.damagedKeys(), ['events:e1']);
  await restart(w, b);
  w.eq('b still knows after reopening', b.store.damagedKeys(), ['events:e1']);
  w.eq('nobody sent a damaged copy on', sent(w).filter((r) => broken.some((x) => x.ct === r.ct)), []);
  w.eq('b has a good copy of the others, and sent those', sent(w).map((r) => r.id).sort(), ['settings', 't1']);
  // A device that joins now lacks only the event.
  const c = await join(w, b, 'c');
  await c.syncs();
  w.eq('a new device has the rest, and knows what is damaged', [c.all().tasks, c.store.damagedKeys()], [had.tasks, ['events:e1']]);
  // The device that has it whole sees what the server holds, and mends it without anyone doing anything.
  a.net.down = false;
  const all = await settle(w, 'mended', a, b, c);
  alike(w, 'mended, as it was', all, had);
  w.eq('nobody sent a damaged copy on, in the end', sent(w).filter((r) => broken.some((x) => x.ct === r.ct)), []);
});

check('a record swapped, renamed or put back to an older copy on the server fools no device', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 't1', title: 'Old words' });
  await a.store.save('tasks', { id: 't2', title: 'Another' });
  await a.store.saveSettings({ checkIn: 301 });
  await settle(w, 'before', a, b);
  const row = (key) => { const { s, id, iv, ct } = w.server.db.records.get(key); return { s, id, iv, ct }; };
  const old = [row('tasks:t1'), row('settings:settings')];
  await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'New words' });
  await b.store.saveSettings({ checkIn: 302 });
  const had = await settle(w, 'changed', a, b);

  w.server.db.putRecords([{ ...row('tasks:t2'), id: 't1' }, { ...row('tasks:t1'), id: 't2' }]);
  await a.syncs();
  await b.syncs();
  w.eq('two swapped', [a.all(), b.all(), a.store.damagedKeys(), b.store.damagedKeys()], [had, had, [], []]);

  for (const d of [a, b]) await d.store.save('tasks', { ...find(d, 'tasks', 't2'), title: 'Another one' });
  await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Newer words' });
  const now = await settle(w, 'saved again', a, b);
  w.server.db.putRecords(old);
  await a.syncs();
  alike(w, 'an older copy put back: a sends the newer one again', await onServer(w, a), now);
  await b.syncs();
  await same(w, 'put back', a, b);

  w.server.db.putRecords([{ ...row('tasks:t1'), id: 't9' }, { ...row('tasks:t1'), s: 'life' }]);
  await a.syncs();
  await b.syncs();
  w.eq('one under another name, and one as another kind: nothing readable was added', [a.all(), b.all()], [now, now]);
  w.eq('they count as damaged', [a, b].map((d) => [...d.store.damagedKeys()].sort()), [['life:t1', 'tasks:t9'], ['life:t1', 'tasks:t9']]);
});

check('records of a kind this version does not know are left alone, and fetched once an update knows them', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const row = { s: 'inventedKind', ...(await cx.seal(w.key, 'inventedKind', { id: 'i1', text: 'From a newer version' })) };
  await a.store.save('tasks', { id: 't1', title: 'Beside it' });
  await a.store.save('life', { id: 'l1', text: 'A kind the older version passed over' });
  await a.syncs();
  w.server.db.putRecords([row]);
  await a.store.save('tasks', { id: 't2', title: 'After it' });
  await a.syncs();
  await b.syncs();
  alike(w, 'the rest came', b.all(), a.all());
  w.eq('and it is fine', [b.sync.status().problem, b.store.damagedKeys()], [null, []]);
  const kinds = b.db.STORES.join(',');
  const noted = async (d) => (await d.db.get('sync', 'state'));
  w.eq('both remember that something was passed over', [(await noted(a)).behind, (await noted(b)).behind], [kinds, kinds]);
  const c = await join(w, a, 'c');
  w.eq('so does a device linked now', [(await noted(c)).behind, c.all()], [kinds, a.all()]);
  const at = (await noted(b)).cursor;
  w.server.log.length = 0;
  await restart(w, b);
  w.eq('the same version does not fetch it all again', w.server.asked('pull').map((r) => r.body.since), [at - 1]); // from the last one it read
  w.eq('the server still has it', { s: 'inventedKind', ...w.server.rows().find((r) => r.id === 'i1') }, { ...row, seq: w.server.rows().find((r) => r.id === 'i1').seq });

  // The same device as an older version would have left it: without the kind it passed over.
  for (const [was, change] of [
    ['remembered', (s) => { s.behind = 'categories,tasks,events,settings'; }],
    ['from a version that did not remember', (s) => { delete s.behind; }],
  ]) {
    await b.db.get('sync', 'state');
    b.close();
    await b.tamper((rows) => { rows.life = []; change(rows.sync[0]); });
    await b.open();
    await letIn(w, b);
    await quiet(b);
    alike(w, `${was}: fetched after the update`, b.all(), a.all());
  }
});

/* ---------- Locking and tabs ---------- */

check('locking in the middle of a sync, at any request, loses nothing and leaves nothing readable', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const empty = Object.fromEntries(a.db.STORES.filter((s) => s !== 'settings').map((s) => [s, {}]));
  const want = {};
  for (const after of [false, true]) {
    let hit = true;
    for (let n = 0; hit; n++) {
      const id = `${after ? 'after' : 'before'} ${n}`;
      want[`b ${id}`] = copy(await b.store.save('tasks', { id: `b ${id}`, title: 'From b' }));
      await b.store.saveSettings({ checkIn: 300 + n });
      await b.syncs();
      want[`a ${id}`] = copy(await a.store.save('tasks', { id: `a ${id}`, title: 'From a' }));
      await a.store.saveSettings({ lockAfter: 10 + n });
      await a.store.resetPassphrase(`invented words ${id}`);
      hit = false;
      between(a, async (q) => {
        if (q.n !== n || hit) return q.go();
        hit = true;
        const res = after ? await q.go() : null;
        a.store.lock();
        return res || q.go();
      });
      await a.sync.syncNow();
      clear(a);
      if (hit) {
        const { settings, ...rest } = a.all();
        w.eq(`${id}: locked, with nothing left in memory`, [a.status, rest, settings.settings.checkIn], ['locked', empty, 360]);
        await letIn(w, a);
      }
      const all = await quick(w, id, a, b);
      w.eq(`${id}: everything saved is there`, all.tasks, want);
      w.eq(`${id}: the settings of both`, [all.settings.settings.checkIn, all.settings.settings.lockAfter], [300 + n, 10 + n]);
    }
  }

  // And while the records that came are being opened.
  want.late = copy(await b.store.save('tasks', { id: 'late', title: 'From b' }));
  await b.syncs();
  const subtle = a.frame.contentWindow.SubtleCrypto.prototype;
  const { decrypt } = subtle;
  subtle.decrypt = function lockFirst(...rest) {
    subtle.decrypt = decrypt;
    a.store.lock();
    return decrypt.apply(this, rest);
  };
  await a.sync.syncNow();
  const { settings, ...rest } = a.all();
  w.eq('while opening them: locked, with nothing left in memory', [a.status, rest, settings.settings.checkIn], ['locked', empty, 360]);
  await letIn(w, a);
  w.eq('while opening them: everything saved is there', (await quick(w, 'while opening them', a, b)).tasks, want);
  await settle(w, 'at the end', a, b);
});

check('two tabs of one device and another device end the same', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await a.store.save('tasks', { id: 't1', title: 'From the first tab' });
  await tab.store.save('tasks', { id: 't2', title: 'From the second tab' });
  await Promise.all([a.syncs(), tab.syncs()]);
  let all = await settle(w, 'new in each', a, tab, b);
  w.eq('both', Object.keys(all.tasks).sort(), ['t1', 't2']);
  const last = copy(await tab.store.save('tasks', { ...find(tab, 'tasks', 't1'), title: 'Changed in the other tab' }));
  await b.store.remove('tasks', 't2');
  await Promise.all([a.syncs(), tab.syncs(), b.syncs()]);
  all = await settle(w, 'changed across', a, tab, b);
  w.eq('the changes', [all.tasks.t1, all.tasks.t2.deleted], [last, true]);
  tab.close();
  await restart(w, a);
  alike(w, 'the same after one closes and the other reopens', await settle(w, 'reopened', a, b), all);
});

check('two tabs that come back online together send each change once, and nothing is fetched again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  let slow = 0;
  w.server.fault = async (route, body, go) => {
    await wait((slow += 7) % 20);
    const res = await go();
    await wait((slow += 7) % 20);
    return res;
  };
  w.server.log.length = 0;
  const ids = [];
  for (let i = 0; i < 6; i++) {
    a.net.down = true;
    ids.push(`p${i}`, `q${i}`);
    await a.store.saveMany('tasks', [{ id: `p${i}`, title: 'One' }, { id: `q${i}`, title: 'Another' }]);
    await soon(() => tab.state.tasks.length === ids.length);
    a.net.down = false;
    await Promise.all([a.syncs(), tab.syncs()]);
  }
  const sent = w.server.asked('push').flatMap((r) => r.body.records.map((x) => x.id));
  w.eq('each went out once', sent.sort(), ids.sort());
  w.eq('nothing was fetched from the start', w.server.asked('pull').filter((r) => !r.body.since).length, 0);
  w.server.fault = null;
  await settle(w, 'at the end', a, tab, b);

  // The other tab has gone to sleep in the middle of a sync, and never finishes.
  let asleep = null;
  tab.server = { handle: () => new Promise((resolve) => { asleep = resolve; }) };
  const held = tab.sync.syncNow();
  await soon(() => asleep);
  await a.store.save('tasks', { id: 'late', title: 'Made meanwhile' });
  const waits = a.sync.syncNow();
  await soon(() => a.frame.contentWindow.waitingTimers().includes(10000));
  a.fire(10000);
  await waits;
  w.ok('this one goes ahead after a while', w.server.rows().some((r) => r.id === 'late'));
  asleep(answer(500, {}));
  await held;
  clear(tab);
  await settle(w, 'once it is awake', a, tab, b);
});

check('changes made offline in two tabs both go out after closing them', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  a.net.down = true;
  await a.store.save('tasks', { id: 't1', title: 'From the first tab' });
  await a.db.get('sync', 'state');
  await tab.store.save('tasks', { id: 't2', title: 'From the second tab' });
  await tab.db.get('sync', 'state');
  tab.close();
  a.net.down = false;
  await restart(w, a);
  await a.syncs();
  await b.syncs();
  w.eq('this device has both', Object.keys(a.all().tasks).sort(), ['t1', 't2']);
  w.eq('so does the other device', Object.keys(b.all().tasks).sort(), ['t1', 't2']);
});

check('a change waiting in one tab is not replaced by an older one another tab fetches', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 't1', title: 'As it was' });
  await settle(w, 'before', a, b);
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'The earlier change, on b' });
  await b.syncs();
  a.clock.off = MINUTE;
  const last = copy(await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'The later change, in the first tab' }));
  await tab.syncs();
  await a.syncs();
  await b.syncs();
  w.eq('the later change is on the server', (await onServer(w, a)).tasks.t1, last);
  w.eq('and on this disk', (await onDisk(w, a)).tasks.t1, last);
  w.eq('and on the other device', find(b, 'tasks', 't1'), last);
});

check('a setting changed in one tab reaches the other tab that is open', async (w) => {
  const [a] = await linkedUp(w, 'a');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await tab.store.saveSettings({ lockAfter: 9 });
  for (const d of [tab, a, tab, a]) await d.syncs();
  w.eq('the first tab has it', a.state.settings.lockAfter, 9);
});

check('different settings changed in two tabs before either is sent both stay', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await a.store.saveSettings({ checkIn: 311 });
  await tab.store.saveSettings({ lockAfter: 9 });
  for (const d of [a, tab, b, a, tab, b]) await d.syncs();
  w.eq('both, in both tabs and on the other device', [a, tab, b].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]), [[311, 9], [311, 9], [311, 9]]);
});

check('tabs show what another one saved right away, and tell each other only which records changed', async (w) => {
  const d = await w.ready('d');
  const tab = await d.tab('second tab');
  await tab.unlock();
  const { BroadcastChannel } = d.frame.contentWindow;
  const said = [];
  const post = BroadcastChannel.prototype.postMessage;
  BroadcastChannel.prototype.postMessage = function noted(m) {
    said.push(copy(m));
    return post.call(this, m);
  };
  const shows = async (name) => {
    await soon(() => plain(tab.all()) === plain(d.all()));
    alike(w, name, tab.all(), d.all());
  };
  await d.store.save('tasks', { id: 't1', title: 'Water the marigolds' });
  await shows('a new one');
  await d.store.save('tasks', { ...find(d, 'tasks', 't1'), title: 'Water the turnips' });
  await shows('a change');
  await d.store.remove('tasks', 't1');
  await shows('one deleted');
  await d.store.saveSettings({ lockAfter: 9 });
  await shows('a setting');
  await d.store.saveMany('events', [1, 2, 3].map((n) => ({ id: `e${n}`, title: `Lantern ${n}` })));
  await shows('several at once');
  w.eq('what was said', said.map((m) => m.keys), [['tasks:t1'], ['tasks:t1'], ['tasks:t1'], ['settings:settings'], ['events:e1', 'events:e2', 'events:e3']]);
  w.ok('nothing that was typed was said', !/marigolds|turnips|Lantern/.test(JSON.stringify(said)));
});

check('a tab that was asleep takes in what it missed when it is looked at again', async (w) => {
  const d = await w.ready('d');
  await d.store.saveMany('tasks', [1, 2].map((n) => ({ id: `t${n}`, title: `Task ${n}` })));
  await d.store.saveSettings({ checkIn: 360, lockAfter: 15 });
  const tab = await d.tab('second tab');
  await tab.unlock();
  // What the first tab says isn't heard.
  d.frame.contentWindow.BroadcastChannel.prototype.postMessage = () => {};
  await d.store.save('tasks', { ...find(d, 'tasks', 't1'), title: 'Changed' });
  await d.store.save('events', { id: 'e1', title: 'New' });
  await d.store.saveSettings({ checkIn: 311 });
  // Its own newer change to another setting has to stay.
  await tab.store.saveSettings({ lockAfter: 9 });
  await wait(50);
  w.eq('it missed that', [find(tab, 'tasks', 't1').title, tab.state.events.length], ['Task 1', 0]);
  const doc = tab.frame.contentWindow.document;
  Object.defineProperty(doc, 'visibilityState', { value: 'visible', configurable: true });
  doc.dispatchEvent(new (tab.frame.contentWindow.Event)('visibilitychange'));
  await soon(() => tab.state.events.length);
  w.eq('now it has it', [find(tab, 'tasks', 't1').title, tab.state.events.map((e) => e.title), tab.state.settings.checkIn, tab.state.settings.lockAfter], ['Changed', ['New'], 311, 9]);
});

check('two tabs changing the same record: the later change stays, on the disk and in both', async (w) => {
  const d = await w.ready('d');
  await d.store.save('tasks', { id: 't1', title: 'As it was' });
  const tab = await d.tab('second tab');
  await tab.unlock();
  for (const one of [d, tab]) one.frame.contentWindow.BroadcastChannel.prototype.postMessage = () => {};
  // The first tab hasn't heard of the later change, and the clock was put back since.
  d.clock.off = MINUTE;
  await tab.store.save('tasks', { ...find(tab, 'tasks', 't1'), title: 'The later one' });
  d.clock.off = 0;
  await d.store.save('tasks', { ...find(d, 'tasks', 't1'), title: 'The earlier one' });
  w.eq('in the tab that was too late', find(d, 'tasks', 't1').title, 'The later one');
  await d.store.save('tasks', { ...find(d, 'tasks', 't1'), title: 'After seeing it' });
  tab.close();
  await d.reopen();
  await d.unlock();
  w.eq('on the disk', find(d, 'tasks', 't1').title, 'After seeing it');
});

check('what one tab fetches while another is being unlocked shows in that one too, and is not undone from there', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', [1, 2].map((n) => ({ id: `t${n}`, title: `Task ${n}`, minutes: 5 })));
  await settle(w, 'before', a, b);
  await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'Changed on b' });
  await b.syncs();
  // Each sync fetches the last record once more, so that one would come anyway. The first one is not the last.
  await b.store.save('tasks', { ...find(b, 'tasks', 't2'), title: 'Changed too' });
  await b.syncs();
  const tab = await a.tab('second tab');
  // It has read the disk, and is still opening the records, when the first tab fetches the change.
  const page = tab.frame.contentWindow;
  const { getAll } = page.IDBObjectStore.prototype;
  const { decrypt } = page.SubtleCrypto.prototype;
  let meanwhile = null;
  page.IDBObjectStore.prototype.getAll = function read(...x) {
    const req = getAll.apply(this, x);
    if (this.name === 'tasks') req.addEventListener('success', () => { meanwhile ||= a.syncs().then(() => wait(300)); }); // and hears of it
    return req;
  };
  page.SubtleCrypto.prototype.decrypt = async function later(...x) {
    await meanwhile;
    return decrypt.apply(this, x);
  };
  await letIn(w, tab);
  page.IDBObjectStore.prototype.getAll = getAll;
  page.SubtleCrypto.prototype.decrypt = decrypt;
  w.eq('the first tab fetched it meanwhile', [!!meanwhile, find(a, 'tasks', 't1').title], [true, 'Changed on b']);
  await soon(() => find(tab, 'tasks', 't1').title === 'Changed on b');
  w.eq('the tab that was being unlocked has it', find(tab, 'tasks', 't1').title, 'Changed on b');
  await tab.store.save('tasks', { ...find(tab, 'tasks', 't1'), minutes: 25 });
  for (const d of [tab, a, b]) await d.syncs();
  w.eq('and touching it there keeps it, on every device', [a, b, tab].map((d) => [find(d, 'tasks', 't1').title, find(d, 'tasks', 't1').minutes]), Array(3).fill(['Changed on b', 25]));
});

check('a save that is still waiting its turn shows after locking and unlocking', async (w) => {
  const a = await w.ready('a');
  const subtle = a.frame.contentWindow.SubtleCrypto.prototype;
  const { encrypt } = subtle;
  let go;
  const held = new Promise((resolve) => { go = resolve; });
  subtle.encrypt = async function later(...x) {
    await held;
    return encrypt.apply(this, x);
  };
  const saving = a.store.saveMany('tasks', Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
  a.store.lock();
  const opening = a.store.unlockWithRecovery(a.recovery);
  await wait(300);
  subtle.encrypt = encrypt;
  go();
  await Promise.all([saving, opening]);
  w.eq('all of them are there', a.state.tasks.length, 20);
  await a.store.save('tasks', { ...find(a, 'tasks', 't0'), title: 'Changed after' });
  await a.reopen();
  await a.store.unlockWithRecovery(a.recovery);
  w.eq('and on the disk', [a.state.tasks.length, find(a, 'tasks', 't0').title], [20, 'Changed after']);
});

check('a change made in one tab while another is sending stays on the list', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await a.store.save('tasks', { id: 't1', title: 'First' });
  let once = true;
  w.server.fault = async (route, body, go) => {
    const res = await go();
    if (route === 'push' && once) {
      once = false;
      await tab.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Changed in the other tab meanwhile' });
      await tab.store.save('tasks', { id: 't2', title: 'New in the other tab' });
    }
    return res;
  };
  await a.sync.syncNow();
  w.server.fault = null;
  w.eq('both are still to be sent', Object.keys((await a.db.get('sync', 'state')).dirty).sort(), ['tasks:t1', 'tasks:t2']);
  tab.close();
  await settle(w, 'after', a, b);
  w.eq('they arrive', b.state.tasks.map((t) => t.title).sort(), ['Changed in the other tab meanwhile', 'New in the other tab']);
});

check('a change saved just before the app is killed goes out once it is opened again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  // The record is written first and the note that it still has to be sent after it. Here the app ends in between.
  const { IDBObjectStore } = a.frame.contentWindow;
  const put = IDBObjectStore.prototype.put;
  await new Promise((resolve) => {
    IDBObjectStore.prototype.put = function ended(v) {
      if (this.name !== 'sync') return put.call(this, v);
      a.close();
      resolve();
      return undefined;
    };
    a.store.save('tasks', { id: 't1', title: 'Saved at the last moment' });
  });
  await a.open();
  await letIn(w, a);
  await a.syncs();
  await b.syncs();
  w.eq('what this device kept, the other one gets', b.all().tasks, a.all().tasks);
});

/* ---------- Going by itself ---------- */

// The browser says something happened, or Bearings goes on or off the screen.
const happens = (d, name, on = d.frame.contentWindow) => on.dispatchEvent(new (d.frame.contentWindow.Event)(name));
const show = (d, how) => {
  const doc = d.frame.contentWindow.document;
  Object.defineProperty(doc, 'visibilityState', { value: how, configurable: true });
  happens(d, 'visibilitychange', doc);
};

// Waits until this is so, for what a device does without anyone holding on to it. Gives up after ten seconds.
async function soon(look) {
  for (let i = 0; i < 1000; i++) {
    if (await look()) return true;
    await wait(10);
  }
  return false;
}

check('changes go out and come in by themselves: soon after saving, every half minute, back online, and on leaving', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const titles = (d) => d.state.tasks.map((t) => t.title);
  let drawn = []; // what b had the last time its screen was told to draw again
  b.store.subscribe(() => { drawn = titles(b); });
  show(a, 'visible');
  show(b, 'visible');
  await quiet(a);
  await quiet(b);
  await a.store.save('tasks', { id: 't1', title: 'One' });
  w.eq('it waits a moment first', [a.sync.status().waiting, a.sync.status().busy], [1, false]);
  a.fire(1500);
  await quiet(a);
  w.eq('sent soon after saving', a.sync.status().waiting, 0);
  b.fire(30000);
  await quiet(b);
  w.eq('fetched by the look every half minute, and on the screen', [titles(b), drawn], [['One'], ['One']]);

  a.net.down = true;
  await a.store.save('tasks', { id: 't1', title: 'Two' });
  a.fire(1500);
  await quiet(a);
  w.eq('offline it waits', [a.sync.status().problem, a.sync.status().waiting], ['offline', 1]);
  a.net.down = false;
  happens(a, 'online');
  await quiet(a);
  w.eq('sent on coming back online', [a.sync.status().problem, a.sync.status().waiting], [null, 0]);

  show(b, 'hidden');
  await quiet(b);
  w.server.log.length = 0;
  b.fire(30000);
  await quiet(b);
  w.eq('it does not look while out of sight', w.server.log.length, 0);
  show(b, 'visible');
  await quiet(b);
  w.eq('fetched on coming back on screen', titles(b), ['Two']);

  await a.store.save('tasks', { id: 't1', title: 'Three' });
  show(a, 'hidden');
  await quiet(a);
  w.eq('sent on leaving the app', a.sync.status().waiting, 0);
  b.store.lock();
  await letIn(w, b);
  await quiet(b);
  w.eq('fetched on unlocking', titles(b), ['Three']);
  await same(w, 'at the end', a, b);
});

check('what Settings says about sync is true: offline, with a server in trouble, and while new keys wait', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  show(a, 'visible');
  await quiet(a);
  await b.syncs();
  const says = (name, words) => w.ok(`${name}: it says so`, words.test(a.sync.describe()), a.sync.describe());
  says('all well', /^On\. Last synced at [^.]+\.$/);
  a.net.down = true;
  await a.store.save('tasks', { id: 't1', title: 'One' });
  await a.syncs();
  says('offline', /couldn't be reached at [^.]+\. 1 change is waiting to go out\. Bearings keeps trying\.$/);
  a.net.down = false;
  await a.store.save('tasks', { id: 't2', title: 'Two' });
  w.server.fault = () => answer(500, { error: 'server' });
  await a.syncs();
  says('a server in trouble', /the sync server had a problem at [^.]+\. 2 changes are waiting to go out\. Bearings keeps trying\.$/);

  // Only the part that takes new keys is in trouble: the records go, and it doesn't say all is done.
  w.server.fault = (route, body, go) => (route.startsWith('keys/') ? answer(500, { error: 'server' }) : go());
  await a.store.resetPassphrase('another invented passphrase');
  await a.syncs();
  w.eq('the records still go out', [a.sync.status().problem, a.sync.status().waiting, w.server.rows().filter((r) => r.s === 'tasks').length], [null, 0, 2]);
  says('new keys that are waiting', /^On\. Last synced at [^.]+\. Your new passphrase or recovery key hasn't reached your other devices yet\.$/);
  w.server.fault = null;
  show(a, 'hidden');
  await quiet(a);
  w.eq('with nothing else to send, they go when the app is left', [a.sync.status().keysWaiting, w.server.asked('keys/put').at(-1).status], [false, 200]);
  says('all well again', /^On\. Last synced at [^.]+\.$/);
  await b.sync.syncNow();
  w.ok('the other device has them', b.store.keyNews()?.pass > 0);
  w.eq('and does not say they still have to go out from there', b.sync.status().keysWaiting, false);
});

check('what could not be saved here is not called synced, and comes again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  const before = b.sync.status().lastOk;
  b.clock.off += MINUTE;
  await a.store.save('tasks', { id: 't1', title: 'No room for this' });
  await a.syncs();
  const P = b.frame.contentWindow.IDBObjectStore.prototype;
  const { put } = P;
  P.put = function full(...x) {
    const req = put.apply(this, x);
    if (this.name === 'tasks') {
      P.put = put;
      this.transaction.abort();
    }
    return req;
  };
  await b.sync.syncNow();
  w.eq('it is not here', b.state.tasks, []);
  w.eq('and that is not called synced', [b.sync.status().lastOk, b.sync.status().problem !== null], [before, true]);
  w.ok('nor blamed on the server', /^On, but something on this device stopped it at [^.]+\. It may be out of space\. Bearings keeps trying\.$/.test(b.sync.describe()), b.sync.describe());
  await settle(w, 'the next time', a, b);
});

check('erasing the copy on the server is only called done when it is', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 't1', title: 'Still on the server' });
  await a.syncs();
  await b.syncs();
  const had = w.server.rows();
  w.server.fault = (route, body, go) => (route === 'reset' ? answer(500, { error: 'server' }) : go());
  await w.refuses('a server in trouble', a.sync.turnOff({ erase: true }), "didn't accept that");
  w.server.fault = null;
  a.net.down = true;
  await w.refuses('offline', a.sync.turnOff({ erase: true }), "couldn't reach the sync server");
  a.net.down = false;
  w.eq('sync is still on, and the copy is there', [a.sync.status().on, w.server.rows()], [true, had]);
  await a.sync.turnOff({ erase: true });
  w.eq('then it is off and gone', [a.sync.status().on, w.server.rows()], [false, []]);
  await b.syncs();
  w.eq('the other device stops, and keeps what it has', [b.sync.status().problem, b.state.tasks.length], ['erased', 1]);
});

check('a setting that another device sent over ours by a hair goes out again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  await b.store.saveSettings({ checkIn: 400 });
  let once = false;
  between(b, async (q) => {
    if (q.route === 'push' && !once) {
      once = true; // b has fetched already, so what it sends doesn't have this one in it
      await a.store.saveSettings({ lockAfter: 33 });
      await a.syncs();
    }
    return q.go();
  });
  await b.syncs();
  clear(b);
  // Something else goes after it, or this would be the last thing the server got, which is always looked at twice.
  await b.store.save('tasks', { id: 't1', title: 'After it' });
  await b.syncs();
  w.ok('it happened', once);
  const { settings } = (await quick(w, 'afterwards', a, b)).settings;
  w.eq('both changes are there', [settings.checkIn, settings.lockAfter], [400, 33]);
  await settle(w, 'at the end', a, b);
});

/* ---------- The passphrase and recovery key on every device ---------- */

const NEW = 'another invented passphrase';
const NEWER = 'a third invented passphrase';

// The wrapped keys a device has on disk, without what's only its own.
async function keysOf(d) {
  const { kdf, byPass, byRecovery, passAt, recAt } = await d.db.get('vault', 'vault');
  return copy({ kdf, byPass, byRecovery, passAt, recAt });
}
async function sameKeys(w, what, ...devices) {
  const want = await keysOf(devices[0]);
  for (const d of devices.slice(1)) w.eq(`${what}: ${d.name} has the same keys as ${devices[0].name}`, await keysOf(d), want);
}

check('a new passphrase reaches the other devices, open or locked, and the old one stops working there', async (w) => {
  const [a, b, c, e] = await linkedUp(w, 'a', 'b', 'c', 'e');
  for (const d of [b, c, e]) await d.syncs();
  c.store.lock(); // locked, with Bearings on screen
  await e.db.get('sync', 'state');
  e.close(); // not running at all
  await a.store.changePassphrase(PASS, NEW);
  await a.syncs();
  await b.syncs();
  w.ok('b says it changed', b.store.keyNews()?.pass > 0);
  b.store.lock();
  await c.sync.lookForKeys();
  await e.open();
  await e.sync.lookForKeys();
  await sameKeys(w, 'changed', a, b, c, e);
  for (const d of [b, c, e]) {
    await w.refuses(`${d.name}, the old passphrase`, d.unlock(PASS), "didn't work");
    await d.unlock(NEW);
  }
  await settle(w, 'open with the new one', a, b, c, e);
});

check('keys changed on two devices while offline: each kind goes to its later change, whichever syncs first', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  let pass = PASS;
  let n = 0;
  for (const first of [a, b]) {
    // One changes the passphrase and the other the recovery key: both stay.
    a.clock.off = ++n * MINUTE;
    b.clock.off = ++n * MINUTE;
    a.net.down = true;
    b.net.down = true;
    pass = `${NEW} ${n}`;
    await a.store.resetPassphrase(pass);
    const next = await b.store.newRecoveryKey(n === 2 ? PASS : `${NEWER} ${n - 2}`);
    await next.use();
    const [mine, theirs] = [await keysOf(a), await keysOf(b)];
    a.net.down = false;
    b.net.down = false;
    const order = first === a ? [a, b, a, b] : [b, a, b, a];
    for (const d of order) await d.syncs();
    await sameKeys(w, `different ones, ${first.name} first`, a, b);
    w.eq(`different ones, ${first.name} first: both changes`, await keysOf(a), { ...mine, byRecovery: theirs.byRecovery, recAt: theirs.recAt });

    // Both change the passphrase: the later one, from b.
    a.net.down = true;
    b.net.down = true;
    await a.store.resetPassphrase(`${NEW} again ${n}`);
    pass = `${NEWER} ${n}`;
    await b.store.resetPassphrase(pass);
    const later = await keysOf(b);
    a.net.down = false;
    b.net.down = false;
    for (const d of order) await d.syncs();
    await sameKeys(w, `the same one, ${first.name} first`, a, b);
    w.eq(`the same one, ${first.name} first: the later change`, await keysOf(a), later);
    a.store.lock();
    await w.refuses(`${first.name} first: the earlier passphrase on a`, a.unlock(`${NEW} again ${n}`), "didn't work");
    await a.unlock(pass);
    b.store.lock();
    await b.store.unlockWithRecovery(next.code);
    a.store.lock();
    await a.store.unlockWithRecovery(next.code);
    w.recovery = next.code;
  }
  await settle(w, 'at the end', a, b);
});

check('two devices sending new keys at the same moment both get through', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  await a.store.resetPassphrase(NEW);
  await (await b.store.newRecoveryKey(PASS)).use();
  const [mine, theirs] = [await keysOf(a), await keysOf(b)];
  let once = false;
  between(a, async (q) => {
    if (q.route === 'keys/put' && !once) {
      once = true;
      await b.syncs(); // b gets in between a's look and a's sending
    }
    return q.go();
  });
  w.server.log.length = 0;
  await a.sync.syncNow(); // once: it has to sort it out by itself
  clear(a);
  w.ok('the server turned the first try away', w.server.asked('keys/put').some((r) => r.status === 409));
  await b.syncs();
  await sameKeys(w, 'after', a, b);
  w.eq('both changes', await keysOf(b), { ...theirs, kdf: mine.kdf, byPass: mine.byPass, passAt: mine.passAt });
  await same(w, 'after', a, b);
});

check('a passphrase changed again while the last one is on its way still goes out', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  await a.store.resetPassphrase(NEW);
  let once = false;
  between(a, async (q) => {
    const res = await q.go();
    if (q.route === 'keys/put' && !once) {
      once = true;
      await a.store.resetPassphrase(NEWER);
    }
    return res;
  });
  await a.sync.syncNow();
  clear(a);
  w.ok('it happened', once);
  w.eq('it says one is still waiting', a.sync.status().keysWaiting, true);
  await a.sync.syncNow();
  await b.syncs();
  await sameKeys(w, 'afterwards', a, b);
  b.store.lock();
  await b.unlock(NEWER);
  await settle(w, 'at the end', a, b);
});

check('a locked device looks for a new passphrase by itself: back online, on screen again, on starting and on locking', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  show(b, 'hidden');
  const looks = {
    'back online': () => happens(b, 'online'),
    'on screen again': () => show(b, 'visible'),
    'on starting': () => b.reopen(),
    'on locking': () => b.store.lock(),
  };
  let n = 0;
  for (const [when, act] of Object.entries(looks)) {
    if (when === 'on locking') {
      await letIn(w, b);
      await quiet(b);
    } else b.store.lock();
    await b.sync.lookForKeys(); // the one that locking starts, so it can't be what finds the next
    await a.store.resetPassphrase(`${NEW} ${++n}`);
    await a.syncs();
    const want = plain(await keysOf(a));
    await act();
    w.ok(`${when}: it has the new one`, await soon(async () => plain(await keysOf(b)) === want), 'it kept the old one');
    // A locked device can say who it is only for this, and has nothing left to ask for more with.
    const asked = w.server.asked('notify/key').length;
    await w.refuses(`${when}: nothing else is asked of the server`, b.sync.serverCall('notify/key', {}), 'Bearings is locked');
    w.eq(`${when}: nor sent`, w.server.asked('notify/key').length, asked);
  }
  await b.unlock(`${NEW} ${n}`);
  await settle(w, 'at the end', a, b);
});

check('a server that never answers holds up no lock screen, and is asked again', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  b.store.lock();
  await b.sync.lookForKeys();
  w.eq('it was reached, so nothing can have been missed', b.sync.mayBeBehind(), false);
  b.net.down = true;
  await b.sync.lookForKeys();
  w.eq('offline, something may have been', b.sync.mayBeBehind(), true);
  b.net.down = false;
  await a.store.resetPassphrase(NEW);
  await a.syncs();

  const page = b.frame.contentWindow;
  const { fetch } = page;
  let [asked, limit, giveUp] = [false, null, () => {}];
  page.AbortSignal.timeout = (ms) => {
    const c = new page.AbortController();
    limit = ms;
    giveUp = () => c.abort();
    return c.signal;
  };
  page.fetch = (url, o) => new Promise((_, no) => {
    asked = true;
    o.signal?.addEventListener('abort', () => no(new TypeError('Aborted')));
  });
  const went = (work) => Promise.race([work.then(() => 'went on'), wait(3000).then(() => 'stuck')]);
  const look = b.sync.lookForKeys({ wait: 1500 });
  b.fire(1500);
  w.eq('the lock screen goes on after the time it was given', await went(look), 'went on');
  w.ok('the server was asked', await soon(() => asked), 'it was not');
  w.ok('for ten seconds at most', limit > 0 && limit <= 10000, String(limit));
  giveUp();
  page.fetch = fetch;
  await went(b.sync.lookForKeys());
  await went(b.sync.lookForKeys());
  await sameKeys(w, 'once it answers again', a, b);
});

check('a key box that belongs to another Bearings is never looked into', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  // As when a tab on an older version writes its own notes back after a restore in another: what's in that
  // box would be keys to other data, and this device could never be opened again.
  await b.db.get('sync', 'state');
  b.close();
  await a.store.resetPassphrase(NEW);
  await a.syncs();
  await b.tamper((rows) => { rows.sync.find((r) => r.id === 'state').boxFor -= 1; });
  await b.open();
  w.server.log.length = 0;
  await b.sync.lookForKeys();
  w.eq('it is not asked for', w.server.asked('keys/get').length, 0);
  w.eq('and says it may have missed something', b.sync.mayBeBehind(), true);
  await b.unlock(PASS);
  await settle(w, 'open again', a, b);
  await sameKeys(w, 'open again', a, b);
});

check('a damaged key box locks nobody out, and the next new passphrase still gets through', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  const had = await keysOf(b);
  b.store.lock();
  const box = JSON.parse(w.server.db.getMeta('keys'));
  w.server.db.setMeta('keys', JSON.stringify({ ...box, ct: spoil(box.ct), at: box.at + 1 }));
  await b.sync.lookForKeys();
  w.eq('a locked device keeps the keys it has', await keysOf(b), had);
  await b.unlock(PASS);
  await a.syncs();
  w.eq('so does an open one', await keysOf(a), had);
  w.eq('and the records still sync', [a.sync.status().problem, b.sync.status().problem], [null, null]);
  await a.store.changePassphrase(PASS, NEW);
  await a.syncs();
  await b.syncs();
  await sameKeys(w, 'after a new passphrase', a, b);
  b.store.lock();
  await b.unlock(NEW);
  await settle(w, 'after a new passphrase', a, b);
});

check('a locked device notes a key box it cannot read, and forgets that once it can', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  const secret = await cx.keyBoxSecret(w.key);
  const readable = w.server.db.getMeta('keys');
  const box = JSON.parse(readable);
  w.server.db.setMeta('keys', JSON.stringify({ ...box, ...(await cx.sealKeyBox(secret, { version: 1, pass: { at: Date.now(), kdf: { name: 'Another-way', salt: 'AAAA', rounds: 600000 }, byPass: { iv: 'AAAA', key: 'AAAA' } } })), at: box.at + 1 }));
  b.store.lock();
  await b.sync.lookForKeys();
  w.eq('the lock screen can say so', [b.sync.status().keysNewer, b.sync.mayBeBehind()], [true, false]);
  await b.unlock(PASS);
  await quiet(b);

  // As left by a version that knew fewer ways than this one, which can read what's there now.
  await b.db.get('sync', 'state');
  b.close();
  const now = JSON.parse(w.server.db.getMeta('keys'));
  w.server.db.setMeta('keys', JSON.stringify({ ...JSON.parse(readable), at: now.at }));
  await b.tamper((rows) => { rows.sync.find((r) => r.id === 'state').keysNewer = `${now.at} for 1`; });
  await b.open();
  w.eq('after the update it does not say so any more', b.sync.status().keysNewer, false);
  await b.sync.lookForKeys();
  w.eq('nor on the disk, once it has looked', (await b.db.get('sync', 'state')).keysNewer, null);
  await b.unlock(PASS);
  await b.store.changePassphrase(PASS, NEW);
  for (const d of [b, a]) await d.syncs();
  await sameKeys(w, 'a passphrase changed here goes out again', b, a);
});

check('a key box written in a way this version does not know is left as it is', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  const secret = await cx.keyBoxSecret(w.key);
  const box = JSON.parse(w.server.db.getMeta('keys'));
  const newer = JSON.stringify({ ...box, ...(await cx.sealKeyBox(secret, { version: 99, somethingNew: true })), at: box.at + 1 });
  w.server.db.setMeta('keys', newer);
  await a.syncs();
  await b.syncs();
  w.eq("the newer version's box is still there", w.server.db.getMeta('keys'), newer);
  w.ok('Settings says what to do', a.sync.describe().includes('A newer Bearings changed your passphrase or recovery key'), a.sync.describe());
  // A change made here can't replace it either, or an old passphrase could take the place of a new one.
  await a.store.changePassphrase(PASS, NEW);
  await a.syncs();
  b.store.lock();
  await b.sync.lookForKeys();
  w.eq('nor after a change here', w.server.db.getMeta('keys'), newer);
  await b.store.unlockWithRecovery(w.recovery);
  await a.store.save('tasks', { id: 't1', title: 'Records still go' });
  await a.syncs();
  await b.syncs();
  w.eq('the records are the same on both', b.all(), a.all());
});

/* ---------- Records the server won't take ---------- */

check('one record the server refuses does not stop the others from going out', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 'huge', title: 'Too long for the server', notes: 'x'.repeat(800000) });
  await a.store.save('tasks', { id: 't1', title: 'An ordinary one' });
  await a.syncs();
  await a.store.save('tasks', { id: 't2', title: 'One made later' });
  await a.syncs();
  await b.syncs();
  w.eq('the huge one is still here', find(a, 'tasks', 'huge').notes.length, 800000);
  w.eq('the ordinary ones reached the other device', ['t1', 't2'].map((id) => find(b, 'tasks', id)?.title), ['An ordinary one', 'One made later']);
  const s = a.sync.status();
  w.eq('it says so, and that all else is well', [s.problem, s.waiting, s.refused], [null, 0, ['tasks:huge']]);
  w.ok('in plain words', a.sync.describe().endsWith("1 task couldn't be sent to your other devices. It may be too long. Shorten it, and Bearings tries again."), a.sync.describe());
  // The same one isn't tried every half minute, but it is after an hour.
  w.server.log.length = 0;
  await a.syncs();
  await restart(w, a);
  w.eq('not tried again and again', w.server.asked('push').length, 0);
  a.clock.off = 61 * MINUTE;
  await a.syncs();
  w.eq('tried again an hour later', w.server.asked('push').map((r) => r.body.records.map((x) => x.id)), [['huge']]);
  // Others that go with it, and a new passphrase.
  await a.store.saveMany('events', Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, title: `Event ${i}` })));
  await a.store.save('tasks', { ...find(a, 'tasks', 'huge'), title: 'Still too long' });
  await a.store.changePassphrase(PASS, 'another invented test phrase');
  await a.syncs();
  w.eq('the new passphrase went out', a.sync.status().keysWaiting, false);
  await b.syncs();
  w.eq('and so did the rest', b.state.events.length, 30);
  await a.store.save('tasks', { id: 'huge', title: 'Shorter now', notes: '' });
  const all = await settle(w, 'once it is shorter', a, b);
  w.eq('it arrives', [all.tasks.huge.title, a.sync.status().refused], ['Shorter now', []]);
});

check('a server that refuses everything is said to have a problem, and nothing is given up on', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  w.server.fault = (route, body, go) => (route === 'push' ? answer(400, { error: 'bad-records' }) : go());
  await a.store.saveMany('tasks', Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
  await a.sync.syncNow();
  w.eq('it says so', a.sync.status().problem, 'server');
  w.ok('without asking for ever', w.server.asked('push').length < 60, w.server.asked('push').length);
  w.server.fault = null;
  const all = await settle(w, 'after', a, b);
  w.eq('all of it arrives', Object.keys(all.tasks).length, 60);
});

check('long records that are too much for one request go out in several', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  // Each is well within what the server takes, but all of them together are not.
  await a.store.saveMany('life', Array.from({ length: 30 }, (_, i) => ({ id: `l${i}`, text: `${i} ${'x'.repeat(300000)}` })));
  await a.syncs();
  await b.syncs();
  w.ok('each one is small enough', (await Promise.all(a.state.life.map((r) => a.store.localBox('life', r.id)))).every((x) => x.ct.length < 1000000));
  w.eq('they all reached the other device', b.state.life.length, 30);
});

/* ---------- Anything, in any order ---------- */

// The same numbers for the same seed (mulberry32), so what failed can be run again.
function dice(seed) {
  let t = seed;
  const next = () => {
    t = (t + 0x6D2B79F5) | 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, one: (xs) => xs[below(xs.length)] };
}

const STEPS = 130;
const KINDS = ['tasks', 'events', 'life'];
const OFFS = [0, 0, 2 * DAY, -2 * DAY, 5 * YEAR, -9 * YEAR, 100 * YEAR];

// What should be there in the end: for each record the latest change, and for each setting too.
// Two changes with the same time are told apart the way merge.js says: by the sealed text, or for
// settings by the value.
class Model {
  constructor(all) {
    const { settings, ...rest } = copy(all);
    this.recs = rest;
    this.ct = {};
    this.settings = settings.settings;
    this.at = {};
  }

  async saved(d, s, id) {
    const rec = find(d, s, id);
    const { ct } = await d.store.localBox(s, id);
    const had = this.recs[s][id];
    if (had && (had.updatedAt > rec.updatedAt || (had.updatedAt === rec.updatedAt && this.ct[`${s}:${id}`] > ct))) return;
    this.recs[s][id] = rec;
    this.ct[`${s}:${id}`] = ct;
  }

  set(d, k) {
    const now = d.state.settings;
    this.settings.updatedAt = Math.max(this.settings.updatedAt, now.updatedAt);
    const had = this.at[k] ?? 0;
    if (had > now.at[k] || (had === now.at[k] && plain(this.settings[k]) > plain(now[k]))) return;
    this.settings[k] = now[k];
    this.at[k] = now.at[k];
  }
}

for (const seed of [11, 38, 1224]) {
  check(`three devices doing anything in any order end the same, with the latest of every change (seed ${seed})`, async (w) => {
    const r = dice(seed);
    const devices = await linkedUp(w, 'a', 'b', 'c');
    await settle(w, `seed ${seed}, at the start`, ...devices);
    const model = new Model(devices[0].all());
    const undo = new Map(); // the latest change on each device, for Undo
    const steps = [];
    let n = 0;

    const changing = async (d, s, ids, work) => {
      undo.set(d, (await d.store.recordChanges(work)).changes);
      for (const id of ids) await model.saved(d, s, id);
    };
    const pickOne = (d, s) => (d.state[s].length ? r.one(d.state[s].map((x) => x.id).sort()) : null);
    // Runs a sync in which something happens at one of its requests.
    const during = async (d, what) => {
      const at = r.below(4);
      const after = r.below(2);
      let ended;
      const end = new Promise((resolve) => { ended = resolve; });
      between(d, async (q) => {
        if (q.n !== at) return q.go();
        if (after) await q.go();
        if (what === 'close') {
          d.close();
          ended();
        }
        if (what === 'lock') d.store.lock();
        return cutOff();
      });
      await Promise.race([d.sync.syncNow(), end]);
      clear(d);
      if (!d.frame) await d.open();
      return `${what} ${after ? 'after' : 'before'} request ${at}`;
    };

    const DO = {
      add: async (d) => { const s = r.one(KINDS); const id = `${d.name}${++n}`; await changing(d, s, [id], () => d.store.save(s, { id, title: `New ${n}` })); return `${s}:${id}`; },
      // The same id made on every device, as an import does.
      clash: async (d) => { const id = `same${r.below(6)}`; await changing(d, 'transactions', [id], () => d.store.save('transactions', { ...find(d, 'transactions', id), id, payee: `${d.name} ${++n}` })); return id; },
      change: async (d) => {
        const s = r.one(KINDS);
        const id = pickOne(d, s);
        if (id) await changing(d, s, [id], () => d.store.save(s, { ...find(d, s, id), deleted: undefined, title: `Changed ${++n}` }));
        return `${s}:${id}`;
      },
      many: async (d) => {
        const s = r.one(KINDS);
        const ids = [...new Set([pickOne(d, s), `${d.name}${++n}`, `${d.name}${++n}`])].filter(Boolean);
        await changing(d, s, ids, () => d.store.saveMany(s, ids.map((id) => ({ ...find(d, s, id), id, title: `Many ${n}` }))));
        return `${s}:${ids}`;
      },
      remove: async (d) => { const s = r.one(KINDS); const id = pickOne(d, s); if (id) await changing(d, s, [id], () => d.store.remove(s, id)); return `${s}:${id}`; },
      undo: async (d) => {
        const changes = undo.get(d);
        undo.delete(d);
        if (!changes) return 'nothing';
        const since = changes.some((c) => find(d, c.store, c.id)?.updatedAt !== c.after);
        let refused = false;
        await d.store.revert(changes).catch((err) => { if (!err.plain) throw err; refused = true; });
        w.eq(`seed ${seed}: Undo refuses only what changed since`, refused, since);
        if (!refused) for (const c of changes) await model.saved(d, c.store, c.id);
        return refused ? 'refused' : changes.map((c) => c.id).join();
      },
      setting: async (d) => { const k = r.one(['checkIn', 'lockAfter', 'weekStart']); await d.store.saveSettings({ [k]: ++n }); model.set(d, k); return k; },
      net: async (d) => { d.net.down = !d.net.down; return d.net.down ? 'offline' : 'online'; },
      clock: async (d) => { d.clock.off = r.one(OFFS); return `${d.clock.off / DAY} days`; },
      sync: async (d) => { await d.syncs(); return ''; },
      timers: async (d) => { d.fire(1500); return ''; },
      reopen: async (d) => { await d.db.get('sync', 'state'); await d.reopen(); return ''; },
      lock: async (d) => { d.store.lock(); return ''; },
      lose: (d) => during(d, 'lose'),
      lockDuring: (d) => during(d, 'lock'),
      closeDuring: (d) => during(d, 'close'),
    };
    const OFTEN = { add: 5, clash: 4, change: 8, many: 2, remove: 3, undo: 4, setting: 4, net: 5, clock: 3, sync: 10, timers: 3, reopen: 2, lock: 2, lose: 5, lockDuring: 2, closeDuring: 3 };
    const bag = Object.entries(OFTEN).flatMap(([k, times]) => Array(times).fill(k));

    for (let i = 0; i < STEPS; i++) {
      const d = r.one(devices);
      if (d.status === 'locked') await letIn(w, d);
      await quiet(d);
      const what = r.one(bag);
      steps.push(`${d.name} ${what} ${await DO[what](d)}`.trim());
      if (d.status === 'open') await quiet(d);
    }
    for (const d of devices) {
      d.net.down = false;
      if (d.status === 'locked') await letIn(w, d);
      await quiet(d);
    }
    const { settings, ...recs } = await settle(w, `seed ${seed}, at the end`, ...devices);
    alike(w, `seed ${seed}: every record is the latest change`, recs, model.recs);
    const { at, ...values } = settings.settings;
    const { at: gone, ...wanted } = model.settings;
    w.eq(`seed ${seed}: every setting is the latest change`, [values, Object.fromEntries(Object.keys(model.at).map((k) => [k, at?.[k]]))], [wanted, model.at]);
    if (w.results.some((x) => !x.ok)) w.add(`seed ${seed}: the steps, for finding out why`, false, steps.slice(-40).join(' / '), '');
  });
}

/* ---------- A tab that's still on the version that's live ---------- */

async function liveTab(w, d) {
  d.app = '../was/';
  const old = await d.tab('live version');
  d.app = '../';
  await letIn(w, old);
  await quiet(old);
  return old;
}
const online = (d) => d.frame.contentWindow.dispatchEvent(new (d.frame.contentWindow.Event)('online'));

for (const kind of ['a task', 'a setting']) {
  check(`${kind} changed twice, the second time offline, with a tab on the live version behind it`, async (w) => {
    const [a, b] = await linkedUp(w, 'a', 'b');
    const N = 8;
    await a.store.saveMany('tasks', Array.from({ length: N }, (_, i) => ({ id: `t${i}`, title: 'As it was' })));
    await a.syncs();
    const old = await liveTab(w, a);
    await old.syncs();
    await a.syncs();
    const get = (d, i) => (kind === 'a task' ? find(d, 'tasks', `t${i}`).title : d.state.settings.checkIn);
    const want = (i, n) => (kind === 'a task' ? `Change ${n}` : 400 + i * 2 + n);
    const set = (i, n) => (kind === 'a task' ? a.store.save('tasks', { ...find(a, 'tasks', `t${i}`), title: want(i, n) }) : a.store.saveSettings({ checkIn: want(i, n) }));
    const { below } = dice(77);
    w.server.fault = async (route, body, go) => { await wait(10 + below(30)); const res = await go(); await wait(10 + below(30)); return res; };
    const lost = [];
    for (let i = 0; i < N; i++) {
      await set(i, 1);
      a.fire(1500);
      await quiet(a);
      a.net.down = true;
      await set(i, 2);
      a.net.down = false;
      online(a); // the browser tells both tabs at once
      online(old);
      await quiet(a);
      await quiet(old);
      await a.syncs();
      await b.syncs();
      if (get(a, i) !== want(i, 2) || get(b, i) !== want(i, 2)) lost.push(i);
    }
    w.server.fault = null;
    w.eq('rounds where the second change is gone', lost, []);
  });

  check(`${kind} changed here after another device did, and a tab on the live version comes back online with this one`, async (w) => {
    const [a, b] = await linkedUp(w, 'a', 'b');
    await a.store.save('tasks', { id: 't1', title: 'As it was' });
    await a.syncs();
    await b.syncs();
    const old = await liveTab(w, a);
    await old.syncs();
    await a.syncs();
    await b.store.save('tasks', { ...find(b, 'tasks', 't1'), title: 'Earlier, on b' });
    await b.store.saveSettings({ lockAfter: 33 });
    await b.syncs();
    a.net.down = true;
    a.clock.off = MINUTE;
    if (kind === 'a task') await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Later, here' });
    else await a.store.saveSettings({ checkIn: 300 });
    a.net.down = false;
    between(a, async ({ go }) => { const res = await go(); await wait(150); return res; }); // the other tab is faster
    online(a);
    online(old);
    await quiet(a);
    await quiet(old);
    clear(a);
    for (const d of [a, old, b, a, b]) await d.syncs();
    if (kind === 'a task') w.eq('the later change stays, here and there', [a, b].map((d) => find(d, 'tasks', 't1').title), ['Later, here', 'Later, here']);
    else w.eq('both changes stay, here and there', [a, b].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]), [[300, 33], [300, 33]]);
  });
}

check('what a tab on the live version fetched shows in every tab of this version', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.saveMany('tasks', ['t1', 't2'].map((id) => ({ id, title: 'As it was', minutes: 5 })));
  await a.syncs();
  await b.syncs();
  const a2 = await a.tab('a2');
  await letIn(w, a2);
  await quiet(a2);
  const old = await liveTab(w, a);
  for (const d of [old, a, a2]) await d.syncs();
  for (const id of ['t1', 't2']) {
    await b.store.save('tasks', { ...find(b, 'tasks', id), title: 'Changed on b' });
    await b.syncs();
  }
  for (const d of [old, a, a2]) await d.syncs();
  await wait(100);
  w.eq('it shows in both', [a, a2].map((d) => find(d, 'tasks', 't1').title), ['Changed on b', 'Changed on b']);
  await a2.store.save('tasks', { ...find(a2, 'tasks', 't1'), minutes: 25 });
  for (const d of [a2, a, b]) await d.syncs();
  w.eq('and a change there keeps it', [find(b, 'tasks', 't1').title, find(b, 'tasks', 't1').minutes], ['Changed on b', 25]);
});
