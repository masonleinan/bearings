// Linking a device: a one-time code from a device that has Bearings brings everything to a new one,
// and from then on the passphrase, the recovery key and the settings stay the same on both.

import { check, gap, PASS, answer } from './kit.js';

const NEW = 'another invented one to try';
const NEWER = 'a third invented one as well';
const RESET = 'MADE-UPRE-SETC-0DEF-0RTH-ECHE-CKS0';
const MINUTE = 60000;

/* ---------- What these checks share ---------- */

// Working out a passphrase's key is slow on purpose (600,000 rounds), and linking does it many times
// over. All devices in a check marked quick() do 600 times fewer, so the whole file takes seconds.
// The first check goes at full strength.
function quick(w) {
  const make = w.device.bind(w);
  const speed = (d) => {
    const { prototype: subtle } = d.frame.contentWindow.SubtleCrypto;
    const real = subtle.deriveKey;
    subtle.deriveKey = function deriveKey(how, ...rest) {
      return real.call(this, how.iterations ? { ...how, iterations: Math.ceil(how.iterations / 600) } : how, ...rest);
    };
    return d;
  };
  w.device = async (name, o) => {
    const d = await make(name, o);
    const open = d.open.bind(d);
    d.open = () => open().then(speed);
    const tab = d.tab.bind(d);
    d.tab = (label) => tab(label).then(speed);
    return speed(d);
  };
}

// Something in every place Bearings keeps records, a deleted one, and a setting that isn't the default.
async function fill(d) {
  for (const s of d.db.STORES) if (s !== 'settings') await d.store.save(s, { id: `${s}-1`, name: `Made-up ${s}`, title: 'Žluťoučký 茶 "quoted"\n', amount: -12.5, tags: ['one', null, { deep: true }] });
  await d.store.save('tasks', { id: 'gone', title: 'Deleted before linking' });
  await d.store.remove('tasks', 'gone');
  await d.store.saveSettings({ checkIn: 455 });
  await d.syncs();
}

const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, title: `Number ${i}`, minutes: i }));

// The sealed records on a device's disk, by store, in one order.
async function sealed(d) {
  const { rows } = await d.disk();
  return Object.fromEntries(d.db.STORES.map((s) => [s, rows[s].sort((x, y) => (x.id < y.id ? -1 : 1))]));
}

// Nothing at all is saved on a new device, and it still offers to be set up.
async function clean(w, d, when) {
  const { rows } = await d.disk();
  w.eq(`${when}: nothing is left on the new device`, Object.entries(rows).filter(([, list]) => list.length), []);
  w.eq(`${when}: it's still a new device`, [d.status, d.state.tasks, d.sync.status().on], ['setup', [], false]);
}

const link = (d, code, pass = PASS) => d.sync.linkThisDevice(code, { passphrase: pass });

// A code that looks right and isn't.
const wrong = (code) => code.slice(0, -1) + (code.endsWith('7') ? '8' : '7');

const spoil = (ct) => (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);

// The passphrase that opens a locked device, out of those given. It's left locked.
async function opensWith(d, passes) {
  const out = [];
  for (const p of passes) {
    d.store.lock();
    if (await d.unlock(p).then(() => true, () => false)) out.push(p);
  }
  d.store.lock();
  return out;
}

async function opensWithRecovery(d, codes) {
  const out = [];
  for (const c of codes) {
    d.store.lock();
    if (await d.store.unlockWithRecovery(c).then(() => true, () => false)) out.push(c);
  }
  d.store.lock();
  return out;
}

async function newRecovery(d, pass = PASS) {
  const made = await d.store.newRecoveryKey(pass);
  await made.use();
  return made.code;
}

/* ---------- Everything arrives ---------- */

check('everything arrives however few records the server sends at a time', async (w) => {
  const a = await w.ready('a', { sync: true });
  await a.store.saveMany('tasks', many(20));
  await a.syncs();
  w.server.fault = async (route, body, go) => {
    const res = await go();
    if (route !== 'pull' || res.status !== 200) return res;
    const all = await res.json();
    if (all.records.length < 2) return answer(200, all);
    return answer(200, { ...all, records: all.records.slice(0, 1), seq: all.records[0].seq, more: true });
  };
  const b = await w.device('b');
  await link(b, await a.sync.makeLinkCode());
  w.ok('it took many requests', w.server.asked('pull').length > 20);
  w.eq('a new device has all of it', b.all(), a.all());
  await a.store.saveMany('tasks', many(20).map((t) => ({ ...t, minutes: 90 })));
  await a.syncs();
  await b.syncs();
  w.eq('and so do later changes', [b.sync.status().problem, b.all()], [null, a.all()]);
});

