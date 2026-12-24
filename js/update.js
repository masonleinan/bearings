// New versions of Bearings. The worker in sw.js fetches one whole, by itself, and this asks it to take over
// as soon as every open page has what it needs. A page that's open goes on with the version it began
// with, and starts again with the new one while it's locked and nothing in it would be lost.

const EVERY = 60 * 60000; // a page that's left open looks for a new version this often
const ANSWERS = 4000; // how long the open pages get to answer a new version (sw.js gives each two seconds)
const AGAIN = 20000; // and when one didn't, how long until they're asked again

let held = false; // a new version is here, but a page that didn't answer keeps it from taking over
let room = true; // whether this device has room for the files that let Bearings open offline
export const isHeld = () => held;

// What Settings says about it, or nothing.
export function updateLine() {
  if (held) return 'A new version of Bearings is ready. Close your other Bearings tabs and windows, then reload this page to start it.';
  if (!room) return "There isn't enough space on this device to keep Bearings' own files, so it only opens while you're online. What you saved is still here. Free up some space, then reload this page.";
  return '';
}

// mayReload(): whether starting this page again now would lose nothing. allSaved(): resolves once what's
// still being saved is on the disk. changed(): updateLine has something else to say.
// Returns a function to call when mayReload may have changed.
export function keepUpToDate(mayReload, allSaved, changed) {
  const sw = navigator.serviceWorker;
  if (!sw || !window.isSecureContext) return () => {};
  let old = false; // a newer version has taken over since this page was opened
  let looked = Date.now();
  let first = !sw.controller; // the first one ever is the version this page has already

  // Locking doesn't wait for what's still being saved, and starting again would cut that off.
  const startAgain = async () => {
    if (!old || !mayReload()) return;
    await allSaved();
    // Without an offline copy or a connection there'd be only the browser's error page. It tries at the next lock.
    if (!(await fetch('./').then((r) => r.ok, () => false))) return;
    if (!old || !mayReload()) return;
    old = false;
    location.reload();
  };
  const hold = (now) => {
    if (held === now) return;
    held = now;
    changed();
  };
  sw.addEventListener('controllerchange', () => {
    old = !first;
    first = false;
    hold(false);
    startAgain();
  });
  // All of this page's code is here once this runs, so it can answer the new version's question.
  sw.addEventListener('message', (e) => {
    if (e.data === 'loaded?') e.ports[0]?.postMessage(true);
  });
  sw.startMessages();

  // If the browser cleared the files that let it open offline, they're fetched again.
  const whole = new MessageChannel();
  whole.port1.onmessage = (e) => {
    if (room === (e.data !== 'no room')) return;
    room = !room;
    changed();
  };
  sw.controller?.postMessage('whole?', [whole.port2]);

  sw.register('sw.js').then((reg) => {
    let asked = 0;
    const ask = () => {
      if (!reg.waiting) return;
      reg.waiting.postMessage('take over');
      clearTimeout(asked);
      asked = setTimeout(() => {
        hold(!!reg.waiting);
        if (held) asked = setTimeout(ask, AGAIN);
      }, ANSWERS);
    };
    const watch = (worker) => worker?.addEventListener('statechange', () => { if (worker.state === 'installed') ask(); });
    reg.addEventListener('updatefound', () => watch(reg.installing));
    watch(reg.installing);
    ask();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      ask();
      if (Date.now() - looked < EVERY) return;
      looked = Date.now();
      reg.update().catch(() => {}); // no connection: next time
    });
  }).catch(() => {});
  return startAgain;
}
