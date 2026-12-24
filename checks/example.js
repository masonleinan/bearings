// Makes an example of a version: what its backups, its storage and its sync server hold, with what
// has to come out of them. Every later version is checked against it (older.js).
//   ?app=../was/   makes the example of that copy of the app, with its own sync server code
//
// python tools/check.py --example opens this page and keeps window.example. Everything in an example
// is made up (sample.js), so its passphrases and recovery keys open nothing else.

import { LOCAL, PASS, Server, World, plain } from './kit.js';
import { change, fill } from './sample.js';

const NEXT = 'another throwaway phrase for tests';

const app = new URLSearchParams(location.search).get('app') || '../';
const must = (what, ok) => {
  if (!ok) throw new Error(`The example isn't right: ${what}`);
};
const same = (what, a, b) => must(what, plain(a) === plain(b));

async function make() {
  const version = Number(/bearings-v(\d+)/.exec(await (await fetch(new URL(`${app}sw.js`, location.href))).text())[1]);
  const w = await World.start('example');
  try {
    w.server = await Server.start({ from: app });

    // Set up, used, backed up.
    const laptop = await w.ready('laptop', { app });
    await fill(laptop);
    const early = { backup: await laptop.store.makeBackup(), holds: laptop.all(), passphrase: PASS, recovery: laptop.recovery };

    // Sync, a second device, then a new passphrase and recovery key that reach it.
    await laptop.sync.turnOn();
    const phone = await w.linked(laptop, 'phone', { app });
    await laptop.store.changePassphrase(PASS, NEXT);
    const made = await laptop.store.newRecoveryKey(NEXT);
    await made.use();
    await laptop.syncs();
    await phone.syncs();
    must('the phone heard of the new keys', phone.store.keyNews()?.pass && phone.store.keyNews()?.recovery);
    await change(phone, 'phone', { lockAfter: 5 });
    await phone.syncs();
    await laptop.syncs();
    await change(laptop, 'laptop', { checkIn: 420 });
    await laptop.syncs();
    await phone.syncs();
    same('both devices are the same', laptop.all(), phone.all());
    const later = { backup: await laptop.store.makeBackup(), holds: laptop.all(), passphrase: NEXT, recovery: made.code };

    // A code nobody has used yet, and the server as it is then.
    const code = await laptop.sync.makeLinkCode();
    const at = Date.now();
    const settled = await laptop.syncs();
    must('the laptop has nothing left to send', settled.on && !settled.waiting && !settled.problem && !settled.keysWaiting);
    const server = { ...w.server.dump(), code, at };

    // The phone, with changes that haven't gone out.
    phone.net.down = true;
    await change(phone, 'waiting', { overlapWarnings: true });
    await phone.syncs();
    must('the phone has changes waiting', phone.sync.status().waiting > 9 && phone.sync.status().problem === 'offline');

    const example = {
      version,
      early,
      later,
      settled: await laptop.disk(), // holds what `later` holds
      waiting: { disk: await phone.disk(), holds: phone.all() },
      server,
    };
    same('the server held still', { ...w.server.dump(), code, at }, server);
    same('nothing went anywhere else', w.strays, []);
    return JSON.parse(JSON.stringify(example));
  } finally {
    await w.finish();
  }
}

if (LOCAL) make().then((e) => { window.example = e; }, (err) => { window.trouble = String(err?.stack || err); });
else window.trouble = "Examples are only made on the laptop's own copy of Bearings.";