check('a new device gets exactly the same records with the passphrase, and has them after a restart', async (w) => {
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const had = a.all();
  w.eq('there is something of every kind to bring', Object.entries(had).filter(([, r]) => !Object.keys(r).length), []);
  const b = await w.linked(a, 'b');
  w.eq('open, with sync on', [b.status, b.sync.status().on], ['open', true]);
  w.eq('the same records', b.all(), had);
  w.eq('sealed the same on its disk', await sealed(b), await sealed(a));
  await b.reopen();
  w.eq('locked after a restart', b.status, 'locked');
  await b.unlock();
  w.eq('the same records after a restart', b.all(), had);
  w.eq('sync is still on after a restart', b.sync.status().on, true);
  await b.syncs();
  await a.syncs();
  w.eq('linking changed nothing on the first device', a.all(), had);
  w.eq('nothing is waiting on either', [a.sync.status().waiting, b.sync.status().waiting], [0, 0]);
});

check('a new device gets exactly the same records with the recovery key, however it is typed', async (w) => {
  quick(w);
  // Accents can be one letter or a letter and a sign, depending on the keyboard.
  const spelled = ['crème brûlée on the moon'.normalize('NFC'), 'crème brûlée on the moon'.normalize('NFD')];
  w.not('two ways to spell the passphrase', spelled[0], spelled[1]);
  const a = await w.ready('a', { sync: true, pass: spelled[0] });
  await fill(a);
  const b = await w.device('b');
  const typed = ` ${a.recovery.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l')} `;
  await b.sync.linkThisDevice(await a.sync.makeLinkCode(), { recovery: typed });
  w.eq('the same records', b.all(), a.all());
  await b.reopen();
  await b.unlock(spelled[1]);
  w.eq('the passphrase opens it afterwards, with the same records', b.all(), a.all());
  w.eq('and so does the recovery key', await opensWithRecovery(b, [a.recovery]), [a.recovery]);
  const c = await w.linked(a, 'c', { pass: spelled[1] });
  w.eq('linking takes either spelling of the passphrase', c.all(), a.all());
});

check('more than a thousand records arrive, with changes made on the first device meanwhile', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.saveMany('tasks', many(1100));
  await a.syncs();
  const code = await a.sync.makeLinkCode();
  const b = await w.device('b');
  const from = w.server.log.length;
  let pulls = 0;
  w.server.fault = async (route, body, go) => {
    if (route !== 'pull' || ++pulls < 2) return go();
    w.server.fault = null; // the first page has gone out
    await a.store.save('tasks', { ...a.store.findTask('n0'), title: 'Changed meanwhile' });
    await a.store.remove('tasks', 'n1');
    await a.store.save('tasks', { id: 'new', title: 'Added meanwhile' });
    await a.syncs();
    return go();
  };
  await link(b, code);
  w.eq('the changes were made while it was linking', w.server.fault, null);
  w.eq('everything as it is now', b.all(), a.all());
  w.eq('the changed ones', ['n0', 'n1', 'new'].map((id) => [b.store.findTask(id).title, !!b.store.findTask(id).deleted]), [['Changed meanwhile', false], ['Number 1', true], ['Added meanwhile', false]]);
  w.ok('it took several pages', w.server.log.slice(from).filter((r) => r.route === 'pull').length >= 3);
  await a.store.save('tasks', { id: 'later', title: 'After linking' });
  await a.syncs();
  await b.syncs();
  w.eq('it carries on from there', b.all(), a.all());
});

check('three devices, each linked from the one before, all follow each other', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const b = await w.linked(a, 'b');
  await b.syncs();
  a.close(); // the first one isn't needed for the third
  const c = await w.device('c');
  await c.sync.linkThisDevice(await b.sync.makeLinkCode(), { recovery: a.recovery });
  w.eq('the third has the same as the second', c.all(), b.all());
  await a.reopen();
  await a.unlock();
  for (const d of [a, b, c]) {
    await d.store.save('tasks', { id: `from-${d.name}`, title: `Made on ${d.name}` });
    await d.syncs();
  }
  await c.store.save('tasks', { ...c.store.findTask('from-a'), title: 'Changed on c' });
  for (const d of [c, a, b]) await d.syncs();
  w.eq('what each made', ['a', 'b', 'c'].map((n) => b.store.findTask(`from-${n}`).title), ['Changed on c', 'Made on b', 'Made on c']);
  w.eq('the first and second are the same', a.all(), b.all());
  w.eq('the second and third are the same', b.all(), c.all());
});

/* ---------- The code ---------- */

check('a code works typed the way people type, and something else is turned away without asking the server', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.save('tasks', { id: 't1', title: 'Water the plants' });
  await a.syncs();
  // A code with both a 0 and a 1 in it, the ones people mix up.
  const mixed = async () => {
    for (;;) {
      const code = await a.sync.makeLinkCode();
      if (code.includes('0') && code.includes('1')) return code;
    }
  };
  const ways = {
    'lower case': (c) => c.toLowerCase(),
    'spaces for dashes, and around it': (c) => `  ${c.replace(/-/g, ' ')} `,
    'the letter O for 0, I for 1, no dashes': (c) => c.replace(/-/g, '').replace(/0/g, 'O').replace(/1/g, 'I'),
    'small o and l': (c) => c.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l'),
  };
  for (const [name, type] of Object.entries(ways)) {
    const b = await w.device(`b${Object.keys(ways).indexOf(name)}`);
    await link(b, type(await mixed()));
    w.eq(name, b.all(), a.all());
    b.close();
  }
  const code = await a.sync.makeLinkCode();
  const c = await w.device('c');
  const from = w.server.log.length;
  for (const typed of ['', 'hello', code.slice(0, -1), `${code}7`, `${code.slice(0, -1)}U`]) await w.refuses(`typed "${typed}"`, link(c, typed), "isn't a link code");
  w.eq('the server was not asked', w.server.log.length, from);
  await clean(w, c, 'afterwards');
  await link(c, code);
  w.eq('the code itself still works', c.all(), a.all());
});

