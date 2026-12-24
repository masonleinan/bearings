// What the checks in this folder are built from: a sync server inside the page, pretend devices that
// run the app's real code (device.js), and a small way of writing down what should be true.
//
// Everything is made up and stays in this browser, under names the app never uses. It only runs on
// the laptop's own copy (localhost), never on the live site.

export const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
export const PREFIX = 'bearings-check-';
export const PASS = 'throwaway test vault only';

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let worlds = 0;

export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]))
  : Array.isArray(v) ? v.map(sorted) : v);
// The same text for the same contents, whatever order they were put in.
export const plain = (v) => JSON.stringify(sorted(v)) ?? 'undefined';

/* ---------- The sync server ---------- */

// The real server code (server/core.js) with its memory in the page. from: where to take that code,
// so the version that's live now can be tried too.
export class Server {
  static async start({ from = '../' } = {}) {
    const s = new Server();
    s.core = await import(new URL(`${from}server/core.js`, location.href).href);
    s.db = new s.core.MemoryDb();
    return s;
  }

  constructor() {
    this.log = []; // every request, oldest first: { route, body, status }
    this.off = 0; // how far its clock is from this computer's
    this.resetCode = null;
    this.fault = null; // (route, body, go) -> Response: stands between the devices and the server
  }

  async handle(route, text) {
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // The server says so itself.
    }
    const entry = { route, body, status: 0 };
    this.log.push(entry);
    const go = () => this.core.handle(new Request(`${location.origin}/sync/${route}`, { method: 'POST', body: text }), this.db, Date.now() + this.off, { resetCode: this.resetCode });
    const res = this.fault ? await this.fault(route, body, go) : await go();
    entry.status = res.status;
    return res;
  }

  asked(route) { return this.log.filter((r) => r.route === route); }

  // What it holds, for an example or for putting an earlier copy back.
  dump() { return JSON.parse(JSON.stringify({ meta: [...this.db.meta], records: [...this.db.records] })); }

  load({ meta, records }) {
    this.db.meta = new Map(meta);
    this.db.records = new Map(records.map(([k, r]) => [k, { ...r }]));
  }

  rows() { return [...this.db.records.values()]; }
}

export const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/* ---------- Storage, looked at from outside the app ---------- */

