// One pretend device, in a frame of its own. kit.js makes it and drives it.
//
// The app's own storage and sync code runs here unchanged. Before it loads, what it touches outside
// itself is swapped for something the checks control: storage gets a name of its own, so devices are
// apart from each other and from any real Bearings in this browser; requests go to a sync server
// inside the page, and nothing can reach the internet; the clock can be set wrong; and long timers
// wait until a check lets them go, so nothing happens at a time nobody chose.
//
// Not a module: it has to finish before the first module of the app is loaded.

(() => {
  const real = {
    open: IDBFactory.prototype.open,
    drop: IDBFactory.prototype.deleteDatabase,
    Channel: window.BroadcastChannel,
    Date: window.Date,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
  };
  const HELD_FROM = 1000; // timers this long or longer wait for fire()

  // o: { space, server(request) -> Promise<Response>, net: { down }, clock: { off }, stray(url) }
  window.start = async (o) => {
    const name = (n) => `${o.space}/${n}`;
    IDBFactory.prototype.open = function open(n, v) { return v === undefined ? real.open.call(this, name(n)) : real.open.call(this, name(n), v); };
    IDBFactory.prototype.deleteDatabase = function deleteDatabase(n) { return real.drop.call(this, name(n)); };
    window.BroadcastChannel = class extends real.Channel {
      constructor(n) { super(name(n)); }
    };
    const { locks } = navigator;
    Object.defineProperty(navigator, 'locks', { value: { request: (n, ...a) => locks.request(name(n), ...a) } });
    window.Date = class extends real.Date {
      constructor(...a) {
        if (a.length) super(...a);
        else super(real.Date.now() + o.clock.off);
      }

      static now() { return real.Date.now() + o.clock.off; }
    };

    // Long timers.
    const held = new Map();
    let n = 1e9;
    window.setTimeout = (fn, ms = 0, ...a) => {
      if (ms < HELD_FROM) return real.setTimeout(fn, ms, ...a);
      held.set(++n, { fn: () => fn(...a), ms });
      return n;
    };
    window.clearTimeout = (id) => (held.delete(id) ? undefined : real.clearTimeout(id));
    window.setInterval = (fn, ms, ...a) => {
      held.set(++n, { fn: () => fn(...a), ms, again: true });
      return n;
    };
    window.clearInterval = window.clearTimeout;
    window.fire = (most = Infinity) => {
      const due = [...held].filter(([, t]) => t.ms <= most);
      for (const [id, t] of due) {
        if (!t.again) held.delete(id);
        t.fn();
      }
      return due.length;
    };
    window.waitingTimers = () => [...held.values()].map((t) => t.ms);

    window.fetch = async (url, opts = {}) => {
      const at = new URL(url, location.href);
      if (!at.pathname.includes('/sync/')) {
        o.stray(at.href);
        throw new TypeError('Failed to fetch');
      }
      if (o.net.down) throw new TypeError('Failed to fetch');
      const res = await o.server(at.pathname.replace(/^.*?\/sync\//, ''), String(opts.body ?? ''), opts);
      if (o.net.down) throw new TypeError('Failed to fetch'); // cut off before the answer came back
      return res;
    };
    window.XMLHttpRequest = undefined;
    window.WebSocket = undefined;
    navigator.sendBeacon = (url) => { o.stray(String(url)); return false; };

    const load = (f) => import(new URL(`${o.app}js/${f}.js`, location.href).href);
    window.part = load; // another part of the app, for a check that needs it
    const [db, cx, store, sync, keys] = await Promise.all(['db', 'crypto', 'store', 'sync', 'keys'].map(load));
    await store.init();
    if (o.sync !== false) await sync.init();
    return { db, cx, store, sync, keys };
  };
})();