check('a wrong code says how many tries are left, and five wrong tries end the code', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.device('b');
  const first = await a.sync.makeLinkCode();
  for (const left of ['4 more tries', '3 more tries', '2 more tries', '1 more try']) await w.refuses(left, link(b, wrong(first)), left);
  await clean(w, b, 'after four wrong tries');
  await link(b, first);
  w.eq('the right one still works on the fifth', b.all(), a.all());
  const c = await w.device('c');
  const second = await a.sync.makeLinkCode();
  for (let i = 0; i < 4; i++) await link(c, wrong(second)).catch(() => {});
  await w.refuses('the fifth', link(c, wrong(second)), 'it has stopped working');
  await w.refuses('then the right one is too late', link(c, second), 'already been used');
  await clean(w, c, 'after five wrong tries');
  await link(c, await a.sync.makeLinkCode());
  w.eq('a new code works', c.all(), a.all());
});

check('a code works once, for ten minutes, and a newer one replaces it', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const code = await a.sync.makeLinkCode();
  w.server.off = 9 * MINUTE;
  const b = await w.device('b');
  await link(b, code);
  w.eq('after nine minutes it works', b.all(), a.all());
  const c = await w.device('c');
  await w.refuses('the same code on another device', link(c, code), 'already been used');
  const older = await a.sync.makeLinkCode();
  const newer = await a.sync.makeLinkCode();
  await w.refuses('the older of two codes', link(c, older), "isn't right");
  w.server.off += 11 * MINUTE;
  await w.refuses('the newer one after eleven minutes', link(c, newer), 'has run out');
  await w.refuses('and it stays gone', link(c, newer), 'already been used');
  await clean(w, c, 'after codes that no longer count');
  await link(c, await a.sync.makeLinkCode());
  w.eq('a new one works', c.all(), a.all());
});

check('the right code with a wrong passphrase can be tried again with no new code', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const code = await a.sync.makeLinkCode();
  const b = await w.device('b');
  await w.refuses('a wrong passphrase', link(b, code, 'not the right words'), "passphrase didn't work");
  await clean(w, b, 'after a wrong passphrase');
  await w.refuses('a wrong recovery key', b.sync.linkThisDevice(code, { recovery: '7'.repeat(32) }), "recovery key didn't work");
  await w.refuses('half a recovery key', b.sync.linkThisDevice(code, { recovery: a.recovery.slice(0, 19) }), "isn't a recovery key");
  await clean(w, b, 'after wrong recovery keys');
  w.server.off = 11 * MINUTE; // finding the right one can take a while
  await link(b, code);
  w.eq('then the right one brings everything', b.all(), a.all());
  w.eq('the code was only used once', w.server.asked('link/claim').length, 1);
});

/* ---------- What the server sees ---------- */