const openRaw = (name) => new Promise((resolve, reject) => {
  const req = indexedDB.open(name);
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function exists(name) {
  return (await indexedDB.databases()).some((d) => d.name === name);
}

const drop = (name) => new Promise((resolve) => {
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = resolve;
  req.onerror = resolve;
  req.onblocked = resolve;
});

/* ---------- Devices ---------- */

export class Device {
  // app: where its copy of the app is. '../' is the code being checked; '../was/' the version that's live now.
  // disk: rows to lay down before the app opens for the first time ({ version, rows }, from disk()).
  constructor(world, name, { app = '../', server = world.server, off = 0, sync = true } = {}) {
    Object.assign(this, { world, name, app, server, useSync: sync });
    this.space = `${world.space}/${name}`;
    this.net = { down: false };
    this.clock = { off };
  }

  get dbName() { return `${this.space}/bearings`; }

  // Opens the app, as a fresh page load does. Everything only in memory is gone; what's saved stays.
  async open() {
    this.close();
    const frame = document.createElement('iframe');
    frame.title = this.name;
    frame.src = 'device.html';
    const loaded = new Promise((resolve) => { frame.onload = resolve; });
    document.getElementById('devices').append(frame);
    await loaded;
    this.frame = frame;
    const got = await frame.contentWindow.start({
      space: this.space, app: this.app, net: this.net, clock: this.clock, sync: this.useSync,
      server: (route, text) => this.server.handle(route, text),
      stray: (url) => this.world.strays.push(`${this.name}: ${url}`),
    });
    Object.assign(this, got);
    return this;
  }

  // Closes the app without a goodbye, as a phone does. What was still being saved is cut off.
  close() {
    this.frame?.remove();
    this.frame = null;
  }

  reopen() { return this.open(); }

  // Another tab of Bearings on the same device: the same storage, a memory of its own.
  async tab(name = 'tab') {
    const d = new Device(this.world, this.name, { app: this.app, server: this.server, sync: this.useSync });
    Object.assign(d, { net: this.net, clock: this.clock, label: name });
    this.world.devices.push(d);
    return d.open();
  }

  get state() { return this.store.state; }

  get status() { return this.store.getStatus(); }

  // Lets the timers that were waiting go (up to `most` ms long): sending a change soon after it's saved, looking every 30 s.
  fire(most) { return this.frame.contentWindow.fire(most); }

  setUp(passphrase = PASS) { return this.store.setUp(passphrase); }

  unlock(passphrase = PASS) { return this.store.unlockWithPassphrase(passphrase); }

  // Syncs until there's nothing left to send, and says how it went.
  async syncs() {
    await this.store.flushWrites();
    await this.sync.syncNow();
    await this.sync.syncNow();
    return this.sync.status();
  }

  // Every record, readable, as { store: { id: record } }.
  all() {
    const out = {};
    for (const s of this.db.STORES) out[s] = s === 'settings' ? { settings: this.state.settings } : Object.fromEntries(this.state[s].map((r) => [r.id, r]));
    return JSON.parse(JSON.stringify(out));
  }

  // What's on its disk, as it is: { version, rows: { store: [...] } }.
  async disk() {
    const db = await openRaw(this.dbName);
    const rows = {};
    try {
      for (const s of db.objectStoreNames) {
        rows[s] = await new Promise((resolve, reject) => {
          const req = db.transaction(s).objectStore(s).getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      }
      return JSON.parse(JSON.stringify({ version: db.version, rows }));
    } finally {
      db.close();
    }
  }

  // Changes the disk behind the app's back. change(rows) edits the rows it's given.
  async tamper(change) {
    const { version, rows } = await this.disk();
    const next = (await change(rows)) || rows;
    await this.lay({ version, rows: next });
  }

  // Lays rows down on an empty or existing disk, before the app opens.
  async lay({ version, rows }) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, version);
      req.onupgradeneeded = () => {
        for (const s of Object.keys(rows)) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('close the device before laying down its disk'));
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(Object.keys(rows), 'readwrite');
      for (const [s, list] of Object.entries(rows)) {
        tx.objectStore(s).clear();
        for (const r of list) tx.objectStore(s).put(r);
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return this;
  }

  exists() { return exists(this.dbName); }
}

/* ---------- One check's world ---------- */

export class World {
  static async start(label) {
    const w = new World(label);
    w.server = await Server.start();
    return w;
  }

  constructor(label) {
    this.label = label;
    this.space = `${PREFIX}${RUN}-${++worlds}`;
    this.devices = [];
    this.strays = []; // requests to anywhere but the sync server
    this.results = [];
  }

  /* Saying what should be true. */

  add(name, ok, got, want) {
    this.results.push({ name, ok: !!ok, got, want });
    return !!ok;
  }

  // The same contents; the order of an object's fields doesn't count.
  eq(name, got, want) { return this.add(name, plain(got) === plain(want), plain(got), plain(want)); }

  not(name, got, unwanted) { return this.add(name, plain(got) !== plain(unwanted), plain(got), `anything but ${plain(unwanted)}`); }

  ok(name, value, why = '') { return this.add(name, value, why || plain(value), 'true'); }

  // work must be turned away with a message written for people, holding the given words.
  async refuses(name, work, words) {
    let err = null;
    try {
      await (typeof work === 'function' ? work() : work);
    } catch (e) {
      err = e;
    }
    const said = err ? `${err.plain ? '' : 'not a plain message: '}${err.message ?? err}` : 'it was accepted';
    return this.add(name, err?.plain && (words instanceof RegExp ? words.test(err.message) : err.message.includes(words)), said, `turned away with: ${words}`);
  }

  /* Making devices. */

  async device(name, o = {}) {
    const d = new Device(this, name, o);
    this.devices.push(d);
    if (o.disk) await d.lay(o.disk);
    return d.open();
  }

  // A device that's set up, with sync on if asked. Its recovery key is in .recovery.
  async ready(name = 'first', { sync = false, pass = PASS, ...o } = {}) {
    const d = await this.device(name, o);
    d.recovery = await d.setUp(pass);
    if (sync) {
      await d.sync.turnOn();
      await d.syncs();
    }
    return d;
  }

  // A second device, linked to the first by a code.
  async linked(from, name = 'second', { pass = PASS, ...o } = {}) {
    const d = await this.device(name, o);
    await d.sync.linkThisDevice(await from.sync.makeLinkCode(), { passphrase: pass });
    return d;
  }

  async finish() {
    if (this.strays.length) this.add('nothing is sent anywhere but the sync server', false, this.strays.join(', '), 'no other requests');
    for (const d of this.devices) d.close();
    const mine = (await indexedDB.databases()).filter((x) => x.name.startsWith(`${this.space}/`));
    await Promise.all(mine.map((x) => drop(x.name)));
  }
}

/* ---------- Writing checks ---------- */

const list = [];

// work(w) says what should be true through w. Each check gets a world of its own.
export const check = (name, work) => list.push({ name, work, group: current });

// Something known to be wrong today, written as it should be. It counts as a known gap while it
// fails, and as a failure once it works, so it's moved to check() in the same change that fixes it.
export const gap = (name, step, work) => list.push({ name, work, step, group: current });

let current = '';
export const inGroup = async (name, load) => {
  current = name;
  await load();
  current = '';
};

const MOST = 40000; // ms a check may take

export async function runOne(c) {
  const from = performance.now();
  const w = await World.start(c.name);
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`still running after ${MOST / 1000} seconds`)), MOST); });
  try {
    await Promise.race([c.work(w), late]);
    if (!w.results.length) w.add('it checks something', false, 'nothing was checked', 'at least one thing');
  } catch (err) {
    w.add('it runs to the end', false, String(err?.stack || err), 'no error');
  } finally {
    clearTimeout(timer);
    await w.finish();
  }
  const bad = w.results.filter((r) => !r.ok);
  const out = { name: c.name, group: c.group, checked: w.results.length, bad, ms: Math.round(performance.now() - from) };
  if (!c.step) return { ...out, result: bad.length ? 'fail' : 'pass' };
  // A gap that fails because the check itself broke tells nothing.
  const broke = bad.some((r) => r.name === 'it runs to the end' || r.name === 'it checks something');
  if (broke) return { ...out, step: c.step, result: 'fail' };
  if (bad.length) return { ...out, step: c.step, result: 'gap' };
  return { ...out, step: c.step, result: 'fail', bad: [{ name: 'a known gap works now: change gap() to check()', got: 'works', want: 'a gap' }] };
}

export const all = () => list;

// Storage left by a run that was stopped partway.
export async function sweep() {
  const old = (await indexedDB.databases()).filter((d) => d.name.startsWith(PREFIX) && !d.name.startsWith(`${PREFIX}${RUN}`));
  await Promise.all(old.map((d) => drop(d.name)));
}
