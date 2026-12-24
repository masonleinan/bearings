// Sync: several devices and the server, compared by everything they hold rather than by counts.

import { check, gap, answer, plain, PASS } from './kit.js';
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

gap('a setting nobody touched on one device does not undo a change to it on another', 'found', async (w) => {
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
  w.eq('b has the first page so far', [b.sync.status().problem, b.state.transactions.length], ['offline', 500]);
  clear(b);
  await restart(w, b);
  const all = await settle(w, 'all of them', a, b);
  w.eq('every one, exactly', all.transactions, Object.fromEntries(made.map((r) => [r.id, r])));
});

/* ---------- The server starting over ---------- */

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

gap('after the server is put back to an earlier copy, a change made then reaches the other device', 'found', async (w) => {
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
  await a.syncs();
  await b.syncs();
  w.eq('a keeps its good ones', [a.all(), a.store.damagedKeys()], [had, []]);
  alike(w, 'b keeps its good ones, without the event', b.all(), { ...had, events: {} });
  w.eq('b knows the event is damaged', b.store.damagedKeys(), ['events:e1']);
  const c = await join(w, a, 'c');
  await c.syncs();
  w.eq('a new device has the rest', [c.all().tasks, c.all().categories], [{ t2: had.tasks.t2 }, had.categories]);
  w.eq('and knows which are damaged', [...c.store.damagedKeys()].sort(), ['events:e1', 'settings:settings', 'tasks:t1']);
  await restart(w, b);
  w.eq('b still knows after reopening', b.store.damagedKeys(), ['events:e1']);
  w.eq('nobody sent a damaged copy on', sent(w).filter((r) => broken.some((x) => x.ct === r.ct)), []);
  // Saved again where they're good, they're good everywhere.
  await a.store.save('tasks', { ...find(a, 'tasks', 't1'), title: 'Saved again' });
  await a.store.save('events', { ...find(a, 'events', 'e1'), title: 'Saved again' });
  await a.store.saveSettings({ checkIn: 401 });
  const all = await settle(w, 'saved again', a, b, c);
  w.eq('mended', [all.tasks.t1.title, all.events.e1.title, all.settings.settings.checkIn], ['Saved again', 'Saved again', 401]);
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
  w.eq('the same version does not fetch it all again', w.server.asked('pull').map((r) => r.body.since), [at]);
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

gap('changes made offline in two tabs both go out after closing them', 'found', async (w) => {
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

gap('a change waiting in one tab is not replaced by an older one another tab fetches', 'found', async (w) => {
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

gap('a setting changed in one tab reaches the other tab that is open', 'found', async (w) => {
  const [a] = await linkedUp(w, 'a');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await tab.store.saveSettings({ lockAfter: 9 });
  for (const d of [tab, a, tab, a]) await d.syncs();
  w.eq('the first tab has it', a.state.settings.lockAfter, 9);
});

gap('different settings changed in two tabs before either is sent both stay', 'found', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const tab = await a.tab('second tab');
  await letIn(w, tab);
  await quiet(tab);
  await a.store.saveSettings({ checkIn: 311 });
  await tab.store.saveSettings({ lockAfter: 9 });
  for (const d of [a, tab, b, a, tab, b]) await d.syncs();
  w.eq('both, in both tabs and on the other device', [a, tab, b].map((d) => [d.state.settings.checkIn, d.state.settings.lockAfter]), [[311, 9], [311, 9], [311, 9]]);
});

gap('a change saved just before the app is killed goes out once it is opened again', 'found', async (w) => {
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

check('changes go out and come in by themselves: soon after saving, every half minute, back online, and on leaving', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  const happens = (d, name, on = d.frame.contentWindow) => on.dispatchEvent(new (d.frame.contentWindow.Event)(name));
  const show = (d, how) => {
    const doc = d.frame.contentWindow.document;
    Object.defineProperty(doc, 'visibilityState', { value: how, configurable: true });
    happens(d, 'visibilitychange', doc);
  };
  const titles = (d) => d.state.tasks.map((t) => t.title);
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
  w.eq('fetched by the look every half minute', titles(b), ['One']);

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

gap('a key box written in a way this version does not know is left as it is', 'step 3', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await b.syncs();
  const secret = await cx.keyBoxSecret(w.key);
  const box = JSON.parse(w.server.db.getMeta('keys'));
  const newer = JSON.stringify({ ...box, ...(await cx.sealKeyBox(secret, { version: 99, somethingNew: true })), at: box.at + 1 });
  w.server.db.setMeta('keys', newer);
  await a.syncs();
  await b.syncs();
  w.eq("the newer version's box is still there", w.server.db.getMeta('keys'), newer);
});

/* ---------- Records the server won't take ---------- */

gap('one record the server refuses does not stop the others from going out', 'step 3', async (w) => {
  const [a, b] = await linkedUp(w, 'a', 'b');
  await a.store.save('tasks', { id: 'huge', title: 'Too long for the server', notes: 'x'.repeat(800000) });
  await a.store.save('tasks', { id: 't1', title: 'An ordinary one' });
  await a.syncs();
  await a.store.save('tasks', { id: 't2', title: 'One made later' });
  await a.syncs();
  await b.syncs();
  w.eq('the huge one is still here', find(a, 'tasks', 'huge').notes.length, 800000);
  w.eq('the ordinary ones reached the other device', ['t1', 't2'].map((id) => find(b, 'tasks', id)?.title), ['An ordinary one', 'One made later']);
});

gap('long records that are too much for one request go out in several', 'found', async (w) => {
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