// Every piece of text in a value, and what it says once decoded, for looking through what the server got.
function texts(v, out = []) {
  if (typeof v === 'string') {
    out.push(v);
    try {
      out.push(atob(v.replace(/-/g, '+').replace(/_/g, '/')));
    } catch {
      // Not in code.
    }
    if (/^[[{]/.test(v)) {
      try {
        texts(JSON.parse(v), out);
      } catch {
        // Not a list or a record.
      }
    }
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      texts(x, out);
    }
  }
  return out;
}

check('the server never gets the code, a passphrase, a key or anything readable', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.save('tasks', { id: 't1', title: 'Water the plants' });
  await a.syncs();
  const code = await a.sync.makeLinkCode();
  const waiting = w.server.dump(); // while the code is waiting to be used
  const b = await w.device('b');
  await link(b, code, 'not the right words').catch(() => {});
  await link(b, code);
  const c = await w.device('c');
  await c.sync.linkThisDevice(await b.sync.makeLinkCode(), { recovery: a.recovery });
  await b.store.changePassphrase(PASS, NEW);
  const recovery = await newRecovery(b, NEW);
  for (const d of [b, a, c]) await d.syncs();

  const { rows } = await a.disk();
  const [vault] = rows.vault;
  const bytes = (buf) => String.fromCharCode(...new Uint8Array(buf));
  const kek = await a.cx.passphraseKey(NEW, a.cx.fromB64(vault.kdf.salt), vault.kdf.rounds);
  const master = bytes(await crypto.subtle.exportKey('raw', await a.cx.unwrap(vault.byPass, kek)));
  const box = atob(rows.sync[0].box);
  w.eq('the keys looked for are whole', [master.length, box.length], [32, 32]);

  const got = texts([w.server.log, waiting, w.server.dump()]);
  const has = (secret) => got.some((t) => t.toLowerCase().includes(secret.toLowerCase()));
  w.eq('looking through it finds what is there', ['t1', 'link/claim', atob(rows.tasks.find((r) => r.id === 't1').ct)].map(has), [true, true, true]);
  const secrets = {
    'the code': code, 'the code without dashes': code.replace(/-/g, ''),
    'the passphrase': PASS, 'the new passphrase': NEW, 'the wrong passphrase': 'not the right words',
    'the recovery key': a.recovery, 'the recovery key without dashes': a.recovery.replace(/-/g, ''), 'the recovery key in bytes': bytes(a.cx.parseRecovery(a.recovery)),
    'the new recovery key': recovery, 'the new recovery key without dashes': recovery.replace(/-/g, ''), 'the new recovery key in bytes': bytes(a.cx.parseRecovery(recovery)),
    'the master key': master, "the key box's secret": box,
    'a title': 'Water the plants', 'a category': 'Errands', 'a setting': 'checkIn', 'the wrapped keys as they are': vault.byPass.key,
  };
  for (const [name, secret] of Object.entries(secrets)) w.ok(`${name} is nowhere in it`, !has(secret), 'found');
  const token = w.server.asked('pull')[0].body.token;
  w.ok("the token isn't kept, only its hash", token.length > 40 && !JSON.stringify([waiting, w.server.dump()]).includes(token), 'found');
});

/* ---------- When it goes wrong partway ---------- */

check('losing the connection at any point leaves the new device clean and able to try again', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.saveMany('tasks', many(520)); // two pages
  await a.syncs();
  for (const [at, name] of ['the code', 'the first page', 'the second page'].entries()) {
    for (const lost of ['request', 'answer']) {
      const when = `the ${lost} for ${name} is lost`;
      const b = await w.device(`b${at}${lost}`);
      const code = await a.sync.makeLinkCode();
      let n = 0;
      w.server.fault = async (route, body, go) => {
        if (n++ !== at) return go();
        if (lost === 'answer') await go();
        b.net.down = true;
        throw new TypeError('Failed to fetch');
      };
      await w.refuses(when, link(b, code), "couldn't reach the sync server");
      w.eq(`${when}: it got that far`, n, at + 1);
      await clean(w, b, when);
      await w.refuses(`${when}: still no connection`, link(b, code), "couldn't reach the sync server");
      b.net.down = false;
      w.server.fault = null;
      if (at === 0 && lost === 'answer') {
        // The server gave the code's contents away, once, and they never arrived.
        await w.refuses(`${when}: that code is used up`, link(b, code), 'Make a new code');
        await link(b, await a.sync.makeLinkCode());
      } else await link(b, code);
      w.eq(`${when}: then everything arrives`, b.all(), a.all());
      b.close();
    }
  }
});

check('closing the app in the middle of linking leaves a new device, and a new code works', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.saveMany('tasks', many(520));
  await a.syncs();
  const b = await w.device('b');
  for (const [route, nth] of [['link/claim', 1], ['pull', 1], ['pull', 2]]) {
    const code = await a.sync.makeLinkCode();
    let n = 0;
    await new Promise((reached, stopped) => {
      w.server.fault = async (r, body, go) => {
        const res = await go();
        if (r !== route || ++n < nth) return res;
        reached();
        return new Promise(() => {}); // the answer is still on its way when the app closes
      };
      link(b, code).then(() => stopped(new Error('it finished first')), stopped);
    });
    b.close();
    w.server.fault = null;
    await b.open();
    const when = `closed during ${route} ${nth}`;
    await clean(w, b, when);
    await w.refuses(`${when}: the code is used up`, link(b, code), 'already been used');
  }
  let pulls = 0;
  w.server.fault = (r, body, go) => (r === 'pull' && ++pulls > 2 ? new Promise(() => {}) : go());
  await link(b, await a.sync.makeLinkCode());
  b.close(); // the moment it's done, before it could sync once more
  w.server.fault = null;
  await b.open();
  await b.unlock();
  w.eq('a new code brings everything, and sync is on', [b.all(), b.sync.status().on], [a.all(), true]);
});

check('a full disk while linking changes nothing, and the device can be set up as a new Bearings instead', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const theirs = w.server.dump();
  const code = await a.sync.makeLinkCode();
  const b = await w.device('b');
  // A disk with no room lets everything be written, then takes the whole write back.
  const { prototype: disk } = b.frame.contentWindow.IDBObjectStore;
  const { put } = disk;
  let full = false;
  disk.put = function putThenFail(...x) {
    if (!full) queueMicrotask(() => this.transaction.abort());
    full = true;
    return put.apply(this, x);
  };
  w.eq('linking says it failed', await link(b, code).then(() => 'linked', () => 'failed'), 'failed');
  disk.put = put;
  w.eq('the disk was tried', full, true);
  w.eq('nothing is left of it', [b.status, Object.entries((await b.disk()).rows).filter(([, list]) => list.length)], ['setup', []]);

  await b.setUp(NEW);
  await b.syncs();
  w.eq('a Bearings of its own, with nothing from the other', [b.sync.status().on, b.state.tasks, b.state.settings.checkIn], [false, [], 360]);
  await w.refuses('and it is a stranger to the server', b.sync.turnOn(), 'already in use');
  w.eq('the server has what it had', w.server.dump().records, theirs.records);
  const c = await w.device('c');
  await link(c, await a.sync.makeLinkCode());
  w.eq('linking works where there is room', c.all(), a.all());
});

check('a server that answers nonsense while linking leaves the new device clean', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const b = await w.device('b');
  const page = () => new Response('<html>Sign in to this wifi</html>', { status: 200 });
  const claims = { 'a web page': page, 'nothing in it': () => answer(200, {}), 'keys that open with nothing': () => answer(200, { iv: 'AAAA', ct: 'AAAA' }), 'an error of its own': () => answer(500, { error: 'exploded' }) };
  for (const [name, bad] of Object.entries(claims)) {
    const code = await a.sync.makeLinkCode();
    w.server.fault = (route, body, go) => (route === 'link/claim' ? bad() : go());
    await w.refuses(`the code gets ${name}`, link(b, code), /didn't (accept|work)/);
    w.server.fault = null;
    await clean(w, b, `the code gets ${name}`);
  }
  const code = await a.sync.makeLinkCode();
  const good = { records: [], seq: 5, more: false, epoch: 'e', keys: 0 };
  const row = { ...w.server.rows()[0] };
  let seq = 0;
  const pulls = {
    'a web page': page,
    'nothing in it': () => answer(200, {}),
    'no list of records': () => answer(200, { ...good, records: 'none' }),
    'a count that is not a number': () => answer(200, { ...good, seq: '5' }),
    'no word on which copy it is': () => answer(200, { ...good, epoch: null }),
    'the same page for ever': () => answer(200, { ...good, records: [row], more: true, seq: 0 }),
    'more to come, and nothing with it': () => answer(200, { ...good, more: true }),
    'pages without end': () => answer(200, { ...good, records: [row], more: true, seq: ++seq }),
    'an error of its own': () => answer(500, { error: 'exploded' }),
  };
  for (const [name, bad] of Object.entries(pulls)) {
    w.server.fault = (route, body, go) => (route === 'pull' ? bad() : go());
    await w.refuses(`the records come as ${name}`, link(b, code), "didn't accept that");
    await clean(w, b, `the records come as ${name}`);
  }
  // Rubbish among good records doesn't stop those.
  w.server.fault = async (route, body, go) => {
    const res = await go();
    if (route !== 'pull') return res;
    const all = await res.json();
    return answer(200, { ...all, records: [null, 7, ...all.records, 'none'] });
  };
  await link(b, code);
  w.eq('once it makes sense again, the same code brings everything, rubbish or not', b.all(), a.all());
  await a.store.save('tasks', { id: 'later', title: 'After linking' });
  await a.syncs();
  await b.syncs();
  w.eq('and so it goes on', b.all(), a.all());
});

check('a record damaged on the way does not stop the rest, and a good copy follows', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const code = await a.sync.makeLinkCode();
  const b = await w.device('b');
  const hurt = ['settings:settings', 'tasks:tasks-1'];
  let pulls = 0;
  w.server.fault = async (route, body, go) => {
    if (route !== 'pull') return go();
    if (pulls++) throw new TypeError('Failed to fetch'); // no good copy until the check has looked
    const page = await (await go()).json();
    for (const r of page.records) if (hurt.includes(`${r.s}:${r.id}`)) r.ct = spoil(r.ct);
    return answer(200, page);
  };
  await link(b, code);
  const rest = a.all();
  delete rest.tasks['tasks-1'];
  w.eq('it opens and says which are damaged', [b.status, b.store.damagedKeys().sort(), b.sync.status().mending], ['open', hurt, true]);
  w.eq('everything else is there', { ...b.all(), settings: null }, { ...rest, settings: null });
  await b.sync.syncNow();
  w.server.fault = null;
  await b.syncs();
  w.eq('the good copies came', [b.store.findTask('tasks-1'), b.state.settings.checkIn, b.store.damagedKeys(), b.sync.status().mending], [a.store.findTask('tasks-1'), 455, [], false]);
  await a.syncs(); // the settings were merged with the ones it started with, so they go round once
  w.eq('the same on both', a.all(), b.all());
  w.eq('the first device kept its settings', a.state.settings.checkIn, 455);
});

check('a device that locks right after linking still hears of a new passphrase', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.syncs();
  const b = await w.device('b');
  const code = await a.sync.makeLinkCode();
  // It locks before it has synced once by itself.
  w.server.fault = async (route, body, go) => {
    if (body.token && linked) throw new TypeError('Failed to fetch');
    return go();
  };
  let linked = false;
  b.store.subscribe(() => { linked = b.status === 'open'; });
  await link(b, code);
  b.store.lock();
  w.server.fault = null;
  await a.store.changePassphrase(PASS, 'another invented test phrase');
  await a.syncs();
  await b.sync.lookForKeys();
  await b.unlock('another invented test phrase');
  w.eq('it opens with the new one', b.status, 'open');
});

check("a record damaged on the server itself is said to be damaged until it's saved again", async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const row = w.server.db.records.get('tasks:tasks-1');
  row.ct = spoil(row.ct);
  const b = await w.linked(a, 'b');
  await b.syncs();
  w.eq('the new device says so', b.store.damagedKeys(), ['tasks:tasks-1']);
  const rest = a.all();
  delete rest.tasks['tasks-1'];
  w.eq('and has the rest', b.all(), rest);
  await b.reopen();
  await b.unlock();
  await b.syncs();
  w.eq('still, after a restart', [b.store.damagedKeys(), b.all()], [['tasks:tasks-1'], rest]);
  await a.syncs();
  w.eq('the good copy on the first device is safe', a.store.findTask('tasks-1').name, 'Made-up tasks');
  await a.store.save('tasks', { ...a.store.findTask('tasks-1'), name: 'Saved again' });
  await a.syncs();
  await b.syncs();
  w.eq('then it is whole', [b.store.damagedKeys(), b.all()], [[], a.all()]);
});

/* ---------- The passphrase and recovery key ---------- */

check('the passphrase changed after the code was made: the code goes with the old one, then the new one takes over', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const code = await a.sync.makeLinkCode();
  await a.store.changePassphrase(PASS, NEW);
  const recovery = await newRecovery(a, NEW);
  await a.syncs();
  const b = await w.device('b');
  await w.refuses('the new passphrase with the old code', link(b, code, NEW), 'make a new code');
  await w.refuses('the new recovery key with the old code', b.sync.linkThisDevice(code, { recovery }), 'make a new code');
  await clean(w, b, 'meanwhile');
  await link(b, code, PASS);
  await b.syncs();
  w.eq('it says both changed', b.store.keyNews(), { pass: a.store.keyTimes().pass, recovery: a.store.keyTimes().recovery });
  w.eq('only the new passphrase opens it', await opensWith(b, [PASS, NEW]), [NEW]);
  w.eq('only the new recovery key opens it', await opensWithRecovery(b, [a.recovery, recovery]), [recovery]);
  const c = await w.linked(a, 'c', { pass: NEW });
  w.eq('a new code goes with the new passphrase', [c.all(), c.store.keyNews()], [a.all(), null]);
});

check('a passphrase or recovery key changed on one device reaches the other, open or locked', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.linked(a, 'b');
  await b.syncs();
  await a.store.changePassphrase(PASS, NEW);
  await a.syncs();
  await b.syncs();
  w.eq('open: it says so', b.store.keyNews(), { pass: a.store.keyTimes().pass });
  w.eq('open: the old passphrase stopped working', await opensWith(b, [PASS, NEW]), [NEW]);
  w.eq('it stops saying so once the new one was used', b.store.keyNews(), null);

  // Locked from here on, without being opened in between.
  await b.sync.lookForKeys();
  await a.store.changePassphrase(NEW, NEWER);
  const recovery = await newRecovery(a, NEWER);
  await a.syncs();
  await b.sync.lookForKeys();
  w.eq('locked: it says so', [b.status, b.store.keyNews()], ['locked', { pass: a.store.keyTimes().pass, recovery: a.store.keyTimes().recovery }]);
  await b.reopen();
  w.eq('and still after a restart', b.store.keyNews(), { pass: a.store.keyTimes().pass, recovery: a.store.keyTimes().recovery });
  w.eq('locked: only the newest passphrase opens it', await opensWith(b, [PASS, NEW, NEWER]), [NEWER]);
  w.eq('locked: only the new recovery key opens it', await opensWithRecovery(b, [a.recovery, recovery]), [recovery]);
  await b.unlock(NEWER);
  w.eq('the records are untouched', b.all(), a.all());

  // What's said about a change goes as soon as the new one is used or replaced here, each on its own.
  const both = async (pass, next) => {
    await a.store.changePassphrase(pass, next);
    const code = await newRecovery(a, next);
    await a.syncs();
    await b.syncs();
    w.eq('both are news', Object.keys(b.store.keyNews() || {}).sort(), ['pass', 'recovery']);
    return code;
  };
  const code = await both(NEWER, PASS);
  b.store.lock();
  await b.store.unlockWithRecovery(code);
  w.eq('after using the new recovery key, only the passphrase is news', Object.keys(b.store.keyNews() || {}), ['pass']);
  await both(PASS, NEW);
  await newRecovery(b, NEW);
  w.eq('after making another recovery key here, too', Object.keys(b.store.keyNews() || {}), ['pass']);
  await b.store.changePassphrase(NEW, NEWER);
  w.eq('and after changing the passphrase here, nothing is', b.store.keyNews(), null);
});

check('a passphrase and recovery key made while a clock ran a day ahead can still be changed', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.linked(a, 'b');
  await b.syncs();
  const DAY = 86400000;
  a.clock.off = DAY;
  await a.store.changePassphrase(PASS, NEW);
  const early = await newRecovery(a, NEW);
  await a.syncs();
  await b.syncs();
  a.clock.off = 0;
  const were = a.store.keyTimes();
  await a.store.changePassphrase(NEW, NEWER);
  const late = await newRecovery(a, NEWER);
  w.ok('the later ones count as later', a.store.keyTimes().pass > were.pass && a.store.keyTimes().recovery > were.recovery);
  await a.syncs();
  await b.syncs();
  await a.syncs();
  for (const d of [a, b]) {
    w.eq(`${d.name}: only the last passphrase opens it`, await opensWith(d, [PASS, NEW, NEWER]), [NEWER]);
    w.eq(`${d.name}: only the last recovery key opens it`, await opensWithRecovery(d, [early, late]), [late]);
  }
});

check('the passphrase changed on one device and the recovery key on another at once: both count', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.linked(a, 'b');
  await b.syncs();
  a.net.down = true;
  b.net.down = true;
  await a.store.changePassphrase(PASS, NEW);
  const recovery = await newRecovery(b);
  await Promise.all([a.syncs(), b.syncs()]);
  a.net.down = false;
  b.net.down = false;
  await Promise.all([a.syncs(), b.syncs()]);
  for (const d of [a, b]) await d.syncs();
  for (const d of [a, b]) {
    w.ok(`${d.name}: nothing is waiting to go out`, !d.sync.status().keysWaiting);
    w.eq(`${d.name}: the new passphrase`, await opensWith(d, [PASS, NEW]), [NEW]);
    w.eq(`${d.name}: the new recovery key`, await opensWithRecovery(d, [a.recovery, recovery]), [recovery]);
  }
});

check('the passphrase changed on two devices at once: the later one counts on both, whichever is sent first', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.linked(a, 'b');
  await b.syncs();
  let was = PASS;
  for (const [first, pass, other] of [[a, NEW, NEWER], [b, 'the fourth one made up here', 'the fifth one made up here']]) {
    const second = first === a ? b : a;
    a.net.down = true;
    b.net.down = true;
    await a.store.changePassphrase(was, pass);
    await b.store.changePassphrase(was, other); // the later one
    a.net.down = false;
    b.net.down = false;
    for (const d of [first, second, first, second]) await d.syncs();
    for (const d of [a, b]) {
      w.eq(`sent first from ${first.name}: what opens ${d.name}`, await opensWith(d, [was, pass, other]), [other]);
      await d.unlock(other);
    }
    was = other;
  }
  const c = await w.linked(a, 'c', { pass: was });
  w.eq('a device linked afterwards takes that one', c.all(), a.all());
});

/* ---------- Settings ---------- */

check('settings changed on two linked devices are merged, one by one', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await a.store.saveSettings({ checkIn: 455 });
  await a.syncs();
  const b = await w.linked(a, 'b', { off: MINUTE }); // so its changes count as the later ones
  w.eq('the new device starts with the first one\'s settings, not its own', b.state.settings, a.state.settings);
  await b.syncs();
  await a.store.saveSettings({ checkIn: 480, lockAfter: 30 });
  await b.store.saveSettings({ lockAfter: 5 });
  for (const d of [a, b, a]) await d.syncs();
  const { checkIn, lockAfter } = a.state.settings;
  w.eq('the check-in from one, the later lock time from the other', { checkIn, lockAfter }, { checkIn: 480, lockAfter: 5 });
  w.eq('the same on both', b.state.settings, a.state.settings);
  await b.reopen();
  await b.unlock();
  w.eq('and after a restart', b.state.settings, a.state.settings);
});

/* ---------- Erasing, and servers in use ---------- */

check('a device that was erased can be linked again and gets everything back', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const b = await w.linked(a, 'b');
  await b.store.save('tasks', { id: 'from-b', title: 'Made on b' });
  await b.syncs();
  await a.syncs();
  await b.store.wipeDevice();
  w.eq('nothing is left on its disk', await b.exists(), false);
  await b.reopen();
  await clean(w, b, 'after erasing');
  await link(b, await a.sync.makeLinkCode());
  w.eq('everything is back, its own too', [b.all(), b.store.findTask('from-b').title], [a.all(), 'Made on b']);
  await b.store.save('tasks', { id: 'again', title: 'After linking again' });
  await b.syncs();
  await a.syncs();
  w.eq('and it follows again', a.all(), b.all());
});

check('a server that belongs to another Bearings turns this one away, until it is taken back with a code', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  await fill(a);
  const had = a.all();
  const other = await w.ready('other', { pass: NEW });
  await other.store.save('tasks', { id: 'o1', title: 'From the other Bearings' });
  const mine = w.server.dump();
  await w.refuses('turning on sync', other.sync.turnOn(), 'already in use');
  w.eq('sync stays off, and it says why', [other.sync.status().on, /in use by a different Bearings/.test(other.sync.describe())], [false, true]);
  await w.refuses('taking it back with no code on the server', other.sync.takeBack(RESET), "doesn't have a code yet");
  w.server.resetCode = RESET;
  await w.refuses('taking it back with a wrong code', other.sync.takeBack(`${RESET}7`), "isn't the code");
  w.eq('nothing on the server changed', w.server.dump(), mine);

  // The code is taken, then the connection goes before the server is claimed.
  w.server.fault = async (route, body, go) => {
    if (route === 'claim') throw new TypeError('Failed to fetch');
    return go();
  };
  await w.refuses('losing the connection halfway', other.sync.takeBack(RESET), "couldn't reach");
  w.server.fault = null;
  await other.sync.takeBack(RESET);
  await other.syncs();
  w.eq('the same code finishes it', [other.sync.status().on, other.sync.status().waiting], [true, 0]);
  w.eq('only its own records are there', w.server.rows().map((r) => `${r.s}:${r.id}`).sort(), other.store.allKeys().sort());

  await a.syncs();
  w.eq('the first Bearings stops syncing and keeps everything', [a.sync.status().on, a.sync.status().problem, a.all()], [false, 'other', had]);
  const theirs = w.server.dump();
  await w.refuses('the code works once', a.sync.takeBack(RESET), 'used already');
  w.eq('so nothing changed', w.server.dump(), theirs);
  const c = await w.linked(other, 'c', { pass: NEW });
  w.eq('a device can be linked to the new owner', c.all(), other.all());
});

/* ---------- A device that already has Bearings ---------- */

// Puts the real screens on a pretend device. The device has to be made with sync: false, because the
// app starts sync itself.
async function screens(d) {
  const doc = d.frame.contentDocument;
  const page = new DOMParser().parseFromString(await (await fetch('../index.html')).text(), 'text/html');
  page.querySelectorAll('script').forEach((s) => s.remove());
  doc.body.innerHTML = page.body.innerHTML;
  const s = doc.createElement('script');
  s.type = 'module';
  s.src = new URL('../js/app.js', location.href).href;
  const drawn = new Promise((resolve, reject) => {
    new d.frame.contentWindow.MutationObserver(() => { if (doc.querySelector('.gate h1')) resolve(); }).observe(doc.body, { childList: true, subtree: true });
    s.onerror = () => reject(new Error("the app's screens didn't load"));
  });
  doc.body.append(s);
  await drawn;
  return doc;
}

check('linking is only offered on a device with nothing on it', async (w) => {
  quick(w);
  const empty = await w.device('empty', { sync: false });
  const has = (doc) => [doc.querySelector('.gate h1').textContent, !!doc.querySelector('[data-action="gate-link-start"]')];
  w.eq('a new device offers it', has(await screens(empty)), ['Protect Bearings', true]);
  const used = await w.device('used', { sync: false });
  await used.setUp();
  await used.reopen();
  w.eq('one with Bearings on it does not', has(await screens(used)), ['Bearings is locked', false]);
});

check('linking in a tab left open from before does not replace a Bearings set up since', async (w) => {
  quick(w);
  const a = await w.ready('a', { sync: true });
  const b = await w.device('b');
  const old = await b.tab();
  await b.setUp(NEW);
  await b.store.save('tasks', { id: 'mine', title: 'Only on this device' });
  await link(old, await a.sync.makeLinkCode()).catch(() => {});
  await b.reopen();
  w.eq('what was set up is still there', [await b.unlock(NEW).then(() => 'opens', () => "doesn't open"), b.store.findTask('mine')?.title], ['opens', 'Only on this device']);
});

check('linking before the first device could send anything does not add a second set of starter categories', async (w) => {
  quick(w);
  const a = await w.ready('a');
  const had = Object.keys(a.all().categories).sort();
  w.server.fault = (route, body, go) => (route === 'push' ? answer(500, { error: 'busy' }) : go());
  await a.sync.turnOn();
  const b = await w.device('b');
  await w.refuses('a code', a.sync.makeLinkCode(), "hasn't all reached your sync server yet");
  // Version 38 did make one.
  const code = a.cx.newLinkCode();
  const sealed = await a.cx.sealLink(a.cx.parseLinkCode(code), await a.store.vaultForLink());
  await w.server.handle('link', JSON.stringify({ token: await a.store.syncToken(), ...sealed }));
  await w.refuses('linking with it', link(b, code), "hasn't sent what it has yet");
  w.eq('nothing was saved there', [b.status, (await b.disk()).rows.vault], ['setup', []]);
  w.server.fault = null;
  await a.syncs();
  await link(b, code); // the same code, once there is something to fetch
  for (const d of [a, b, a]) await d.syncs();
  w.eq('the first device has the categories it had', Object.keys(a.all().categories).sort(), had);
});
