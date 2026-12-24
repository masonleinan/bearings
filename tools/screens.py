"""Walks through the real screens, as a person would: typing, clicking, downloading, updating and going
offline. check.py runs them. Each walk gets a sync server and devices of its own.

@flow("what a person does") on a function that takes t (Tools, below) makes a walk. @gap(name, step)
is for something known to be wrong today, written as it should be: it's only mentioned while it
fails, and counts as a failure once it works, so it's moved to @flow in the change that fixes it.
"""

import base64
import datetime
import hashlib
import html.parser
import json
import os
import re
import shutil
import tempfile
import time

import shell as files

HERE = os.path.dirname(os.path.abspath(__file__))
EXAMPLES = os.path.join(os.path.dirname(HERE), "checks", "examples")
FLOWS = []
PASS = "throwaway test vault only"
NEW_PASS = "seven invented paper boats"
SCREENS = ["today", "week", "month", "year", "tasks", "plans", "money", "magnetism", "records", "categories", "settings"]


def flow(name):
    def add(work):
        FLOWS.append((name, work))
        return work
    return add


def gap(name, step):
    def add(work):
        def run(t):
            t.step, t.name = step, name
            work(t)
        FLOWS.append((name, run))
        return work
    return add


# The app's own store, as the page has it open, for looking at exactly what's in it.
STORE = "(await import(new URL('js/store.js', document.baseURI).href))"

# Makes the look for changes that happens every 30 seconds happen every second.
HURRY = "{ const real = window.setInterval; window.setInterval = (fn, ms, ...a) => real(fn, ms === 30000 ? 1000 : ms, ...a); }"

# Notes each short message at the bottom, since it's gone again in three seconds.
SAID = """window.said ||= (() => {
  const said = [];
  new MutationObserver((list) => list.forEach((m) => {
    if (m.target.id === 'toast' && m.addedNodes.length) said.push(m.target.textContent);
  })).observe(document, { childList: true, subtree: true });
  return said;
})();"""

# Sets the page's clock to a moment, from which it runs on.
AT = """{ const Real = Date, off = %d - Real.now();
  window.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); }
    static now() { return Real.now() + off; }
  }; }"""

ERROR = "(document.querySelector('dialog[open]') || document.getElementById('view')).querySelector('.form-error')?.textContent || ''"

# One made-up record of each kind the quick add box doesn't make.
MORE = """{
  const s = STORE;
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  await s.save('events', { title: 'Choir practice', categoryId: s.state.categories[0].id, repeat: 'once', date: day, start: 1080, end: 1140 });
  const a = await s.save('accounts', { name: 'Jam jar', kind: 'checking', balance: { amount: 12345, asOf: day, by: 'hand', setAt: Date.now() }, lastImportAt: null, fileKeys: [], csv: null });
  await s.save('moneyCats', { id: 'made-up-cat', name: 'Kites', kind: 'spend', order: 90, budgets: {} });
  await s.save('moneyRules', { id: 'made-up-rule', key: 'kite shop', categoryId: 'made-up-cat', otherAccountId: null, deleted: false });
  await s.save('transactions', { accountId: a.id, date: day, amount: -450, description: 'KITE SHOP', source: 'hand', note: '', categoryId: 'made-up-cat', sortedBy: 'hand' });
  await s.save('moneyPlans', { kind: 'goal', name: 'Bigger kite', target: 50000, accountId: a.id, share: null, by: null });
  await s.save('life', { kind: 'framework', layer: 'principles', status: 'adopted', name: 'Principle piece', meaning: 'Made up.', why: '', inLife: '', restsOn: [], conflictsWith: [], sourceIds: [], strainCats: [] });
  await s.save('life', { kind: 'framework', layer: 'practices', status: 'adopted', name: 'Practice piece', meaning: 'Made up.', why: '', inLife: '', restsOn: [], conflictsWith: [], sourceIds: [], strainCats: [] });
  await s.save('life', { kind: 'record', group: 'people', fields: { name: 'Sample Person' }, notes: '', from: null, to: null, deleted: false });
  await s.flushWrites();
}""".replace("STORE", STORE)
# Where each of those shows.
SHOWN = {"today": "Choir practice", "week": "Choir practice", "month": "Choir practice", "tasks": "Water the plants", "plans": "Practice piece",
         "money": "Jam jar", "magnetism": "Principle piece", "records": "Sample Person", "categories": "Errands", "settings": "Backups"}


class Tools:
    def __init__(self, browser, server, root, was, tmp):
        self.browser, self.make_server, self.root, self.was, self.tmp = browser, server, root, was, tmp
        self.bad, self.count, self.devices, self.servers, self.folders = [], 0, [], [], []
        self.step = self.name = None  # set for a known gap

    # Saying what should be true.
    def eq(self, name, got, want):
        self.count += 1
        if got != want:
            self.bad.append(f"{name}: got {json.dumps(got, ensure_ascii=False, default=str)[:500]}, expected {json.dumps(want, ensure_ascii=False, default=str)[:500]}")

    def ok(self, name, value):
        self.eq(name, bool(value), True)

    def same(self, name, got, want):
        """The same records with the same contents. Names what differs, since a whole store is a lot to read."""
        self.count += 1
        off = []
        for s in sorted({*got, *want}):
            a, b = got.get(s, {}), want.get(s, {})
            if s == "settings":
                a, b = {"settings": a}, {"settings": b}
            for i in sorted({*a, *b}):
                if a.get(i) != b.get(i):
                    off.append(f"{s}:{i} is {json.dumps(a.get(i))[:200]}, expected {json.dumps(b.get(i))[:200]}")
        if off:
            self.bad.append(f"{name}: {len(off)} records differ. {'; '.join(off[:3])}")

    def kept(self, name, got, holds):
        """Everything an example holds is there, unchanged. Only new reminders for bills may have come
        with it: Bearings adds those itself while it's open."""
        extra = {i: r for i, r in got["tasks"].items() if i not in holds["tasks"]}
        self.eq(f"{name}: anything new is a reminder", [r["title"] for r in extra.values() if not r.get("reminderKey")], [])
        self.same(name, {**got, "tasks": {i: r for i, r in got["tasks"].items() if i not in extra}}, {**holds, "settings": holds["settings"]["settings"]})

    def told(self, name, d, words):
        """The form in front says it didn't work, in these words."""
        self.count += 1
        try:
            d.until(f"({ERROR}).includes({json.dumps(words)})", "the words", 10)
        except Exception:  # noqa: BLE001
            self.bad.append(f"{name}: expected the words “{words}”, but it says “{d.js(ERROR)}” in: {d.text()[:200]}")

    def toast(self, name, d, words):
        """The short message at the bottom says this, or did since the last one looked for."""
        self.count += 1
        try:
            d.until(f"said.some((x) => x.includes({json.dumps(words)}))", "the message", 10)
        except Exception:  # noqa: BLE001
            self.bad.append(f"{name}: expected the message “{words}”, but it said {json.dumps(d.js('said'), ensure_ascii=False)}")
        d.js("said.length = 0")

    # Making things.
    def server(self, root=None):
        s = self.make_server(root or self.root, self.was)
        self.servers.append(s)
        return s

    def device(self, server=None, fingerprint=False, hurry=False, at=None):
        d = self.browser.device()
        self.devices.append(d)
        if server:
            d.open(server.url)
            d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": SAID})
            d.js(SAID)
            if fingerprint:
                d.finger = d.passkeys()
            if hurry:
                self.hurry(d)
            if at:
                d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": AT % at})
            if fingerprint or hurry or at:  # these count from the next page load
                d.reload()
        return d

    def window(self, d, url):
        """A second window of this device."""
        d2 = self.browser.device(beside=d)
        self.devices.insert(0, d2)  # closed before the device it belongs to
        d2.open(url)
        d.ask("Page.bringToFront")  # typing goes to the window in front
        return d2

    def look_for_update(self, d):
        d.js("await (await navigator.serviceWorker.getRegistration()).update(); 0")

    def hurry(self, d):
        """From the next page load on, it looks for changes every second instead of every 30."""
        d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": HURRY})

    def wrong_finger(self, d):
        """From now on the device's reader sees a finger it doesn't know."""
        d.ask("WebAuthn.setUserVerified", {"authenticatorId": d.finger, "isUserVerified": False})

    def right_finger(self, d):
        """A new reader, with nothing saved in it: the browser goes on refusing with the one that saw a wrong finger."""
        d.ask("WebAuthn.removeVirtualAuthenticator", {"authenticatorId": d.finger})
        d.finger = d.passkeys()

    def next_version(self, by=1):
        """A copy of this version made to look like the one after it: a number higher, and a mark in every file of code.
        by=2 makes the one after that."""
        into = os.path.join(tempfile.mkdtemp(prefix="bearings-next-"), "app")
        self.folders.append(os.path.dirname(into))
        shutil.copytree(self.root, into, ignore=shutil.ignore_patterns(".git*", "checks", "tools", "__pycache__"))
        for folder, _, names in os.walk(into):
            for n in names:
                if n.endswith((".js", ".html")):
                    with open(os.path.join(folder, n), "ab") as f:
                        f.write((b"\n<!-- next version -->\n" if n.endswith(".html") else b"\n// next version\n") * by)
        path = os.path.join(into, "sw.js")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(re.sub(r"bearings-v(\d+)", lambda m: f"bearings-v{int(m.group(1)) + by}", text))
        files.stamp(into)
        return into

    def rig(self, s):
        """Lets a server fail in more ways than being down. sick: answers every page and file with this
        error. only: the files it still gives before the connection drops; None for all."""
        s.sick, s.only = None, None

        class Rigged(s.RequestHandlerClass):
            def do_GET(self):
                path = self.path.split("?")[0]
                if s.only is not None and path not in s.only:
                    self.close_connection = True
                elif s.sick and not s.down:
                    self.answer(s.sick, b"<h1>The host has a problem</h1>", "text/html")
                else:
                    super().do_GET()

        s.RequestHandlerClass = Rigged

    # Looking at things.
    def records(self, d):
        """Every record the open app has, readable, as { store: { id: record } }. There must be none
        on the device that it can't open."""
        spoiled = d.js(f"{STORE}.damagedKeys()")
        if spoiled:
            self.bad.append(f"records that can't be opened: {spoiled[:5]}")
        return d.js(f"{{ const s = {STORE}; await s.flushWrites(); JSON.parse(JSON.stringify(Object.fromEntries("
                    "Object.entries(s.state).map(([k, v]) => [k, Array.isArray(v) ? Object.fromEntries(v.map((r) => [r.id, r])) : v])))); }")

    def disk(self, d):
        """What's on the device's disk, as it is: { store: [rows] }."""
        return d.js("""{
          const db = await new Promise((ok, no) => { const r = indexedDB.open('bearings'); r.onsuccess = () => ok(r.result); r.onerror = no; });
          const out = {};
          for (const s of db.objectStoreNames) out[s] = await new Promise((ok, no) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); r.onerror = no; });
          db.close();
          out;
        }""")

    def says(self, name, d, words, not_words=None):
        """The open screen has these words, and not the others."""
        text = re.sub(r"\s+", " ", d.text())
        self.eq(name, words if words in text else text[:500], words)
        if not_words:
            self.ok(f"{name}, and not “{not_words}”", not_words not in text)

    def hidden(self, name, d):
        """No passphrase can be read over someone's shoulder."""
        d.until("document.querySelector('input[autocomplete$=\"-password\"]')", "the box for a passphrase")
        self.eq(f"{name}: a passphrase is hidden as it's typed", d.js("[...document.querySelectorAll('input[autocomplete$=\"-password\"]')].map((i) => i.type).filter((x, i, all) => all.indexOf(x) === i)"), ["password"])

    def shift(self, d, minutes):
        """The page's clock jumps ahead."""
        d.js("{ const real = Date.now.bind(Date); Date.now = () => real() + %d * 60000; }" % minutes)

    def titles(self, d, store="tasks"):
        return sorted(r["title"] for r in self.records(d)[store].values() if not r.get("deleted"))

    def offline_copy(self, d):
        """Everything kept for opening offline: { cache: { path: sha256 } }."""
        return d.js("""{
          const out = {};
          for (const n of await caches.keys()) {
            const c = await caches.open(n);
            out[n] = {};
            for (const r of await c.keys()) {
              const h = await crypto.subtle.digest('SHA-256', await (await c.match(r)).arrayBuffer());
              out[n][new URL(r.url).pathname] = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
            }
          }
          out;
        }""")

    def running(self, d):
        """The code the page that's open was made from: { path: sha256 }."""
        frame = d.ask("Page.getResourceTree")["frameTree"]
        out = {}
        for r in frame["resources"]:
            if r["type"] == "Script" and "/js/" in r["url"]:
                got = d.ask("Page.getResourceContent", {"frameId": frame["frame"]["id"], "url": r["url"]})
                body = base64.b64decode(got["content"]) if got["base64Encoded"] else got["content"].encode()
                out["js/" + r["url"].split("/js/", 1)[1]] = hashlib.sha256(body).hexdigest()
        self.ok("the page's code could be read", len(out) > 40)
        return out

    def offline_ready(self, d, root, wait=20):
        """Waits until that version's offline copy is the only one and is in use."""
        d.until(f"navigator.serviceWorker.controller && (await caches.keys()).join() === '{cache_name(root)}'", f"the offline copy {cache_name(root)}", wait)

    def kept_whole(self, d, root):
        """Waits until all of that version is in its offline copy, whether it's in use yet or not."""
        d.until(f"!!(await caches.match('./', {{ cacheName: '{cache_name(root)}' }}))", f"all of the offline copy {cache_name(root)}")

    def locked(self, d):
        return d.js("document.body.classList.contains('gated') && document.getElementById('gate-pass') !== null || document.getElementById('gate-code') !== null")

    # Steps most walks need.
    def set_up(self, d, passphrase=PASS):
        """First-time setup. Returns the recovery key it showed."""
        d.type("#gate-pass", passphrase)
        d.type("#gate-pass2", passphrase)
        d.click("Continue")
        key = self.shown_key(d)
        d.click("#gate-saved")
        d.click("#gate-continue")
        d.until("!document.getElementById('recovery-key')", "the next screen")
        self.past_offer(d)
        return key

    def shown_key(self, d):
        return re.sub(r"\s", "", d.until("document.getElementById('recovery-key')?.innerText", "the recovery key"))

    def past_offer(self, d, title="Today"):
        """Says no to unlocking with a fingerprint, where the device has one, and waits for the app."""
        d.until(f"document.querySelector('[data-action=\"gate-device-skip\"]') || document.title === '{title}, Bearings'", title)
        if d.js("!!document.querySelector('[data-action=\"gate-device-skip\"]')"):
            d.click("Not now")
        d.until(f"document.title === '{title}, Bearings'", title)

    def unlock(self, d, passphrase=PASS):
        d.type("#gate-pass", passphrase)
        d.click("Unlock")
        d.until("!document.body.classList.contains('gated')", "it to open")

    def refused(self, name, d, passphrase):
        """This passphrase doesn't open it, and it says so."""
        d.type("#gate-pass", passphrase)
        d.click("Unlock")
        self.told(name, d, "That passphrase didn't work.")
        self.ok(f"{name}, and it stays locked", self.locked(d))

    def settle(self, d):
        """Waits until what's being saved and synced is done, whether it worked or not."""
        d.js(f"await {STORE}.flushWrites()")
        d.js("await (await import(new URL('js/sync.js', document.baseURI).href)).syncNow()")

    def lock(self, d):
        self.settle(d)
        self.go(d, "settings")
        d.click("Lock now")
        d.until("document.getElementById('gate-pass')", "the lock screen")

    def to_recovery(self, d, key):
        d.click("Use your recovery key")
        d.type("#gate-code", key)
        d.click("Unlock")

    def go(self, d, name):
        d.js(f"location.hash = '#{name}'")
        d.until(f"document.title.toLowerCase().startsWith('{name}')", f"the {name} screen")

    def enter(self, d):
        d.ask("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r"})
        d.ask("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13})

    def add_task(self, d, name):
        """Types a task into the box on the screen that's open, and waits until it's on the disk."""
        d.type("#quick-input", name)
        self.enter(d)
        d.until(f"{STORE}.state.tasks.some((t) => t.title === {json.dumps(name)})", f"the task {name}")
        d.js(f"await {STORE}.flushWrites()")

    def fill(self, d):
        """A task typed in, and a made-up record of every other kind."""
        self.add_task(d, "Water the plants")
        d.js(MORE)

    def press(self, d, action):
        d.click(f'[data-action="{action}"]')

    def backup(self, d):
        """Downloads a backup from Settings. Returns the file."""
        self.go(d, "settings")
        d.js("said.length = 0")
        self.press(d, "set-backup")
        path = d.downloaded()
        self.toast("a backup is downloaded", d, "Backup downloaded")
        return path

    def file_of(self, backup, name="backup.json"):
        """Writes a backup out as a file, to be chosen on a screen."""
        folder = tempfile.mkdtemp(prefix="bearings-file-")
        self.folders.append(folder)
        path = os.path.join(folder, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(backup if isinstance(backup, str) else json.dumps(backup))
        return path

    def choose(self, d, path):
        """Chooses a backup on the set-up screen or the lock screen."""
        d.until("document.getElementById('gate-file')", "the place to choose a file")
        d.file("#gate-file", path)
        d.until("document.querySelector('[data-form=\"gate-restore\"]')", "the backup to be read")

    def restore_on_gate(self, d, path, passphrase=PASS):
        """Chooses a backup on the set-up screen and opens it with its passphrase."""
        self.choose(d, path)
        d.type("#gate-pass", passphrase)
        d.click("Restore")
        self.past_offer(d)

    def turn_on_sync(self, d):
        self.go(d, "settings")
        self.press(d, "set-sync-on")
        d.click('#dlg [type="submit"]')
        d.until("/^On\\. Last synced/.test(document.getElementById('sync-state')?.innerText)", "sync to be on")

    def link_code(self, d):
        self.go(d, "settings")
        self.press(d, "set-sync-link")
        code = re.sub(r"\s", "", d.until("document.querySelector('dialog[open] .link-code')?.innerText", "the link code"))
        d.click("Done")
        return code

    def link(self, d, code, passphrase=PASS):
        d.click("Link this device")
        d.type("#gate-link-code", code)
        d.type("#gate-pass", passphrase)
        d.click("Link")
        self.past_offer(d)
        self.settle(d)

    def every_screen(self, d, shown):
        """Opens every screen and looks for what each should show."""
        for name in SCREENS:
            self.go(d, name)
            text = d.js("document.getElementById('view').innerText + [...document.querySelectorAll('#view input')].map((i) => `\\n${i.value}`).join('')")
            self.ok(f"the {name} screen opens", "this screen didn't open" not in text and len(text) > 40)
            if name in shown:
                self.eq(f"the {name} screen shows {shown[name]}", shown[name] if shown[name] in text else text[:300], shown[name])

    def finish(self):
        if self.step and self.bad:  # still wrong, as expected
            print(f"      Known gap ({self.step}): {self.name}", flush=True)
            self.bad = []
        elif self.step:
            self.bad = ["a known gap works now: change @gap to @flow"]
        for d in self.devices:
            if d.target:
                d.js("1")  # takes in what the page has said since
            for e in d.errors:
                self.bad.append(f"the page reported: {str(e)[:600]}")

    def snap(self, name):
        for i, d in enumerate(self.devices):
            try:
                d.picture(os.path.join(self.tmp, f"{re.sub('[^a-z0-9]+', '-', name.lower())}-{i}.png"))
            except Exception:  # noqa: BLE001
                pass

    def close(self):
        for d in self.devices:
            d.close()
        for s in self.servers:
            s.stop()
        for f in self.folders:
            shutil.rmtree(f, ignore_errors=True)


def cache_name(root):
    with open(os.path.join(root, "sw.js"), encoding="utf-8") as f:
        name = re.search(r"const CACHE = '([^']+)'", f.read()).group(1)
    number = files.noted(root)  # version 38 and older have none
    return f"{name}-{number[:8]}" if number else name


def shell(root):
    """The files sw.js keeps for opening offline."""
    with open(os.path.join(root, "sw.js"), encoding="utf-8") as f:
        return re.findall(r"'([^']+)'", re.search(r"const SHELL = \[(.*?)\];", f.read(), re.S).group(1))


def sha(root, path):
    with open(os.path.join(root, "index.html" if path in ("/", "./") else path.lstrip("/")), "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def whole_copy(root):
    """The offline copy as it should be: this version's files and nothing else."""
    return {cache_name(root): {"/" + p.removeprefix("./"): sha(root, p) for p in shell(root)}}


def readable(text, words):
    """Which of these words can be read in text. A single word has to match exactly: sealed text is a
    long run of random letters, and a short word in any case turns up in it by accident."""
    return [w for w in words if (w.lower() in text.lower() if " " in w else w in text)]


# Everything a person typed in these walks, none of which may be readable outside the open app.
TYPED = ["Water the plants", "Choir", "Jam jar", "kite shop", "Bigger kite", "Practice piece", "Principle piece", "Sample Person", "Errands", PASS]


# ---------- Setting up, locking and getting back in ----------

@flow("set up: a poor passphrase is turned away in words, a good one opens it")
def setting_up(t):
    d = t.device(t.server())
    d.js("navigator.storage.persist = () => { window.asked = true; return Promise.resolve(true); }; 0")
    t.hidden("set-up", d)
    for name, a, b, words in [
        ("too short", "kite jam", "kite jam", "Use at least 12 characters."),
        ("easy to guess", "password password", "password password", "That's easy to guess: it's built from a very common passphrase."),
        ("typed differently the second time", PASS, PASS + "s", "The two passphrases don't match."),
    ]:
        d.type("#gate-pass", a)
        d.type("#gate-pass2", b)
        d.click("Continue")
        t.told(name, d, words)
    t.eq("nothing was set up yet", t.disk(d)["vault"], [])
    d.type("#gate-pass2", PASS)
    d.click("Continue")
    key = t.shown_key(d)
    t.ok("it shows a recovery key", re.fullmatch(r"([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}", key))
    t.ok("it can't be passed over before it's saved", d.js("document.getElementById('gate-continue').disabled"))
    t.ok("nothing is said about a file yet", not d.js("document.getElementById('key-care').offsetHeight"))
    d.click("Save as a file")
    path = d.downloaded()
    d.until("document.getElementById('key-care').offsetHeight", "what to do with the file")
    t.says("it says what to do with the file", d, "The file bearings-recovery-key.txt opens Bearings for anyone who finds it. Move it off this device")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    t.eq("the file is named for what it is", os.path.basename(path), "bearings-recovery-key.txt")
    t.eq("the file holds the key that was shown", re.findall(r"[0-9A-Z]{4}(?:-[0-9A-Z]{4})+", text), [key])
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.past_offer(d)
    t.eq("it starts with its categories", [c["name"] for c in sorted(t.records(d)["categories"].values(), key=lambda c: c["createdAt"])],
         ["Work", "Errands", "Home", "Bills", "Health", "Social"])
    t.ok("the browser is asked not to clear it when space runs low", d.js("window.asked"))
    t.go(d, "settings")
    t.says("warnings about overlaps are on until they're turned off", d, "Overlap warnings On.")
    t.lock(d)
    t.to_recovery(d, key.replace("-", " ").lower())
    d.until("document.querySelector('[data-action=\"gate-reset-skip\"]')", "the saved key to open it")
    t.ok("the saved key opens it, typed loosely", True)
    t.hidden("a new passphrase", d)


@flow("something wrong with one screen, or with the browser's storage, is said in words and keeps nobody out of the rest")
def broken(t):
    d = t.device(t.server())
    t.set_up(d)
    # As when a record is in a shape this version can't show.
    d.js(f"{STORE}.state.life.push({{ id: 'made-up', get kind() {{ throw new Error('made up for this check'); }} }}); 0")
    t.go(d, "records")
    t.says("the screen says so", d, "Something saved in Bearings can't be shown, so this screen didn't open. Nothing was deleted.")
    t.go(d, "settings")
    t.says("Settings still opens, with its backup", d, "Download a backup")
    d.errors = [e for e in d.errors if "made up for this check" not in str(e)]
    d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": "IDBFactory.prototype.open = () => { throw new Error('No storage here'); };"})
    d.reload()
    d.until("document.body.innerText.includes(\"couldn't open its storage\")", "it to say it can't open its storage", 8)
    t.says("and what to do", d, "Private browsing windows can block storage. Try a normal window.")


@flow("lock now, a wrong passphrase, then the right one")
def locking(t):
    d = t.device(t.server())
    t.set_up(d)
    t.fill(d)
    had = t.records(d)
    d.js("window.heard = []; window.tab = new BroadcastChannel('bearings-lock'); tab.onmessage = (e) => heard.push(e.data); 0")
    t.lock(d)
    t.eq("other tabs are told", d.until("heard.length && heard"), ["lock"])
    t.hidden("the lock screen", d)
    t.eq("nothing shows while it's locked", readable(d.js("document.documentElement.outerHTML"), TYPED[:-1]), [])
    t.eq("nothing can be read on its disk", readable(json.dumps(t.disk(d)), TYPED), [])
    t.refused("a wrong passphrase", d, "throwaway test vault only?")
    d.click("Unlock")  # with what was typed still there
    t.to_recovery(d, "0000-" * 7 + "0000")
    t.told("a wrong recovery key", d, "That recovery key didn't work.")
    d.click("Use your passphrase instead")
    t.unlock(d)  # straight to the app: a new passphrase is only offered after a recovery key that worked
    t.same("everything is there again", t.records(d), had)
    d.js("tab.postMessage('lock'); 0")
    d.until("document.getElementById('gate-pass')", "it to lock when another tab says so")
    d.reload()
    d.until("document.getElementById('gate-pass')", "the lock screen")
    t.unlock(d)
    t.same("and after closing and opening the app", t.records(d), had)


@flow("left alone past its time, the first touch finds it locked, and what was half typed comes back")
def left_alone(t):
    d = t.device(t.server())
    t.set_up(d)
    t.go(d, "tasks")
    t.add_task(d, "Water the plants")
    d.click('[data-action="edit-task"]')
    d.type("#dlg .title-input", "Water the garden")


    def press(key="Shift", **more):
        d.ask("Input.dispatchKeyEvent", {"type": "keyDown", "key": key, **more})
        d.ask("Input.dispatchKeyEvent", {"type": "keyUp", "key": key})

    t.shift(d, 14)
    press()
    t.ok("14 minutes is still in time", not t.locked(d))
    t.shift(d, 16)
    press("x", text="x")
    d.until("document.getElementById('gate-pass')", "it to lock")
    t.eq("the key that found it locked isn't typed anywhere", d.js("document.getElementById('gate-pass').value"), "")
    t.eq("nothing shows while it's locked", readable(d.js("document.documentElement.outerHTML"), ["Water"]), [])
    t.unlock(d)
    t.eq("the half typed change is back", d.until("document.querySelector('dialog[open] .title-input')?.value"), "Water the garden")
    t.eq("and wasn't saved on its own", t.titles(d), ["Water the plants"])
    d.click('#dlg [type="submit"]')
    d.until("!document.querySelector('dialog[open]')", "it to be saved")

    # Another time chosen in Settings.
    t.go(d, "settings")
    d.js("{ const s = document.getElementById('set-lock-after'); s.value = '30'; s.dispatchEvent(new Event('change', { bubbles: true })); } 0")
    t.toast("another time can be chosen", d, "Locks after 30 minutes without use")
    d.js(f"await {STORE}.flushWrites()")
    d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": "{ const real = window.setInterval; window.setInterval = (fn, ms, ...a) => real((...x) => { if (ms !== 15000 || window.ticks) fn(...x); }, ms === 15000 ? 100 : ms, ...a); }"})
    d.reload()  # from here on the look every 15 seconds happens only when it's let, and at once
    t.unlock(d)
    t.shift(d, 29)
    press()
    t.ok("29 minutes is in time now", not t.locked(d))
    for name, back in [
        ("coming back to its tab", "document.dispatchEvent(new Event('visibilitychange'))"),
        ("coming back to its window", "window.dispatchEvent(new Event('focus'))"),
        ("coming back with the Back button", "window.dispatchEvent(new Event('pageshow'))"),
        ("nobody touching it at all", "window.ticks = true"),
    ]:
        t.shift(d, 31)
        d.js(f"{back}; 0")
        try:
            d.until("document.getElementById('gate-pass')", "it to lock", 4)
            locked = True
        except Exception:  # noqa: BLE001
            locked = False
        t.ok(f"it locks: {name}", locked)
        if locked:
            t.unlock(d)


@flow("forgot the passphrase: the recovery key opens it, and a new passphrase is set")
def forgot(t):
    d = t.device(t.server())
    key = t.set_up(d)
    t.fill(d)
    had = t.records(d)
    d.reload()
    wrong = key[:-1] + ("0" if key[-1] != "0" else "8")
    t.to_recovery(d, wrong)
    t.told("a wrong recovery key", d, "That recovery key didn't work.")
    d.type("#gate-code", "not a key")
    d.click("Unlock")
    t.told("something that isn't one", d, "That isn't a recovery key.")
    d.type("#gate-code", key)
    d.click("Unlock")
    d.until("document.querySelector('[data-form=\"gate-reset\"]')", "the offer of a new passphrase")
    d.type("#gate-pass", NEW_PASS)
    d.type("#gate-pass2", PASS)
    d.click("Save passphrase")
    t.told("two that differ", d, "The two passphrases don't match.")
    d.type("#gate-pass2", NEW_PASS)
    d.click("Save passphrase")
    d.until("document.title === 'Today, Bearings'", "Today")
    t.same("everything is there", t.records(d), had)
    t.lock(d)
    t.refused("the forgotten one is gone", d, PASS)
    t.unlock(d, NEW_PASS)
    t.same("the new one opens the same records", t.records(d), had)


@flow("change the passphrase in Settings")
def change_passphrase(t):
    d = t.device(t.server())
    key = t.set_up(d)
    t.fill(d)
    had = t.records(d)
    t.go(d, "settings")
    d.js(f"await {STORE}.saveSettings({{ lastBackupAt: Date.now() }}); 0")
    t.says("a backup from today is said to be", d, "Your last backup was today.", "Make a fresh one")
    # 15 days later, only while the screen is drawn once, or it would lock.
    line = d.js("""{
      const Now = window.Date;
      %s
      window.dispatchEvent(new Event('hashchange'));
      const p = [...document.querySelectorAll('.set-note')].find((x) => x.innerText.startsWith('Your last backup'));
      const out = [p.innerText.endsWith('Make a fresh one so it has your recent changes.'), p.classList.contains('is-warn')];
      window.Date = Now;
      window.dispatchEvent(new Event('hashchange'));
      out;
    }""" % (AT % int((time.time() + 15 * 86400) * 1000)))
    t.eq("after 15 days it says to make another, and stands out", line, [True, True])
    had["settings"] = t.records(d)["settings"]
    t.press(d, "set-pass")
    t.hidden("changing it", d)
    for name, current, first, second, words in [
        ("a poor new one", PASS, "qwertyuiop[]", "qwertyuiop[]", "That's easy to guess"),
        ("two that differ", PASS, NEW_PASS, PASS, "The two passphrases don't match."),
        ("the wrong current one", NEW_PASS, NEW_PASS, NEW_PASS, "That isn't your current passphrase."),
    ]:
        for box, text in (("current", current), ("next", first), ("next2", second)):
            d.type(f"#dlg [name={box}]", text)
        d.click('#dlg [type="submit"]')
        t.told(name, d, words)
    d.type("#dlg [name=current]", PASS)
    d.click('#dlg [type="submit"]')
    t.toast("it says so", d, "Passphrase changed")
    t.go(d, "settings")
    t.says("the backup from before needs the old one", d, "before your passphrase changed. It still opens with the old one, so make a fresh backup.")
    t.lock(d)
    t.refused("the old one", d, PASS)
    t.unlock(d, NEW_PASS)
    t.same("the new one opens the same records", t.records(d), had)
    t.lock(d)
    t.to_recovery(d, key)
    d.click("Keep my old passphrase")
    d.until("!document.body.classList.contains('gated')", "it to open")
    t.same("the recovery key still opens it", t.records(d), had)


@flow("a new recovery key: the old one works until the new one is taken into use")
def new_recovery_key(t):
    d = t.device(t.server())
    old = t.set_up(d)

    def make():
        t.go(d, "settings")
        t.press(d, "set-recovery")
        d.type("#dlg [name=current]", PASS)
        d.click('#dlg [type="submit"]')
        return t.shown_key(d)

    def opens(key):
        t.to_recovery(d, key)
        d.click("Keep my old passphrase")
        d.until("!document.body.classList.contains('gated')", "it to open")
        t.ok("it opens", True)

    t.go(d, "settings")
    t.press(d, "set-recovery")
    d.type("#dlg [name=current]", NEW_PASS)
    d.click('#dlg [type="submit"]')
    t.told("it asks who you are first", d, "That isn't your current passphrase.")
    d.click("Cancel")
    unused = make()
    d.click("Use this key")
    t.told("it has to be saved first", d, "Save the key first, then tick the box.")
    d.click("Cancel")
    t.lock(d)
    opens(old)
    new = make()
    t.eq("each is a new one", len({old, unused, new}), 3)
    d.click("Save as a file")
    with open(d.downloaded(), encoding="utf-8") as f:
        t.ok("the file holds the new key", new in f.read())
    d.click("#dlg [name=saved]")
    d.click("Use this key")
    t.toast("it says so", d, "Recovery key changed")
    t.lock(d)
    for name, key in (("the old key is done", old), ("the one never used isn't one", unused)):
        d.js("document.getElementById('gate-code') || document.querySelector('[data-action=\"gate-mode\"]').click()")
        d.type("#gate-code", key)
        d.click("Unlock")
        t.told(name, d, "That recovery key didn't work.")
    d.type("#gate-code", new)
    d.click("Unlock")
    d.click("Keep my old passphrase")
    d.until("!document.body.classList.contains('gated')", "the new key to open it")
    t.lock(d)
    t.unlock(d)


# ---------- Fingerprint ----------

@flow("unlock with a fingerprint, turned on at set-up")
def fingerprint(t):
    d = t.device(t.server(), fingerprint=True)
    d.type("#gate-pass", PASS)
    d.type("#gate-pass2", PASS)
    d.click("Continue")
    t.shown_key(d)
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.press(d, "gate-device-on")
    d.until("document.title === 'Today, Bearings'", "Today")
    t.fill(d)
    had = t.records(d)
    d.reload()
    t.press(d, "gate-device")
    d.until("document.title === 'Today, Bearings'", "it to open")
    t.same("the fingerprint opens it", t.records(d), had)
    t.lock(d)
    t.wrong_finger(d)
    t.press(d, "gate-device")
    t.told("a finger it doesn't know", d, "didn't finish. Try again, or use your passphrase.")
    t.ok("it stays locked", t.locked(d))
    t.unlock(d)
    t.same("the passphrase still opens it", t.records(d), had)


@flow("a fingerprint refused at set-up, then turned on in Settings, and off again")
def fingerprint_later(t):
    d = t.device(t.server(), fingerprint=True)
    t.wrong_finger(d)
    d.type("#gate-pass", PASS)
    d.type("#gate-pass2", PASS)
    d.click("Continue")
    t.shown_key(d)
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.press(d, "gate-device-on")
    t.told("a finger it doesn't know can't be set up", d, "wasn't set up. Try again, or keep using your passphrase.")
    t.past_offer(d)
    t.eq("it's off", t.disk(d)["vault"][0]["device"], None)
    t.right_finger(d)
    t.add_task(d, "Water the plants")
    t.go(d, "settings")
    t.press(d, "set-device")
    d.type("#dlg [name=current]", NEW_PASS)
    d.click("Continue")
    t.told("it asks who you are first", d, "That isn't your current passphrase.")
    t.eq("it's still off", t.disk(d)["vault"][0]["device"], None)
    d.type("#dlg [name=current]", PASS)
    d.click("Continue")
    d.until("document.querySelector('dialog[open] [data-form=\"set-device-on\"]')", "the second step")
    d.click('#dlg [type="submit"]')
    t.toast("it says so", d, " is on")
    t.lock(d)
    t.press(d, "gate-device")
    d.until("!document.body.classList.contains('gated')", "it to open")
    t.eq("it opens what was there", t.titles(d), ["Water the plants"])
    t.go(d, "settings")
    t.press(d, "set-device")
    t.toast("off again", d, " is off")
    t.lock(d)
    t.ok("the lock screen doesn't offer it any more", not d.js("!!document.querySelector('[data-action=\"gate-device\"]')"))
    t.eq("nothing of it is left on the disk", t.disk(d)["vault"][0]["device"], None)
    t.unlock(d)


# ---------- Backups ----------

@flow("download a backup, erase the device, and restore it with the passphrase or the recovery key")
def backup_and_back(t):
    s = t.server()
    d = t.device(s)
    key = t.set_up(d)
    t.fill(d)
    t.go(d, "settings")
    # On an iPhone the file goes through the share sheet, which can be closed without saving it.
    d.js("""Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
      navigator.canShare = () => true;
      navigator.share = () => { window.shared = true; return Promise.reject(new DOMException('Closed', 'AbortError')); }; 0""")
    t.press(d, "set-backup")
    d.until("window.shared && !document.querySelector('[data-action=\"set-backup\"]').disabled", "it to be closed without saving")
    t.eq("a backup that wasn't saved isn't counted", [d.js("said.some((x) => x.includes('Backup downloaded'))"), t.records(d)["settings"]["lastBackupAt"]], [False, None])
    t.says("Settings still says there is none", d, "You haven't made a backup yet.")
    d.js("delete navigator.userAgent; delete navigator.canShare; delete navigator.share; 0")
    had = t.records(d)
    path = t.backup(d)
    t.says("one that was saved is", d, "Your last backup was today.")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    t.ok("the file is named for what it is", re.fullmatch(r"bearings-backup-\d{4}-\d\d-\d\d\.json", os.path.basename(path)))
    t.eq("nothing in the file can be read", readable(text, [*TYPED, key]), [])
    t.eq("it holds every record", {k: sorted(b["id"] for b in v) for k, v in json.loads(text)["data"].items()},
         {k: ["settings"] if k == "settings" else sorted(v) for k, v in had.items()})
    kept = """new Promise((ok) => {
      const r = indexedDB.open('bearings-notify', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv', { keyPath: 'id' });
      r.onsuccess = () => {
        const tx = r.result.transaction('kv', 'readwrite');
        const all = tx.objectStore('kv').getAll();
        %s
        tx.oncomplete = () => { r.result.close(); ok(all.result.length); };
      };
    })"""
    d.js("await " + kept % "tx.objectStore('kv').put({ id: 'key', value: 'made up' });")  # what notifications keep, on a device that has them on
    t.press(d, "set-erase")
    d.click("Erase everything")
    t.told("erasing asks to be sure", d, "Tick the box to confirm.")
    d.click("#dlg [name=sure]")
    d.click("Erase everything")
    d.until("document.querySelector('[data-form=\"gate-setup\"]')", "the set-up screen")
    t.eq("nothing is left on the disk", {k: v for k, v in t.disk(d).items() if v}, {})
    t.eq("nor the key that opens notifications", d.js("await " + kept % ""), 0)
    t.choose(d, path)
    t.hidden("a backup's passphrase", d)
    d.type("#gate-pass", NEW_PASS)
    d.click("Restore")
    t.told("a wrong passphrase for it", d, "That passphrase doesn't open this backup.")
    t.eq("and still nothing on the disk", {k: v for k, v in t.disk(d).items() if v}, {})
    d.type("#gate-pass", PASS)
    d.click("Restore")
    t.past_offer(d)
    t.same("everything is back", t.records(d), had)
    t.lock(d)
    t.unlock(d)
    t.same("and it opens with the same passphrase", t.records(d), had)

    d2 = t.device(s)
    t.choose(d2, path)
    d2.click("Use the recovery key instead")
    d2.type("#gate-code", key)
    d2.click("Restore")
    d2.until("document.querySelector('[data-form=\"gate-reset\"]')", "the offer of a new passphrase")
    d2.type("#gate-pass", NEW_PASS)
    d2.type("#gate-pass2", NEW_PASS)
    d2.click("Save passphrase")
    d2.until("document.title === 'Today, Bearings'", "Today")
    t.same("the recovery key brings everything to another device", t.records(d2), had)
    t.lock(d2)
    t.refused("the backup's passphrase was replaced there", d2, PASS)
    t.unlock(d2, NEW_PASS)


@flow("restore from the lock screen, over what's there")
def restore_over(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.fill(d)
    path = t.backup(d)
    want = t.records(d)
    del want["settings"]["lastBackupAt"], want["settings"]["at"], want["settings"]["updatedAt"]

    d2 = t.device(s)
    t.set_up(d2, NEW_PASS)
    t.add_task(d2, "Buy stamps")
    t.lock(d2)
    before = t.disk(d2)
    d2.click("Use your recovery key")
    d2.click("Other ways in")
    t.choose(d2, path)
    d2.type("#gate-pass", NEW_PASS)
    t.ok("it warns first", "It replaces everything in Bearings on this device." in d2.text())
    d2.click("Replace with backup")
    t.told("this device's own passphrase isn't the backup's", d2, "That passphrase doesn't open this backup.")
    t.eq("nothing was changed", t.disk(d2), before)
    d2.type("#gate-pass", PASS)
    d2.click("Replace with backup")
    t.past_offer(d2, "Settings")
    got = t.records(d2)
    for k in ("lastBackupAt", "at", "updatedAt"):
        got["settings"].pop(k, None)
    t.same("it holds the backup and nothing else", got, want)
    t.lock(d2)
    t.refused("the passphrase from before", d2, NEW_PASS)
    t.unlock(d2)


@flow("a wrong or damaged file is turned away in words, and nothing changes")
def wrong_file(t):
    d = t.device(t.server())
    t.set_up(d)
    t.fill(d)
    with open(t.backup(d), encoding="utf-8") as f:
        good = json.load(f)
    text = json.dumps(good)
    box = json.loads(text)["data"]["tasks"][0]
    hurt = json.loads(text)
    hurt["data"]["tasks"][0]["ct"] = box["ct"][:20] + ("A" if box["ct"][20] != "A" else "B") + box["ct"][21:]
    less = json.loads(text)
    del less["data"]["tasks"]
    files = [
        ("a photo or a letter", "Dear diary, this is not a backup.", "That file isn't a Bearings backup."),
        ("some other app's file", {"app": "something else", "items": [1, 2, 3]}, "That file isn't a Bearings backup, or it's damaged."),
        ("a backup cut off partway", text[: len(text) // 2], "That file isn't a Bearings backup."),
        ("a backup with its tasks missing", less, "That file isn't a Bearings backup, or it's damaged."),
    ]
    had, before = t.records(d), t.disk(d)
    fresh = t.device(t.server())
    fresh.until("document.getElementById('gate-file')")
    for name, body, words in files:
        path = t.file_of(body)
        d.file("#set-file", path)
        t.toast(f"{name}, in Settings", d, words)
        t.ok(f"{name}: it doesn't ask for a passphrase", not d.js("document.getElementById('dlg').open"))
        fresh.file("#gate-file", path)
        t.toast(f"{name}, at set-up", fresh, words)
    d.file("#set-file", t.file_of(hurt))
    d.type("#dlg [name=pass]", PASS)
    d.click("Replace with backup")
    t.told("one task in it is damaged", d, "This backup is damaged: 1 task in it can't be opened. Nothing was changed.")
    d.click("Cancel")
    t.same("everything is as it was", t.records(d), had)
    t.eq("on the disk too", t.disk(d), before)
    t.eq("the new device is still empty", {k: v for k, v in t.disk(fresh).items() if v}, {})


@flow("restore in Settings: it goes back, sync turns off here, and the other device keeps what it has")
def restore_in_settings(t):
    s = t.server()
    d = t.device(s)
    key = t.set_up(d)
    t.add_task(d, "Water the plants")
    then = t.records(d)
    path = t.backup(d)
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.go(d, "tasks")
    t.add_task(d, "Buy stamps")
    t.go(d, "settings")
    t.press(d, "set-sync-now")
    d.until(f"(await import(new URL('js/sync.js', document.baseURI).href)).status().waiting === 0", "it to be sent")
    seen = {k: v["seq"] for k, v in s.sync.records.items()}
    d.file("#set-file", path)
    d.until("document.querySelector('dialog[open] [data-form=\"set-restore\"]')", "the backup to be read")
    t.says("it says first what happens to sync", d, "Sync turns off on this device. Turning it back on mixes the backup with what your other devices have")
    t.hidden("restoring", d)
    d.click("Use the recovery key instead")
    d.type("#dlg [name=code]", key)
    d.click("Replace with backup")
    t.toast("it says sync is off", d, "Backup restored. Turn sync back on here if you want it.")
    t.same("it's back to the backup", t.records(d), then)
    t.go(d, "settings")
    t.ok("sync is off here", d.js("document.getElementById('sync-state').innerText").startswith("Off."))
    t.eq("nothing went to the server", {k: v["seq"] for k, v in s.sync.records.items()}, seen)
    t.go(d2, "settings")
    t.press(d2, "set-sync-now")
    t.toast("the other device still syncs", d2, "Synced")
    t.eq("and has everything", t.titles(d2), ["Buy stamps", "Water the plants"])


# ---------- Sync ----------

@flow("turn on sync, link a second device by typing the code, and tasks show on both without a tap")
def linking(t):
    s = t.server()
    d = t.device(s)  # not hurried yet, so what it sends below goes out because it was saved
    t.set_up(d)
    t.fill(d)
    t.turn_on_sync(d)
    code = t.link_code(d)
    t.ok("the code is 16 letters and numbers", re.fullmatch(r"([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}", code))
    d2 = t.device(s, hurry=True)
    d2.click("Link this device")
    t.hidden("linking", d2)
    d2.type("#gate-pass", PASS)
    for name, typed, words in [
        ("too short", code[:9], "That isn't a link code."),
        ("mistyped", code[:-1] + ("0" if code[-1] != "0" else "8"), "That code isn't right. Check it against your other device. 4 more tries"),
    ]:
        d2.type("#gate-link-code", typed)
        d2.click('.gate [type="submit"]')
        t.told(name, d2, words)
    d2.type("#gate-link-code", code.replace("-", "").lower())
    d2.type("#gate-pass", NEW_PASS)
    d2.click('.gate [type="submit"]')
    t.told("the wrong passphrase", d2, "That passphrase didn't work. Use the one from your other device.")
    d2.type("#gate-pass", PASS)
    d2.click('.gate [type="submit"]')
    t.past_offer(d2)
    t.same("the second device has everything", t.records(d2), t.records(d))
    t.go(d, "tasks")
    t.go(d2, "tasks")
    shows = "document.getElementById('view').innerText.includes('%s')"
    t.add_task(d, "Buy stamps")
    d2.until(shows % "Buy stamps", "the first device's task to show on the second")
    t.settle(d)
    t.hurry(d)
    d.reload()
    t.unlock(d)
    t.add_task(d2, "Call the plumber")
    d.until(shows % "Call the plumber", "the second device's task to show on the first")
    t.same("both hold the same", t.records(d2), t.records(d))
    t.eq("with all three tasks", t.titles(d), ["Buy stamps", "Call the plumber", "Water the plants"])
    t.eq("the server can't read any of it", readable(repr(s.sync.records) + repr(s.sync.meta), [*TYPED, "stamps", "plumber"]), [])
    d3 = t.device(s)
    d3.click("Link this device")
    d3.type("#gate-link-code", code)
    d3.type("#gate-pass", PASS)
    d3.click('.gate [type="submit"]')
    t.told("a code works once", d3, "That code has already been used, or a newer one replaced it.")


@flow("what comes from another device waits while something is being typed, then shows")
def typing(t):
    s = t.server()
    a = t.device(s)
    t.set_up(a)
    t.turn_on_sync(a)
    b = t.device(s)
    t.link(b, t.link_code(a))
    t.go(b, "categories")
    first = b.js("document.querySelector('.cat-name').value")
    b.type(".cat-name", "Half a na")
    t.go(a, "categories")
    a.js(f"await {STORE}.save('categories', {{ name: 'From the other device', color: 'teal', createdAt: Date.now() }}); 0")
    t.settle(a)
    t.settle(b)
    t.eq("it arrived", b.js(f"{STORE}.state.categories.some((c) => c.name === 'From the other device')"), True)
    t.eq("what's half typed is still there, with the cursor in it", b.js("[document.querySelector('.cat-name').value, document.activeElement.matches('.cat-name')]"), ["Half a na", True])
    names = "[...document.querySelectorAll('.cat-name')].map((i) => i.value)"
    b.type(".cat-name", first)
    b.js("document.activeElement.blur(); 0")
    b.until(f"{names}.includes('From the other device')", "the other device's category to show")
    t.eq("nothing half typed was saved", "Half a na" in b.js(names), False)


@flow("what Google brings, or coming back to Bearings, waits while something is being typed")
def typing_google(t):
    d = t.device(t.server())
    t.set_up(d)
    t.go(d, "categories")
    first = d.js("document.querySelector('.cat-name').value")
    # As google.js saves an event changed there and a purchase from an alert.
    ways = {
        "an event from Google Calendar": f"""{{ const s = {STORE};
          await s.save('events', {{ title: 'Lunch', date: '2026-12-24', start: 720, end: 780, categoryId: null, deleted: false }}, {{ quiet: true, background: true }});
          s.emitChange(); }} 0""",
        "a purchase from an alert": f"await {STORE}.saveMany('transactions', [{{ id: 'made-up', accountId: 'acc', date: '2026-12-24', amount: -725, description: 'Corner Grocery', source: 'alert', importedAt: 1, categoryId: null, note: '' }}], {{ background: true }}); 0",
        "coming back to it": "document.dispatchEvent(new Event('visibilitychange')); 0",
    }
    for name, how in ways.items():
        d.type(".cat-name", "Half a na")
        d.js(how)
        time.sleep(0.3)
        t.eq(f"{name}: what's half typed is still there, with the cursor in it", d.js("[document.querySelector('.cat-name')?.value, document.activeElement.matches('.cat-name')]"), ["Half a na", True])
        t.eq(f"{name}: and isn't saved", d.js(f"{STORE}.state.categories.some((c) => c.name === 'Half a na')"), False)
    d.type(".cat-name", first)
    d.js("document.activeElement.blur(); 0")
    # A redraw that can't wait saves what's typed, as leaving the box does, and the screen stays whole.
    d.type(".cat-name", "Typed to the end")
    d.js(f"await {STORE}.save('tasks', {{ title: 'Water the plants', minutes: 5 }}); 0")
    d.until("document.querySelector('.cat-name')?.value === 'Typed to the end'", "the name to be saved")


@flow("a tab left open while Bearings was replaced in another locks, says why, and saves nothing")
def replaced(t):
    d = t.device(t.server())
    t.set_up(d)
    t.go(d, "tasks")
    t.add_task(d, "Water the plants")
    d.click('[data-action="edit-task"]')
    d.type("#dlg .title-input", "For the old one")
    # As another tab leaves it after restoring a backup of this same Bearings.
    d.js("""{
      const db = await new Promise((ok, no) => { const r = indexedDB.open('bearings'); r.onsuccess = () => ok(r.result); r.onerror = no; });
      await new Promise((ok, no) => {
        const tx = db.transaction('vault', 'readwrite');
        const s = tx.objectStore('vault');
        s.get('vault').onsuccess = (e) => s.put({ ...e.target.result, createdAt: e.target.result.createdAt + 1 });
        tx.oncomplete = ok;
        tx.onerror = no;
      });
      db.close();
      0;
    }""")
    d.click('#dlg [type="submit"]')
    d.until("document.getElementById('gate-news')?.innerText.includes('set up again or restored in another tab')", "the lock screen to say why")
    t.unlock(d)
    t.eq("what was typed for the old one isn't brought back", d.js("document.querySelectorAll('dialog[open]').length"), 0)
    t.eq("and wasn't saved", t.titles(d), ["Water the plants"])
    t.add_task(d, "Mow the lawn")
    t.eq("it saves again", t.titles(d), ["Mow the lawn", "Water the plants"])
    # The page notes what couldn't be saved for whoever looks into it.
    d.errors = [e for e in d.errors if "in another tab" not in str(e)]


@flow("a passphrase changed on one device is the one the other asks for")
def shared_passphrase(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))

    def change(old, new):
        t.go(d, "settings")
        t.press(d, "set-pass")
        for box, text in (("current", old), ("next", new), ("next2", new)):
            d.type(f"#dlg [name={box}]", text)
        d.click('#dlg [type="submit"]')

    look = "await (await import(new URL('js/sync.js', document.baseURI).href)).lookForKeys()"
    t.lock(d2)
    d2.js(look)
    change(PASS, NEW_PASS)
    t.toast("it says it's shared", d, "Your other devices switch to it when they're next online.")
    # The other device was on its lock screen all along, and hasn't looked again by itself.
    t.shift(d2, 1)
    t.refused("the old one, on a device that hadn't heard", d2, PASS)
    d2.until("document.getElementById('gate-news').innerText", "it to say why")
    d2.click("Use your recovery key")
    t.eq("nothing is said about the recovery key, which is the same", d2.js("document.getElementById('gate-news').innerText"), "")
    d2.click("Use your passphrase instead")
    t.unlock(d2, NEW_PASS)
    t.lock(d2)
    # Changed a moment after it looked, which it won't do again for three seconds. Here those never pass.
    d2.js("{ const now = Date.now(); Date.now = () => now; } 0")
    d2.js(look)
    change(NEW_PASS, "a third set of made-up words")
    t.toast("changed again", d, "Your other devices switch to it")
    t.unlock(d2, "a third set of made-up words")
    # Changed while the other device is open.
    change("a third set of made-up words", NEW_PASS)
    t.toast("and again", d, "Your other devices switch to it")
    t.settle(d2)
    t.go(d2, "settings")
    t.says("Settings on the other device says so", d2, "Your passphrase was changed on another device")
    # Offline, neither device can know what the other did, and neither says it does.
    t.lock(d2)
    s.down = True
    change(NEW_PASS, PASS)
    t.toast("it doesn't say it's shared when it isn't", d, "Passphrase changed here. Your other devices get it once this one reaches the sync server.")
    d2.js(look)
    d2.type("#gate-pass", PASS)
    d2.click("Unlock")
    t.told("the new one on a device that can't have heard", d2, "If you changed it on another device, this one hasn't heard yet: use the old one here, and it catches up once it's online.")
    t.unlock(d2, NEW_PASS)
    t.lock(d2)
    s.down = False
    t.settle(d)
    d2.reload()
    d2.until("/^Your passphrase was changed on another device/.test(document.getElementById('gate-news')?.innerText)", "the lock screen to say it changed")
    t.refused("the old one on the other device", d2, NEW_PASS)
    t.unlock(d2, PASS)
    t.eq("the new one opens it", t.titles(d2), ["Water the plants"])

    # Changed on a device with a newer Bearings, in a way this one can't read.
    t.settle(d2)
    t.lock(d2)
    s.down = True
    d2.js("""{
      const { READS } = await import(new URL('js/keys.js', document.baseURI).href);
      const db = await new Promise((ok, no) => { const r = indexedDB.open('bearings'); r.onsuccess = () => ok(r.result); r.onerror = no; });
      await new Promise((ok, no) => {
        const tx = db.transaction('sync', 'readwrite');
        const s = tx.objectStore('sync');
        s.get('state').onsuccess = (e) => s.put({ ...e.target.result, keysNewer: `99 for ${READS}` });
        tx.oncomplete = ok;
        tx.onerror = no;
      });
      db.close();
    } 0""")
    d2.reload()
    d2.type("#gate-pass", "the one from the newer device")
    d2.click("Unlock")
    t.told("the lock screen says why it can't work here", d2, "If you changed it on another device, this one has to be updated first: reload this page while you're online.")
    t.unlock(d2, PASS)


@flow("erase a locked device, then link it again: everything that synced comes back")
def erase_and_link(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.fill(d)
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    s.down = True
    t.go(d2, "tasks")
    t.add_task(d2, "Never sent")
    t.lock(d2)
    s.down = False
    d2.click("Use your recovery key")
    d2.click("Other ways in")
    t.press(d2, "gate-erase-start")
    t.says("it says what will be lost", d2, "1 change here hasn't synced yet. It will be lost.")
    d2.type("#gate-sure", "yes")
    d2.click("Erase everything")
    t.told("it wants the word", d2, "Type the word erase to confirm.")
    t.eq("nothing is erased before that", len(t.disk(d2)["tasks"]), 2)
    d2.type("#gate-sure", "erase")
    d2.click("Erase everything")
    d2.until("document.querySelector('[data-form=\"gate-setup\"]')", "the set-up screen")
    t.eq("nothing is left on the disk", {k: v for k, v in t.disk(d2).items() if v}, {})
    t.link(d2, t.link_code(d))
    t.same("everything is back", t.records(d2), t.records(d))


@flow("turn off sync with and without erasing the server's copy, and take back a server that's in use")
def sync_off(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.turn_on_sync(d)
    had = sorted(s.sync.records)
    t.press(d, "set-sync-off")
    d.click('#dlg [type="submit"]')
    t.toast("off", d, "Sync is off on this device")
    t.eq("the server's copy stays unless you say so", sorted(s.sync.records), had)
    t.turn_on_sync(d)
    t.press(d, "set-sync-off")
    d.click("#dlg [name=erase]")
    d.click('#dlg [type="submit"]')
    t.toast("off and erased", d, "Sync is off and the server's copy is erased")
    t.eq("and it is", list(s.sync.records), [])

    d2 = t.device(s)
    t.set_up(d2)
    t.add_task(d2, "Buy stamps")
    t.turn_on_sync(d2)
    theirs = sorted(s.sync.records)
    t.go(d, "settings")
    t.press(d, "set-sync-on")
    d.click('#dlg [type="submit"]')
    d.until(ERROR, "it to say the server is in use")
    d.click("Cancel")
    t.says("Settings says why it's off", d, "Your sync server is in use by a different Bearings")
    t.press(d, "set-sync-free")
    code = "A-CODE-MADE-UP-FOR-THIS-CHECK"
    s.sync.reset_code = code
    d.click("Erase it and start over")
    d.until(ERROR, "a code that isn't in Cloudflare to be turned away")
    t.eq("the copy there is untouched", sorted(s.sync.records), theirs)
    d.type("#dlg [name=code]", code)  # one that was there already
    d.click("Erase it and start over")
    t.toast("taken back", d, "The server is yours again and sync is on.")
    t.settle(d)
    t.eq("it holds this device's copy and nothing else", sorted(i for k, i in s.sync.records if k == "tasks"), sorted(t.records(d)["tasks"]))


@flow("something damaged on the disk: Settings and Today say so, and it goes only when told to")
def damaged(t):
    d = t.device(t.server())
    t.set_up(d)
    t.add_task(d, "Water the plants")
    d.js("""{
      const db = await new Promise((ok, no) => { const r = indexedDB.open('bearings'); r.onsuccess = () => ok(r.result); r.onerror = no; });
      await new Promise((ok, no) => {
        const tx = db.transaction('tasks', 'readwrite');
        const s = tx.objectStore('tasks');
        s.getAll().onsuccess = (e) => { const r = e.target.result[0]; s.put({ ...r, ct: (r.ct[0] === 'A' ? 'B' : 'A') + r.ct.slice(1) }); };
        tx.oncomplete = ok;
        tx.onerror = no;
      });
      db.close();
      0;
    }""")
    d.reload()
    t.unlock(d)
    for name in ("today", "settings"):
        t.go(d, name)
        t.ok(f"{name} says so", d.js("!!document.querySelector('#view [data-action=\"damaged-drop\"]')"))
    t.says("in words", d, "1 task couldn't be opened on this device, so it isn't shown.")
    t.eq("it's still on the disk", len(t.disk(d)["tasks"]), 1)
    t.press(d, "damaged-drop")
    d.click("Delete the damaged copy")
    t.toast("it goes when told to", d, "Damaged copy deleted")
    t.eq("from the disk too", t.disk(d)["tasks"], [])
    d.errors = [e for e in d.errors if "OperationError" not in str(e)]


# ---------- Offline and updates ----------

@flow("offline: it opens, unlocks and saves, and the change goes out when the connection is back")
def offline(t):
    s = t.server()
    d = t.device(s, hurry=True)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.turn_on_sync(d)
    t.offline_ready(d, t.root)
    t.eq("the offline copy is this version, whole", t.offline_copy(d), whole_copy(t.root))
    s.down = True
    d.reload()
    d.until("document.getElementById('gate-pass')", "the lock screen, offline")
    t.unlock(d)
    t.go(d, "tasks")
    t.add_task(d, "Buy stamps")
    task = next(i for i, r in t.records(d)["tasks"].items() if r["title"] == "Buy stamps")
    t.go(d, "settings")
    d.until("/couldn.t be reached .*1 change is waiting to go out/.test(document.getElementById('sync-state').innerText)", "it to say the change is waiting")
    d.js("said.length = 0")
    t.press(d, "set-sync-now")
    t.toast("Sync now doesn't say it did", d, "the sync server couldn't be reached")
    t.ok("nor that it's synced", not d.js("said.includes('Synced')"))
    d.reload()
    d.until("document.getElementById('gate-pass')", "the lock screen, offline")
    t.unlock(d)
    t.eq("the change is on the device", t.titles(d), ["Buy stamps", "Water the plants"])
    t.ok("the server doesn't have it yet", ("tasks", task) not in s.sync.records)
    s.down = False
    d.until("/^On\\. Last synced [^.]*\\.$/.test(document.getElementById('sync-state').innerText)", "it to be sent")
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.eq("another device gets it", t.titles(d2), ["Buy stamps", "Water the plants"])


@flow("update: the version live now becomes this one, with everything kept")
def update(t):
    # Between two versions with the same number nothing would be updated, so then it goes to a copy
    # of this one with the next number.
    to = t.root if cache_name(t.root) != cache_name(t.was) else t.next_version()
    s = t.server(t.was)
    d = t.device(s, fingerprint=True)
    d.type("#gate-pass", PASS)
    d.type("#gate-pass2", PASS)
    d.click("Continue")
    key = t.shown_key(d)
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.press(d, "gate-device-on")
    d.until("document.title === 'Today, Bearings'", "Today")
    t.fill(d)
    t.turn_on_sync(d)
    had = t.records(d)
    t.offline_ready(d, t.was)

    s.root = to
    d.reload()
    t.offline_ready(d, to)
    d.reload()
    t.eq("only the new version is kept for offline, whole", t.offline_copy(d), whole_copy(to))
    runs = t.running(d)
    t.eq("the page runs the new version, whole", runs, {p: sha(to, p) for p in runs})
    t.unlock(d)
    t.same("the passphrase opens everything", t.records(d), had)
    t.lock(d)
    t.press(d, "gate-device")
    d.until("!document.body.classList.contains('gated')", "the fingerprint to open it")
    t.same("so does the fingerprint", t.records(d), had)
    t.lock(d)
    t.to_recovery(d, key)
    d.click("Keep my old passphrase")
    d.until("!document.body.classList.contains('gated')", "the recovery key to open it")
    s.down = True
    d.reload()
    t.unlock(d)
    t.go(d, "tasks")
    t.add_task(d, "Buy stamps")
    s.down = False
    t.go(d, "settings")
    t.press(d, "set-sync-now")
    t.toast("sync goes on", d, "Synced")
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.eq("and a new device gets both tasks", t.titles(d2), ["Buy stamps", "Water the plants"])


@flow("an update cut off partway leaves the offline copy all one version")
def cut_off(t):
    s = t.server()
    t.rig(s)
    d = t.device(s)
    d.until("document.getElementById('gate-pass')", "the set-up screen")
    t.offline_ready(d, t.root)
    to = t.next_version()
    s.root = to
    s.only = {"/", "/js/app.js", "/js/store.js"}  # then the connection drops
    d.reload()
    s.down = True
    d.reload()
    files = {p: h for c in t.offline_copy(d).values() for p, h in c.items() if p != "/sw.js"}
    new = [p for p, h in files.items() if h == sha(to, p) != sha(t.root, p)]
    old = [p for p, h in files.items() if h == sha(t.root, p) != sha(to, p)]
    t.ok("there is an offline copy", new or old)
    t.eq("files from the other version", (new if len(new) < len(old) else old), [])
    t.eq("it's still the version it was", t.offline_copy(d), whole_copy(t.root))
    # One old file among the new ones, as when part of the host is behind.
    s.down, s.only = False, None
    path = os.path.join(to, "js", "store.js")
    with open(path, "rb") as f:
        new_one = f.read()
    shutil.copy(os.path.join(t.root, "js", "store.js"), path)
    d.reload()
    d.js("""{
      const r = await navigator.serviceWorker.getRegistration();
      await r.update().catch(() => {});
      while (r.installing) await new Promise((ok) => setTimeout(ok, 20)); // until it's kept or given up on
    } 0""")
    t.eq("a mix isn't taken", t.offline_copy(d), whole_copy(t.root))
    with open(path, "wb") as f:
        f.write(new_one)
    d.reload()
    t.offline_ready(d, to)
    t.eq("once it's all there, it is", t.offline_copy(d), whole_copy(to))


@flow("a new version waits for what's being done, and starts by itself on the lock screen")
def new_version(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.offline_ready(d, t.root)
    t.go(d, "tasks")
    t.add_task(d, "Water the plants")
    d.click('[data-action="edit-task"]')
    d.type("#dlg .title-input", "Water the garden")
    to = t.next_version()
    s.root = to
    d.js("window.samePage = true")
    d.js("await (await navigator.serviceWorker.getRegistration()).update(); 0")
    t.offline_ready(d, to)
    runs = t.running(d)
    t.eq("the open page goes on with the version it began with", runs, {p: sha(t.root, p) for p in runs})
    t.eq("and what's half typed is still there", d.js("[window.samePage, document.querySelector('dialog[open] .title-input')?.value]"), [True, "Water the garden"])
    d.click('#dlg [type="submit"]')
    d.until("!document.querySelector('dialog[open]')", "it to be saved")
    t.go(d, "settings")
    d.click("Lock now")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the lock screen of the new version")
    runs = t.running(d)
    t.eq("the new one is whole", runs, {p: sha(to, p) for p in runs})
    t.unlock(d)
    t.eq("with everything", t.titles(d), ["Water the garden"])


@flow("the set-up screen with nothing typed takes a new version by itself, and lets a newer one change the storage")
def setup_updates(t):
    s = t.server()
    d = t.device(s)
    d.until("document.querySelector('[data-form=\"gate-setup\"]')", "the set-up screen")
    t.offline_ready(d, t.root)
    s.root = to = t.next_version()
    d.js("window.samePage = true")
    t.look_for_update(d)
    t.offline_ready(d, to)
    d.until("!window.samePage && document.querySelector('[data-form=\"gate-setup\"]')", "it to start again")
    t.eq("all of it is the new version", d.js("(await caches.keys()).join()"), cache_name(to))
    # A version after that one changes the storage itself, from another window.
    beside = t.window(d, s.url + "icon.svg")
    beside.js("""{
      window.upgraded = false;
      const had = (await indexedDB.databases()).find((x) => x.name === 'bearings').version;
      const r = indexedDB.open('bearings', had + 1);
      r.onupgradeneeded = () => { window.upgraded = true; r.transaction.abort(); };
      r.onerror = (e) => e.preventDefault();
    } 0""")
    beside.until("window.upgraded", "it to let go of the storage")
    t.ok("it let go by itself", beside.js("window.upgraded"))
    d.errors = [e for e in d.errors if "newer Bearings" not in str(e)]


@flow("locking while a lot is still being saved, with a new version ready, keeps all of it")
def lock_while_saving(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.offline_ready(d, t.root)
    s.root = to = t.next_version()
    d.js("window.samePage = true")
    t.look_for_update(d)
    t.offline_ready(d, to)
    d.js(f"""{{
      const s = {STORE};
      setTimeout(() => {{
        s.saveMany('tasks', Array.from({{ length: 1500 }}, (_, i) => ({{ id: `t${{i}}`, title: `Task ${{i}}` }}))).catch(() => {{}});
        s.lockEverywhere();
      }});
    }} 0""")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the lock screen of the new version", 60)
    t.unlock(d)
    t.eq("all of it was saved", len(t.titles(d)), 1500)


@flow("a new version doesn't start while the device is asking for a fingerprint")
def update_while_asking(t):
    s = t.server()
    d = t.device(s, fingerprint=True)
    d.type("#gate-pass", PASS)
    d.type("#gate-pass2", PASS)
    d.click("Continue")
    t.shown_key(d)
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.press(d, "gate-device-on")
    d.until("document.title === 'Today, Bearings'", "Today")
    t.offline_ready(d, t.root)
    t.lock(d)
    d.ask("WebAuthn.setAutomaticPresenceSimulation", {"authenticatorId": d.finger, "enabled": False})
    d.js("window.samePage = true")
    t.press(d, "gate-device")
    s.root = to = t.next_version()
    t.look_for_update(d)
    t.offline_ready(d, to)
    time.sleep(1)
    t.ok("the page is still the one that asked", d.js("window.samePage"))
    t.unlock(d)  # with the passphrase instead
    t.go(d, "settings")
    d.click("Lock now")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the new version, once it's locked again")


@flow("a new version isn't held up by another page at the same address, and says so when another window holds it up")
def other_windows(t):
    s = t.server()
    s.was = t.root  # Bearings in a folder, with something else beside it
    d = t.device()
    here = s.url + "was/"
    d.open(here)
    d.ask("Page.addScriptToEvaluateOnNewDocument", {"source": SAID})
    d.js(SAID)
    t.set_up(d)
    t.turn_on_sync(d)
    t.offline_ready(d, t.root)
    beside = t.window(d, s.url + "icon.svg")
    s.was = first = t.next_version()
    t.look_for_update(d)
    t.offline_ready(d, first)
    t.ok("the other page is still open", beside.js("location.pathname") == "/icon.svg")

    s.sync.meta["format"] = 2
    t.settle(d)
    d.until("document.getElementById('behind')", "the line")
    beside.open(here)
    beside.until("document.getElementById('gate-pass') && navigator.serviceWorker.controller", "the second window")
    d.ask("Page.bringToFront")
    time.sleep(1.5)  # a browser doesn't put one to sleep that's still busy with the storage
    beside.ask("Page.setWebLifecycleState", {"state": "frozen"})
    s.was = second = t.next_version(2)
    d.reload()
    t.unlock(d)
    t.go(d, "settings")
    d.until("document.getElementById('update-state')", "Settings to say it's waiting")
    t.says("what to do", d, "Close your other Bearings tabs and windows, then reload this page")
    d.until("document.getElementById('behind')?.innerText.includes('close your other Bearings tabs and windows')", "the line on every screen to say it too")
    beside.ask("Page.setWebLifecycleState", {"state": "active"})  # as when someone goes to it to close it
    beside.shut()
    d.reload()
    t.offline_ready(d, second, 60)  # the browser itself waits up to half a minute after a sleeping one closes
    d.reload()
    t.unlock(d)
    t.go(d, "settings")
    t.ok("then it doesn't say it any more", not d.js("!!document.getElementById('update-state')"))
    t.eq("and its files come from the new version", d.js("(await (await fetch('js/app.js')).text()).split('// next version').length - 1"), 2)
    d.errors = [e for e in d.errors if "newer Bearings" not in str(e)]


@flow("a device with hardly any room left still gets a new version, and says when it can't keep it for offline")
def no_room(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.offline_ready(d, t.root)

    def room(n):
        d.ask("Storage.overrideQuotaForOrigin", {"origin": s.url.rstrip("/"), **({} if n is None else {"quotaSize": n})})

    used = d.js("(await navigator.storage.estimate()).usage")
    room(used + 300000)  # not enough for two copies
    s.root = first = t.next_version()
    d.reload()
    t.kept_whole(d, first)
    t.eq("the new one took the place of the old one, whole", t.offline_copy(d), whole_copy(first))
    s.down = True
    d.reload()
    t.unlock(d)
    t.eq("and opens offline", t.titles(d), ["Water the plants"])
    s.down = False

    room(300000)  # not enough for one
    s.root = second = t.next_version(2)
    d.reload()
    d.until("!(await caches.keys()).length && navigator.serviceWorker.controller && !(await navigator.serviceWorker.getRegistration()).waiting", "the new version to take over without a copy")
    d.reload()
    d.until("document.getElementById('gate-pass')", "the lock screen")
    code = t.running(d)
    t.eq("it runs, whole", code, {p: sha(second, p) for p in code})
    t.unlock(d)
    t.eq("with everything", t.titles(d), ["Water the plants"])
    t.go(d, "settings")
    d.until("document.getElementById('update-state')", "Settings to say it")
    t.says("what's wrong and what to do", d, "There isn't enough space on this device")
    t.eq("no half copy is left", t.offline_copy(d), {})
    room(None)
    d.reload()
    t.kept_whole(d, second)
    t.eq("with room again, it's kept", t.offline_copy(d), whole_copy(second))


@flow("without room for an offline copy, locking while offline leaves the lock screen there")
def no_copy_offline(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.offline_ready(d, t.root)
    d.ask("Storage.overrideQuotaForOrigin", {"origin": s.url.rstrip("/"), "quotaSize": 300000})
    s.root = to = t.next_version()
    d.js("window.samePage = true; window.took = 0; navigator.serviceWorker.addEventListener('controllerchange', () => { window.took += 1; }); 0")
    t.look_for_update(d)
    d.until("window.took && !(await caches.keys()).length", "the new version to take over without a copy")
    s.down = True
    t.go(d, "settings")
    d.click("Lock now")
    d.until("document.getElementById('gate-pass')", "the lock screen")
    time.sleep(1)
    t.eq("the page is still there", d.js("[!!window.samePage, !!document.getElementById('gate-pass')]"), [True, True])
    t.unlock(d)
    t.eq("and opens, with everything", t.titles(d), ["Water the plants"])
    s.down = False
    t.go(d, "settings")
    d.click("Lock now")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the new version, once there's a connection")
    runs = t.running(d)
    t.eq("whole", runs, {p: sha(to, p) for p in runs})


# From the moment it's told, everything the worker asks of the browser's storage for the offline copy is an
# error, or only what it asks about one kind of file.
SICK = """let sick = null;
for (const m of ['keys', 'open', 'match', 'has', 'delete']) {
  const real = CacheStorage.prototype[m];
  CacheStorage.prototype[m] = function (...a) {
    return sick !== null && (!sick || (m === 'match' && String(a[0]).endsWith(sick))) ? Promise.reject(new DOMException('Unexpected internal error.', 'UnknownError')) : real.apply(this, a);
  };
}
self.addEventListener('message', (e) => { if (e.data?.sick !== undefined) { sick = e.data.sick; e.ports[0].postMessage(1); } });
"""


@flow("when the browser gives errors for the offline copy, Bearings still opens and still gets a new version")
def sick_storage(t):
    def with_sick(by, start="null"):
        root = t.next_version(by)
        path = os.path.join(root, "sw.js")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(SICK.replace("let sick = null", f"let sick = {start}") + text)
        return root

    s = t.server(with_sick(0))
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.offline_ready(d, s.root)

    def told(what):
        d.js("{ const c = new MessageChannel(); const p = new Promise((ok) => { c.port1.onmessage = ok; }); navigator.serviceWorker.controller.postMessage({ sick: %s }, [c.port2]); await p; } 0" % json.dumps(what))

    def opens(when, root):
        d.reload()
        d.until("document.getElementById('gate-pass')", f"{when}: the lock screen")
        runs = t.running(d)
        t.eq(f"{when}: all of it is one version", runs, {p: sha(root, p) for p in runs})
        t.unlock(d)
        t.eq(f"{when}: it opens with everything", t.titles(d), ["Water the plants"])

    told("store.js")
    opens("errors for one file", s.root)
    told("")
    opens("errors for everything", s.root)
    first, s.root = s.root, with_sick(1, "''")
    d.js("await (await navigator.serviceWorker.getRegistration()).update(); 0")
    d.until("!(await navigator.serviceWorker.getRegistration()).waiting && !(await navigator.serviceWorker.getRegistration()).installing", "the next version to take over")
    opens("with the next version", s.root)
    told(None)
    d.reload()
    t.kept_whole(d, s.root)
    s.down = True
    opens("once the errors are over, offline", s.root)
    d.errors = [e for e in d.errors if "store.js" not in str(e)]  # what it says as it starts again


@flow("a line half typed in the quick add box is still there after a lock with a new version ready")
def quick_line_kept(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.offline_ready(d, t.root)
    t.go(d, "tasks")
    d.type("#quick-input", "Water the plants friday")
    s.root = to = t.next_version()
    d.js("window.samePage = true")
    t.look_for_update(d)
    t.offline_ready(d, to)
    t.shift(d, 16)
    d.js("window.dispatchEvent(new Event('focus')); 0")
    d.until("document.getElementById('gate-pass')", "the lock screen")
    time.sleep(1)
    t.unlock(d)
    t.go(d, "tasks")
    t.eq("the line is still there", d.js("document.getElementById('quick-input').value"), "Water the plants friday")
    d.js("{ const el = document.getElementById('quick-input'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } 0")
    t.go(d, "settings")
    d.click("Lock now")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the new version, once nothing is half typed")


@flow("a page that's loading while its copy makes way for the next version stays all one version")
def makes_way(t):
    def held(by):
        """A copy of this version, or a later one, that waits to be told before it fetches most of its code."""
        root = t.next_version(by)
        app, rest = os.path.join(root, "js", "app.js"), os.path.join(root, "js", "held.js")
        os.replace(app, rest)
        with open(app, "w", encoding="utf-8") as f:
            f.write("while (sessionStorage.hold && !window.go) { window.held = true; await new Promise((ok) => setTimeout(ok, 20)); }\nawait import('./held.js');\n" + "// next version\n" * by)
        path = os.path.join(root, "sw.js")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace("'js/app.js',", "'js/app.js', 'js/held.js',", 1))
        files.stamp(root)
        return root

    s = t.server()
    s.was = first = held(0)  # in a folder, so a page beside it can reach the copies without being one of Bearings' own
    d = t.device()
    d.open(s.url + "was/")
    d.until("document.getElementById('gate-pass')", "the set-up screen")
    t.offline_ready(d, first)
    beside = t.window(d, s.url + "icon.svg")
    s.was = second = held(1)

    def while_loading(gone, what):
        d.js("sessionStorage.hold = 'yes'; window.__old = true")
        d.ask("Page.reload")
        d.until("!window.__old && window.held", "the page to begin")
        beside.js(f"for (const n of await caches.keys()) {{ const c = await caches.open(n); for (const r of await c.keys()) if ({what}) await c.delete(r); }} 0")
        t.eq(gone, beside.js(f"let left = 0; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if ({what}) left += 1; left"), 0)
        d.js("delete sessionStorage.hold; window.began = window.go = true")
        d.until("document.getElementById('gate-pass')", "the set-up screen")
        return t.running(d)

    runs = while_loading("the copy isn't whole any more", "r.url.endsWith('/was/')")
    t.eq("it gets the rest from the copy it began with", {p for p, h in runs.items() if h != sha(first, p)}, set())
    t.ok("without starting again", d.js("!!window.began"))
    t.offline_ready(d, second)
    d.reload()
    s.was = third = held(2)
    runs = while_loading("the copy is gone", "true")
    t.eq("with none of it left it starts again, as the next one", {p for p, h in runs.items() if h != sha(third, p)}, set())
    d.reload()
    t.kept_whole(d, third)
    d.errors = [e for e in d.errors if "held.js" not in str(e)]  # what it says as it starts again


@flow("the offline copy is made again if the browser cleared it")
def cleared_copy(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.offline_ready(d, t.root)
    d.js("for (const n of await caches.keys()) await caches.delete(n); 0")
    d.reload()
    t.kept_whole(d, t.root)
    t.eq("whole", t.offline_copy(d), whole_copy(t.root))
    s.down = True
    d.reload()
    d.until("document.getElementById('gate-pass')", "it to open offline")


@flow("when a newer version has to change the storage, what's half typed in another window can still be saved")
def storage_upgrade(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.go(d, "tasks")
    t.add_task(d, "Water the plants")
    d.click('[data-action="edit-task"]')
    d.type("#dlg .title-input", "Water the garden")
    d.js("window.samePage = true")
    beside = t.window(d, s.url + "icon.svg")
    # As a newer version opens it. It's let go of again, so that this one can open it afterwards.
    beside.js("""{
      window.upgraded = false;
      const had = (await indexedDB.databases()).find((x) => x.name === 'bearings').version;
      const r = indexedDB.open('bearings', had + 1);
      r.onupgradeneeded = () => { window.upgraded = true; r.transaction.abort(); };
      r.onerror = (e) => e.preventDefault();
    } 0""")
    time.sleep(1.5)
    t.eq("the page and what's typed are still there", d.js("[window.samePage, document.querySelector('dialog[open] .title-input')?.value]"), [True, "Water the garden"])
    t.ok("it says what to do", "Save or close what you have open here" in d.text() + d.js("said.join()"))
    t.eq("and the newer one waits", beside.js("window.upgraded"), False)
    d.click('#dlg [type="submit"]')
    beside.until("window.upgraded", "the newer one to go on")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the page to start again")
    t.unlock(d)
    t.eq("it was saved", t.titles(d), ["Water the garden"])
    d.errors = [e for e in d.errors if "newer Bearings" not in str(e)]


@flow("the offline copy never holds a sign-in answer, or any address that isn't Bearings' own file")
def nothing_kept(t):
    s = t.server()
    d = t.device(s)
    d.until("document.getElementById('gate-pass')", "the set-up screen")
    t.offline_ready(d, t.root)
    for path in ["oauth.html#access_token=made-up-answer&state=x", "oauth.html?code=made-up-answer", "no-such-page?note=made-up-answer", "?from=made-up-answer"]:
        d.open(s.url + path)
        d.js("1")
    kept = d.js("""{
      const out = [];
      for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(r.url);
      out;
    }""")
    t.eq("addresses with an answer in them", [u for u in kept if "made-up" in u], [])
    t.eq("only its own files", sorted(u.removeprefix(s.url) for u in kept), sorted(p.removeprefix("./") for p in shell(t.root)))
    s.down = True
    d.open(s.url + "no-such-page")
    d.until("document.getElementById('gate-pass')", "Bearings to open at an unknown address")


@flow("when the host answers with an error, the saved copy opens instead")
def host_trouble(t):
    s = t.server()
    t.rig(s)
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.offline_ready(d, t.root)
    s.sick = 503
    d.reload()
    try:
        d.until("document.getElementById('gate-pass')", "the lock screen", 4)
        opened = True
    except Exception:  # noqa: BLE001
        opened = False
    t.ok("the lock screen shows", opened)
    if opened:
        t.unlock(d)
        t.eq("and it opens what was there", t.titles(d), ["Water the plants"])


@flow("another device has a newer version: every screen says so, nothing is saved, and a backup still works")
def newer(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.fill(d)
    t.turn_on_sync(d)
    t.go(d, "tasks")
    s.sync.meta["format"] = 2
    t.settle(d)
    d.until("document.getElementById('behind')", "the line")
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 320, "height": 640, "deviceScaleFactor": 1, "mobile": False})
    for name in SCREENS:
        t.go(d, name)
        t.ok(f"the {name} screen says it", "reload this page while you're online" in d.js("document.getElementById('behind')?.innerText || ''"))
        t.eq(f"the {name} screen fits a narrow phone", d.js("document.documentElement.scrollWidth <= innerWidth"), True)
        t.eq(f"the button on the {name} screen is big enough to tap", d.js("document.querySelector('#behind .btn')?.offsetHeight >= 44"), True)
    d.ask("Emulation.clearDeviceMetricsOverride")
    t.go(d, "tasks")
    had = t.records(d)
    d.js("said.length = 0")
    d.type("#quick-input", "Buy stamps")
    t.enter(d)
    t.toast("a new task is turned away", d, "has a newer Bearings")
    t.same("nothing was saved", t.records(d), had)
    with open(t.backup(d), encoding="utf-8") as f:
        t.eq("a backup has it all", len(json.load(f)["data"]["tasks"]), len(had["tasks"]))
    d.errors = [e for e in d.errors if "newer Bearings" not in str(e)]


# ---------- Backups from other versions ----------

@flow("a backup made by the version live now opens in this one, on every screen")
def backup_from_live(t):
    d = t.device(t.server(t.was))
    t.set_up(d)
    t.fill(d)
    had = t.records(d)
    path = t.backup(d)
    d2 = t.device(t.server())
    t.restore_on_gate(d2, path)
    t.same("everything is there", t.records(d2), had)
    t.every_screen(d2, SHOWN)
    t.same("looking at it changed nothing", t.records(d2), had)


def names_in(holds):
    """Something each screen should show of an example's records, whatever day it is."""
    live = {s: [r for r in rows.values() if not r.get("deleted")] for s, rows in holds.items() if s != "settings"}
    task = next(r for r in live["tasks"] if not r.get("doneAt") and not r.get("scheduled") and not r.get("on") and r["title"].isascii())
    piece = next(r for r in live["life"] if r["kind"] == "framework" and r.get("status") == "adopted" and r["layer"] != "practices")
    practice = next(r for r in live["life"] if r["kind"] == "framework" and r.get("layer") == "practices" and r["status"] in ("adopted", "trying"))
    person = next(r for r in live["life"] if r["kind"] == "record" and r["group"] == "people")
    return {"tasks": task["title"], "plans": practice["name"], "money": live["accounts"][0]["name"], "magnetism": piece["name"], "records": person["fields"]["name"],
            "categories": live["categories"][0]["name"]}


def example(name):
    """The example of an older version (checks/examples) opens through the screens: a backup made
    early on, and one made after its passphrase and recovery key had changed."""
    def walk(t):
        with open(os.path.join(EXAMPLES, name), encoding="utf-8") as f:
            ex = json.load(f)
        early, later = ex["early"], ex["later"]
        # On the day it was made, or what the screens show would change from year to year.
        made = datetime.datetime.fromisoformat(later["backup"]["exportedAt"].replace("Z", "+00:00"))
        d = t.device(t.server(), at=int(made.timestamp() * 1000))
        t.restore_on_gate(d, t.file_of(early["backup"]), early["passphrase"])
        t.kept("the early backup", t.records(d), early["holds"])
        t.every_screen(d, names_in(early["holds"]))
        t.kept("the early backup, after every screen", t.records(d), early["holds"])
        t.go(d, "settings")
        d.file("#set-file", t.file_of(later["backup"]))
        d.type("#dlg [name=pass]", early["passphrase"])
        d.click("Replace with backup")
        t.told("the later backup has a passphrase of its own", d, "That passphrase doesn't open this backup.")
        d.click("Use the recovery key instead")
        d.type("#dlg [name=code]", later["recovery"])
        d.click("Replace with backup")
        d.until("!document.getElementById('dlg').open", "its recovery key to open it")
        t.kept("the later backup", t.records(d), later["holds"])
        t.lock(d)
        t.unlock(d, later["passphrase"])
        t.kept("the later backup, opened with its passphrase", t.records(d), later["holds"])
    return walk


# Every example there is, and these two whatever happens to the folder.
for version in sorted({"v37.json", "v38.json", *(n for n in os.listdir(EXAMPLES) if re.fullmatch(r"v\d+\.json", n))}):
    flow(f"the example backups of version {version[1:-5]} open in this one, on every screen")(example(version))


# ---------- Tasks & Planning, and the way to what things come from ----------

# Made-up beliefs with a plan, a practice and tasks that come from them, and enough else to scroll past.
PLANNED = """{
  const s = STORE;
  const DAY = 86400000, now = Date.now(), year = new Date().getFullYear();
  const key = (n) => { const d = new Date(now + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const piece = (id, layer, name, more) => ({ id, kind: 'framework', layer, status: 'adopted', name, meaning: 'Made up.', why: '', inLife: '', restsOn: [], conflictsWith: [], sourceIds: [], strainCats: [], createdAt: now - 90 * DAY, ...more });
  const task = (id, title, more) => ({ id, title, categoryId: null, minutes: 30, days: [], window: null, deadline: null, untilDone: false, timeSensitive: false, scheduled: null, doneAt: null, createdAt: now - 40 * DAY, ...more });
  await s.saveMany('life', [
    piece('bench', 'center', 'A tidy bench'), piece('lend', 'principles', 'Lend your tools', { conflictsWith: ['ready'] }), piece('ready', 'principles', 'Keep tools to hand'),
    piece('ladder', 'principles', 'Whose ladder is it?', { status: 'open' }), piece('loud', 'principles', 'Loud tools', { status: 'retired', retiredAt: now, retiredReason: 'Too loud' }),
    piece('sweep', 'practices', 'Ten minutes of sweeping', { restsOn: ['bench'] }),
    { id: 'chair', kind: 'plan', horizon: '1y', title: 'Learn to make a chair', period: String(year + 1), done: '', parentId: null, frameworkIds: ['bench', 'loud'], status: 'active', closedAt: null, createdAt: now - 60 * DAY, checkedAt: now - 40 * DAY },
  ]);
  await s.saveMany('tasks', [
    task('sand', 'Buy sandpaper', { planIds: ['chair'] }), ...Array.from({ length: 12 }, (_, i) => task(`d${i}`, `Sort drawer ${i + 1}`)),
    task('floor', 'Sweep the floor', { repeat: { unit: 'day', every: 1 }, on: key(0), repeatFrom: key(-40), pieceIds: ['sweep'] }),
  ]);
  await s.flushWrites();
}""".replace("STORE", STORE)
PLANNED_WORDS = ["bench", "Lend your", "to hand", "ladder", "sweep", "chair", "sandpaper"]
FOCUS = "(document.activeElement?.id || document.activeElement?.dataset?.id || document.activeElement?.tagName)"


def planned(t, server=None):
    d = t.device(server or t.server())
    t.set_up(d)
    d.js(PLANNED)
    return d


def screen(d, name):
    d.until(f"location.hash === '#{name}' && document.querySelector('.page-{'life' if name == 'magnetism' else name}')", f"the {name} screen")


def opened(d):
    d.until("document.getElementById('dlg').open", "the form")


def follow(d, what, to):
    """Presses a link to where something comes from, and waits until it's there."""
    d.click(what)
    screen(d, to)


@flow("Tasks & Planning: one place with two sides, and old addresses still land there")
def two_sides(t):
    d = planned(t)
    nav = "[...document.querySelectorAll('.nav[aria-current=page]')].map((a) => a.innerText.replace(/\\s+/g, ' ').trim())"
    for name, other in [("tasks", "Plans"), ("plans", "Tasks")]:
        t.go(d, name)
        t.eq(f"the menu shows where {name} is", d.js(nav), ["Tasks & Planning"])
        t.eq(f"its heading on {name}", d.js("document.querySelector('h1').innerText"), "Tasks & Planning")
        t.eq(f"the switch says which side {name} is", d.js("[...document.querySelectorAll('.plan-tabs a')].map((a) => [a.innerText, a.getAttribute('aria-current')])"),
             [["Tasks", "page" if name == "tasks" else None], ["Plans", "page" if name == "plans" else None]])
        d.click(other)
        screen(d, other.lower())
    d.click(".nav[data-nav=tasks]")
    screen(d, "tasks")
    t.go(d, "magnetism")
    text = d.js("document.getElementById('view').innerText")
    t.eq("Magnetism has the beliefs", [w for w in ("A tidy bench", "Lend your tools", "Whose ladder is it?") if w not in text], [])
    t.eq("and no plans, practices, weekly question or drift", readable(text, ["Learn to make", "plan uses", "used by", "week's question", "drifting", "Edit practice"]), [])
    t.eq("nor a way to switch to Plans", d.js("document.querySelectorAll('#view a[href=\"#plans\"], #view .seg').length"), 0)
    d.click("#e-bench")
    opened(d)
    t.eq("a belief's form doesn't list plans", readable(d.text(), ["Plans built", "Learn to make"]), [])
    d.click('[aria-label="Close"]')
    for name in ("plans", "tasks", "magnetism"):  # as from a home screen, or a saved address
        d.open(t.servers[0].url + "#" + name)
        d.until("document.getElementById('gate-pass')", "the lock screen")
        t.eq(f"locked at #{name}, nothing shows", readable(d.js("document.documentElement.outerHTML"), PLANNED_WORDS), [])
        t.unlock(d)
        screen(d, name)
        t.ok(f"#{name} opens where it says", True)


@flow("Tasks & Planning: every label in the menu shows whole on a phone, and nothing goes past the edge")
def on_a_phone(t):
    d = planned(t)
    for width in (320, 360, 375, 430):
        d.ask("Emulation.setDeviceMetricsOverride", {"width": width, "height": 700, "deviceScaleFactor": 1, "mobile": True})
        for name in ("tasks", "plans", "magnetism"):
            t.go(d, name)
            t.eq(f"{name} at {width} fits", d.js("[document.documentElement.scrollWidth, innerWidth]"), [width, width])
        t.eq(f"the menu's labels at {width} are whole", d.js("[...document.querySelectorAll('.nav span')].filter((s) => s.scrollWidth > s.clientWidth + 1 || s.scrollHeight > s.clientHeight + 1).map((s) => s.innerText)"), [])
        t.eq(f"and each item at {width} is tall enough to tap", d.js("[...document.querySelectorAll('.nav')].filter((a) => a.offsetHeight < 44).length"), 0)
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 320, "height": 700, "deviceScaleFactor": 1, "mobile": True})
    d.js("document.documentElement.style.fontSize = '200%'")
    for name in ("tasks", "plans", "magnetism"):
        t.go(d, name)
        d.js("document.querySelectorAll('#view details').forEach((x) => { x.open = true; })")
        t.eq(f"{name} fits with text twice as big", d.js("[document.documentElement.scrollWidth, innerWidth]"), [320, 320])


@flow("Tasks & Planning: from a task to its belief and back, with what was typed still there")
def to_a_belief(t):
    d = planned(t)
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 375, "height": 600, "deviceScaleFactor": 1, "mobile": True})
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("a task shows its plan and its beliefs", d.js("[...document.querySelectorAll('#dlg .origins .jump')].map((a) => a.innerText.trim())"),
         ["Learn to make a chair", "A tidy bench", "Loud tools (taken out)"])
    d.type("#dlg [name=title]", "Buy finer sandpaper")
    place = d.js("Math.round(scrollY)")
    t.ok("the list was scrolled", place > 50)
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    t.eq("the belief has the keyboard", d.js(FOCUS), "p-bench")
    t.eq("it's in view and marked", d.js("(() => { const b = document.getElementById('p-bench').closest('li'); const r = b.getBoundingClientRect(); return [r.top >= 0 && r.top < innerHeight / 2, b.matches('.is-here')]; })()"), [True, True])
    t.eq("no form is open there", d.js("document.getElementById('dlg').open"), False)
    t.eq("the browser's history holds no words of yours", readable(d.js("JSON.stringify(history.state) + location.href + document.title"), PLANNED_WORDS), [])
    d.until("!document.querySelector('.is-here')", "the mark to go")
    d.click("Back to Buy sandpaper")
    screen(d, "tasks")
    opened(d)
    t.eq("Back has the same form open, as it was", d.js("document.querySelector('#dlg [name=title]').value"), "Buy finer sandpaper")
    t.eq("at the same place, with the keyboard on the link", [d.js("Math.round(scrollY)"), d.js(FOCUS)], [place, "bench"])
    follow(d, '#dlg .jump[data-id="chair"]', "plans")
    t.eq("its plan is open on Plans, with the keyboard", d.js(FOCUS), "c-chair")
    d.js("history.back()")
    screen(d, "tasks")
    opened(d)
    t.eq("the browser's own Back does the same", d.js("document.querySelector('#dlg [name=title]').value"), "Buy finer sandpaper")
    follow(d, '#dlg .jump[data-id="loud"]', "magnetism")
    t.ok("a belief taken out shows too, unfolded", d.js("document.getElementById('p-loud').checkVisibility()"))
    d.click('.nav[data-nav="tasks"]')
    screen(d, "tasks")
    t.eq("reached by the menu instead, nothing opens by itself", d.js("document.getElementById('dlg').open"), False)
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("opened again, what was typed is there, and it says so", [title(d), back_line(d)], ["Buy finer sandpaper", "Your unsaved changes are back."])
    d.click("Save")
    t.toast("it saves", d, "Task saved")
    t.ok("under its new name", "Buy finer sandpaper" in t.titles(d))
    d.click("Undo")
    d.until(f"{STORE}.state.tasks.some((x) => x.title === 'Buy sandpaper')", "it to be undone")
    t.go(d, "tasks")
    t.eq("and nothing opens again later", d.js("document.getElementById('dlg').open"), False)


def title(d):
    return d.js("document.querySelector('#dlg [name=title]')?.value ?? null")


def back_line(d):
    return d.js("document.querySelector('#dlg .back-line')?.innerText || ''")


def one(d, store, id):
    return d.js(f"JSON.parse(JSON.stringify({STORE}.state.{store}.find((r) => r.id === '{id}') || null))")


def change(d, store, id, more):
    """The record saved from somewhere else, as sync or another screen would."""
    d.js(f"{{ const s = {STORE}; await s.save('{store}', {{ ...s.state.{store}.find((r) => r.id === '{id}'), ...{json.dumps(more)} }}); }}")


def is_open(d):
    return d.js("document.getElementById('dlg').open")


def pick(d, field, value):
    """Sets a list, a day or a time in the open form, as choosing it does."""
    d.js(f"{{ const b = document.querySelector('#dlg [name={field}]'); b.value = '{value}'; for (const e of ['input', 'change']) b.dispatchEvent(new Event(e, {{ bubbles: true }})); }}")


def idle(d):
    """Nobody touches it for 16 minutes, and then somebody does."""
    d.js("{ const real = Date.now.bind(Date); Date.now = () => real() + 16 * 60000; }")
    d.ask("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16})
    d.until("document.getElementById('gate-pass')", "it to lock")
    d.js("await new Promise((ok) => setTimeout(ok, 100))")  # a form that closes says so a moment later


@flow("Tasks & Planning: a half-typed form left through a link never wipes what was saved since")
def half_typed(t):
    d = planned(t)

    def leave(text):
        t.go(d, "tasks")
        d.click('[data-action="edit-task"][data-id="sand"]')
        opened(d)
        d.type("#dlg [name=title]", text)
        follow(d, '#dlg .jump[data-id="bench"]', "magnetism")

    leave("Buy finer sandpaper")
    change(d, "tasks", "sand", {"minutes": 120, "deadline": {"date": "2027-02-03", "min": None}})
    t.go(d, "week")
    t.eq("nothing opens by itself on another screen", is_open(d), False)
    t.go(d, "tasks")
    t.eq("nor on the one it was left from", is_open(d), False)
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("opened, it has what was typed and what was saved since",
         [title(d), d.js("[...document.querySelectorAll('#dlg [name=minutes], #dlg [name=dDate]')].map((e) => e.value)"), d.js("document.querySelector('#dlg [name=hasDeadline]').checked")],
         ["Buy finer sandpaper", ["120", "2027-02-03"], True])
    t.eq("and says so", back_line(d), "Your unsaved changes are back.")
    d.click("Save")
    t.toast("it saves", d, "Task saved")
    r = one(d, "tasks", "sand")
    t.eq("both are kept", [r["title"], r["minutes"], r["deadline"]], ["Buy finer sandpaper", 120, {"date": "2027-02-03", "min": None}])
    d.click("Undo")
    d.until(f"{STORE}.state.tasks.some((x) => x.title === 'Buy sandpaper')", "it to be undone")
    t.eq("undone, only what was typed goes", one(d, "tasks", "sand")["minutes"], 120)

    leave("Buy new sandpaper")
    change(d, "life", "bench", {"name": "A clean bench"})
    change(d, "life", "chair", {"frameworkIds": ["bench", "loud", "lend"]})
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("opened from the list, its links are as they are now", [title(d), d.js("[...document.querySelectorAll('#dlg .origins .jump')].map((a) => a.innerText.trim()).sort()")],
         ["Buy new sandpaper", ["A clean bench", "Learn to make a chair", "Lend your tools", "Loud tools (taken out)"]])
    d.click("Cancel")
    change(d, "life", "bench", {"name": "A tidy bench"})

    leave("Buy coarse sandpaper")
    change(d, "tasks", "sand", {"title": "Buy sandpaper and glue", "categoryId": None, "minutes": 45})
    d.click("Back to Buy sandpaper and glue")
    screen(d, "tasks")
    opened(d)
    t.eq("changed in both places, yours stays and a line says so", [title(d), back_line(d), d.js("document.querySelector('#dlg [name=minutes]').value")],
         ["Buy coarse sandpaper", "Your unsaved changes are back. The name was also changed since: yours is kept here.", "45"])
    d.click('[aria-label="Close"]')
    d.click("Discard")
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("discarded, it doesn't come back", [title(d), back_line(d)], ["Buy sandpaper and glue", ""])
    d.click('[aria-label="Close"]')

    leave("Buy no sandpaper")
    d.click('[data-nav="tasks"]')
    screen(d, "tasks")
    t.lock(d)
    t.eq("locked, none of it shows", readable(d.js("document.documentElement.outerHTML"), [*PLANNED_WORDS, "no sandpaper"]), [])
    t.unlock(d)
    t.go(d, "tasks")
    t.eq("unlocked, nothing opens by itself", is_open(d), False)
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    t.eq("but what was typed is still there", [title(d), back_line(d)], ["Buy no sandpaper", "Your unsaved changes are back."])
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    change(d, "tasks", "sand", {"deleted": True})
    d.click(".trip-back a")
    screen(d, "tasks")
    t.toast("deleted meanwhile, Back says so", d, "What you had open was deleted.")
    t.eq("and opens nothing", is_open(d), False)


@flow("Tasks & Planning: a task's form that stays open never wipes what another device saves")
def open_meanwhile(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    d.js(PLANNED)
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.go(d, "tasks")
    due = {"date": "2027-02-03", "min": None}

    def start(id, text=None):
        d.click(f'[data-action="edit-task"][data-id="{id}"]')
        opened(d)
        if text:
            d.type("#dlg [name=title]", text)

    def elsewhere(store, id, more):
        t.settle(d)
        t.settle(d2)
        change(d2, store, id, more)
        t.settle(d2)
        t.settle(d)
        t.eq("it has come in from the other device", {k: one(d, store, id)[k] for k in more}, more)

    def has(id, *fields):
        r = one(d, "tasks", id)
        return [r.get(k) for k in fields]

    start("sand", "Buy finer sandpaper")
    idle(d)
    change(d2, "tasks", "sand", {"minutes": 120, "deadline": due})
    t.settle(d2)
    t.unlock(d)
    opened(d)
    t.settle(d)
    t.eq("unlocked, the form is back, and what the other device saved has come in", [title(d), *has("sand", "minutes", "deadline")], ["Buy finer sandpaper", 120, due])
    d.click("Save")
    t.toast("it says something else is kept too", d, "Task saved. What was changed somewhere else since is kept too.")
    t.eq("both are kept", has("sand", "title", "minutes", "deadline"), ["Buy finer sandpaper", 120, due])
    t.eq("and the form is closed", is_open(d), False)
    d.click("Undo")
    t.toast("undone", d, "Undone")
    t.eq("Undo takes back only what was typed here", has("sand", "title", "minutes", "deadline"), ["Buy sandpaper", 120, due])
    t.settle(d)
    t.settle(d2)
    t.eq("on the other device too", [one(d2, "tasks", "sand")[k] for k in ("title", "minutes", "deadline")], ["Buy sandpaper", 120, due])

    start("sand")
    elsewhere("tasks", "sand", {"minutes": 60})
    d.click("Save")
    t.toast("it saves", d, "Task saved.")
    t.eq("with nothing changed here, Save changes nothing", has("sand", "title", "minutes"), ["Buy sandpaper", 60])

    start("sand", "Buy coarse sandpaper")
    pick(d, "minutes", 45)
    elsewhere("tasks", "sand", {"minutes": 90, "timeSensitive": True})
    d.click("Save")
    t.toast("changed in both places, it says which is kept", d, "Task saved. The length was also changed since: yours is kept.")
    t.eq("yours is, and the rest is theirs", has("sand", "title", "minutes", "timeSensitive"), ["Buy coarse sandpaper", 45, True])

    # What was saved there and what's typed here don't go together: the form shows both, to sort out.
    start("sand", "Buy sandpaper")
    pick(d, "minutes", 120)
    elsewhere("tasks", "sand", {"window": {"start": 540, "end": 600}})
    d.click("Save")
    t.told("it says what doesn't fit", d, "The time window is shorter than the task.")
    t.eq("with everything in the form, and why", [title(d), d.js("[...document.querySelectorAll('#dlg [name=minutes], #dlg [name=wStart], #dlg [name=wEnd]')].map((e) => e.value)"), back_line(d)],
         ["Buy sandpaper", ["120", "09:00", "10:00"], "This was changed somewhere else since you opened it. What you changed is on top of that."])
    t.eq("the keyboard stays on Save", d.js("document.activeElement.innerText"), "Save")
    t.eq("nothing is saved yet", has("sand", "title", "minutes"), ["Buy coarse sandpaper", 45])
    pick(d, "minutes", 60)
    d.click("Save")
    t.toast("put right, it saves", d, "Task saved")
    t.eq("with both", has("sand", "title", "minutes", "window"), ["Buy sandpaper", 60, {"start": 540, "end": 600}])

    # Something picked here that's gone since.
    cat = d.js(f"{STORE}.state.categories.find((c) => !c.deleted).id")
    start("sand", "Buy some sandpaper")
    d.js(f"document.querySelector('#dlg [name=categoryId][value=\"{cat}\"]').click()")
    change(d2, "categories", cat, {"deleted": True})
    elsewhere("tasks", "sand", {"minutes": 30})
    d.click("Save")
    t.told("it stops to say so", d, "Check it, then save again.")
    t.ok("and what is left out", "This no longer fits, so it's left out: category." in back_line(d))
    d.click("Save")
    t.toast("then it saves", d, "Task saved")
    t.eq("without it", has("sand", "title", "minutes", "categoryId"), ["Buy some sandpaper", 30, None])

    # Mark done and Skip this one save what was typed too.
    start("floor", "Sweep the whole floor")
    elsewhere("tasks", "floor", {"minutes": 60})
    d.click("Mark done")
    t.toast("it's checked off", d, "Checked off.")
    nxt = has("floor", "nextId")[0]
    t.eq("marked done, it has both", [*has("floor", "title", "minutes"), bool(has("floor", "doneAt")[0])], ["Sweep the whole floor", 60, True])
    t.eq("and so does the next one", has(nxt, "title", "minutes"), ["Sweep the whole floor", 60])
    d.click("Undo")
    t.toast("undone", d, "Undone")
    t.eq("Undo takes back all that was done here", [*has("floor", "title", "minutes", "doneAt"), has(nxt, "deleted")[0]], ["Sweep the floor", 60, None, True])
    start("floor", "Sweep under the bench")
    elsewhere("tasks", "floor", {"minutes": 90})
    d.click("Skip this one")
    t.toast("it's skipped", d, "Skipped.")
    t.eq("skipped, the next one has both", has(nxt, "title", "minutes", "doneAt"), ["Sweep under the bench", 90, None])


RUN = "(await import(new URL('js/ui.js', location.origin).href)).runAction"


@flow("an event's form that stays open never wipes what another device saves")
def event_meanwhile(t):
    d = t.device(t.server())
    t.set_up(d)
    # Mondays in January 2027: the 4th, the 11th, the 18th and the 25th.
    weekly = {"title": "Kite club", "categoryId": None, "repeat": {"unit": "week", "every": 1, "days": [1], "until": None}, "startDate": "2027-01-04", "start": 600, "end": 660}
    for id, ev in {
        "once": {"title": "Kite repair", "categoryId": None, "repeat": "once", "date": "2027-01-05", "start": 600, "end": 660, "exceptions": {}},
        "club": {**weekly, "exceptions": {"2027-01-11": {"title": "Kite club, indoors"}}},
        "team": {**weekly, "title": "Kite team", "exceptions": {}},
    }.items():
        d.js(f"await {STORE}.save('events', {json.dumps({'id': id, **ev})}); 0")

    def start(id, date=None, name=None):
        d.js(f"{RUN}('edit-event', {{ dataset: {{ id: '{id}', date: '{date or ''}' }} }}); 0")
        opened(d)
        if name:
            d.type("#dlg [name=title]", name)

    def has(id, *fields):
        r = one(d, "events", id)
        return [r.get(k) for k in fields]

    start("once", name="Mend the kite")
    change(d, "events", "once", {"date": "2027-01-07", "start": 780, "end": 840, "overlapOk": True})
    d.click("Save")
    t.toast("it says something else is kept too", d, "Event saved. What was changed somewhere else since is kept too.")
    t.eq("a name typed here, a day and time saved there: both stay", has("once", "title", "date", "start", "end", "overlapOk"), ["Mend the kite", "2027-01-07", 780, 840, True])
    d.click("Undo")
    t.toast("undone", d, "Undone")
    t.eq("Undo takes back only what was typed here", has("once", "title", "date", "start"), ["Kite repair", "2027-01-07", 780])

    start("once")
    pick(d, "start", "09:00")
    change(d, "events", "once", {"title": "Kite repairs", "start": 900, "end": 960})
    d.click("Save")
    t.toast("changed in both places, it says which is kept", d, "Event saved. The time was also changed since: yours is kept.")
    t.eq("yours is, and the rest is theirs", has("once", "title", "start", "end"), ["Kite repairs", 540, 600])

    start("club", "2027-01-18")
    pick(d, "end", "12:00")
    change(d, "events", "club", {"title": "Kite society", "exceptions": {"2027-01-11": {"title": "Kite club, indoors"}, "2027-01-25": {"cancelled": True}}})
    d.click("Save")
    t.toast("it saves", d, "Event saved")
    t.eq("one day changed here: the new name and the day taken out there both stay", has("club", "title", "start", "end", "exceptions"),
         ["Kite society", 600, 660, {"2027-01-11": {"title": "Kite club, indoors"}, "2027-01-25": {"cancelled": True}, "2027-01-18": {"end": 720}}])

    # Choosing all of them swaps what the form shows. That isn't something typed.
    start("club", "2027-01-11")
    d.click('#dlg [name=scope][value="all"]')
    pick(d, "end", "11:30")
    change(d, "events", "club", {"title": "The kite society"})
    d.click("Save")
    t.toast("it saves", d, "Event saved")
    t.eq("all of them changed here: the new name there stays, and so does the day's own", [*has("club", "title", "end"), has("club", "exceptions")[0]["2027-01-11"]],
         ["The kite society", 690, {"title": "Kite club, indoors"}])

    start("club", "2027-01-18", "Kite society, long")
    change(d, "events", "club", {"exceptions": {"2027-01-18": {"cancelled": True}}})
    d.click("Save")
    t.told("a day that was taken out meanwhile: it stops to say so", d, "This day was taken out or moved somewhere else since. Save again to put it back.")
    t.eq("nothing is saved yet", has("club", "exceptions"), [{"2027-01-18": {"cancelled": True}}])
    d.click("Save")
    t.toast("then it saves", d, "Event saved")
    t.eq("with the day back", has("club", "exceptions"), [{"2027-01-18": {"title": "Kite society, long"}}])

    start("team", "2027-01-18", "Kite team, away")
    change(d, "events", "team", {"repeat": {"unit": "week", "every": 1, "days": [2], "until": None}, "startDate": "2027-01-05"})
    d.click("Save")
    t.told("a day it no longer comes up on: it stops to say so, and what Save does now", d, "This no longer comes up on Monday, January 18: its days were changed somewhere else since. Saving now changes all of them.")
    t.eq("nothing is saved yet", has("team", "title", "exceptions"), ["Kite team", {}])
    t.eq("the form is about all of them now, with what was typed", [title(d), d.js("!!document.querySelector('#dlg [name=scope]')")], ["Kite team, away", False])
    d.click("Save")
    t.toast("then it saves", d, "Event saved")
    t.eq("all of them, on their new days", [has("team", "title", "exceptions"), has("team", "repeat")[0]["days"]], [["Kite team, away", {}], [2]])

    # One day moved here keeps its new day, whatever became of the others.
    tuesdays = {"repeat": {"unit": "week", "every": 1, "days": [2], "until": None}, "startDate": "2027-01-05"}
    d.js(f"await {STORE}.save('events', {json.dumps({'id': 'class', **weekly, 'title': 'Kite class', 'exceptions': {}})}); 0")
    start("class", "2027-01-18")
    pick(d, "date", "2027-01-20")
    change(d, "events", "class", {**tuesdays, "overlapOk": True})
    d.click("Save")
    t.toast("a day that was moved here is saved, though the others changed", d, "Event saved. What was changed somewhere else since is kept too.")
    moved = d.js(f"{STORE}.state.events.filter((e) => e.from === 'class').map((e) => [e.title, e.date, e.repeat])")
    t.eq("it's on its new day, and the others are as they were changed", [moved, has("class", "title", "overlapOk"), has("class", "repeat")[0]["days"]], [[["Kite class", "2027-01-20", "once"]], ["Kite class", True], [2]])

    # A one-time event that repeats by now, on days other than its own: there's no day to choose.
    d.js(f"await {STORE}.save('events', {json.dumps({'id': 'fair', 'title': 'Kite fair', 'categoryId': None, 'repeat': 'once', 'date': '2027-01-07', 'start': 600, 'end': 660, 'exceptions': {}})}); 0")
    start("fair", "2027-01-07", "Kite market")
    change(d, "events", "fair", {**tuesdays, "date": None})
    d.click("Save")
    t.toast("one that repeats on other days now is saved", d, "Event saved. What was changed somewhere else since is kept too.")
    t.eq("the name is on all of them, where it shows", has("fair", "title", "exceptions"), ["Kite market", {}])

    # Deleting one day of an event that's gone by then.
    d.js(f"await {STORE}.save('events', {json.dumps({'id': 'gone', **weekly, 'title': 'Kite choir', 'exceptions': {}})}); 0")
    start("gone", "2027-01-18")
    change(d, "events", "gone", {"deleted": True})
    d.click('#dlg [data-role="delete"]')
    d.click('#dlg [data-role="delete"]')
    t.toast("deleting a day of an event that was deleted since says so", d, "This event was already deleted somewhere else")
    t.eq("and doesn't bring the others back", has("gone", "deleted", "exceptions"), [True, {}])

    start("once", name="Mend kites")
    change(d, "events", "once", {"repeat": weekly["repeat"], "startDate": "2027-01-04", "date": None})
    d.click("Save")
    t.toast("one that repeats now is saved, still repeating", d, "Event saved. What was changed somewhere else since is kept too.")
    t.eq("with the name", [has("once", "title")[0], has("once", "repeat")[0]["days"]], ["Mend kites", [1]])


@flow("no other form that stays open wipes what another device saves, nor does deleting from it")
def forms_meanwhile(t):
    d = planned(t)
    account = {"name": "Kite money", "kind": "checking", "balance": {"amount": 5000, "asOf": "2026-12-01", "by": "hand", "setAt": 1}, "lastImportAt": None, "fileKeys": [], "csv": None}
    bank = {"amount": 7000, "asOf": "2026-12-20", "by": "file", "setAt": 2}
    forms = [  # what it is, where it's kept, the record, how it's opened, the box typed in, its field, what another device saves meanwhile
        ("an account", "accounts", account, "money-edit-account", "name", "name", {"balance": bank, "lastImportAt": 5, "fileKeys": ["a", "b"]}),
        ("a transaction", "transactions", {"accountId": "accounts1", "date": "2026-12-02", "description": "Kite string", "amount": -900, "source": "hand", "categoryId": None, "sortedBy": None, "note": ""},
         "money-edit-txn", "description", "description", {"amount": -950, "note": "Two spools"}),
        ("a bill", "moneyPlans", {"kind": "bill", "name": "Kite field", "amount": 2000, "varies": False, "repeat": {"unit": "month", "every": 1, "until": None}, "from": "2026-12-15", "key": "field"},
         "bill-edit", "name", "name", {"amount": 2500, "key": "kite field"}),
        ("a planned cost", "moneyPlans", {"kind": "planned", "name": "New kite", "amount": 9000, "date": "2027-03-01", "from": "2026-12", "doneAt": None}, "plan-edit", "name", "name", {"amount": 9900, "date": "2027-04-01"}),
        ("a goal", "moneyPlans", {"kind": "goal", "name": "Kite trip", "target": 50000, "accountId": "accounts1", "share": None, "by": None}, "goal-edit", "name", "name", {"target": 60000, "by": "2027-08-01"}),
        ("a test case", "life", {"kind": "test", "situation": "Lend the kite", "decision": "", "marks": {"bench": "fits"}}, "fw-test-edit", "situation", "situation", {"decision": "Lent it", "marks": {"bench": "strains"}}),
        ("something from your past", "life", {"kind": "mark", "title": "The kite shop", "on": "2014", "end": None, "going": False, "about": False, "note": ""}, "mark-edit", "title", "title", {"note": "By the pier.", "on": "2014-06"}),
        ("something that changed", "life", {"kind": "change", "title": "The kite shop closed", "on": "2020", "end": None, "going": False, "about": False, "note": ""}, "change-edit", "title", "title", {"note": "For good.", "on": "2020-03"}),
    ]
    for i, (name, store, rec, action, box, field, more) in enumerate(forms, 1):
        id = f"{store}{i}"

        def start():
            d.js(f"{RUN}('{action}', {{ dataset: {{ id: '{id}' }} }}); 0")
            opened(d)

        d.js(f"await {STORE}.save('{store}', {json.dumps({'id': id, **rec})}); 0")
        start()
        d.type(f"#dlg [name={box}]", "Typed here")
        change(d, store, id, more)
        d.click("Save")
        d.until("!document.getElementById('dlg').open", f"{name} to be saved")
        now = one(d, store, id)
        t.eq(f"{name}: what was typed is saved, and what another device saved stays", {k: now[k] for k in [field, *more]}, {field: "Typed here", **more})
        start()
        change(d, store, id, {field: "Named there"})
        d.click('#dlg [data-role="delete"]')
        d.click('#dlg [data-role="delete"]')
        d.until("!document.getElementById('dlg').open", f"{name} to be deleted")
        now = one(d, store, id)
        t.eq(f"{name}: deleted, it's still what another device made of it", [now["deleted"], now[field]], [True, "Named there"])
        d.js("said.length = 0")
        d.click("Undo")
        t.toast(f"{name}: undone", d, "Undone")
        now = one(d, store, id)
        t.eq(f"{name}: and Undo brings that back", [bool(now.get("deleted")), now[field]], [False, "Named there"])

    # Boxes of one record, marks of one test case and months of one budget each count on their own.
    d.js(f"await {STORE}.save('life', {json.dumps({'id': 'rec1', 'kind': 'record', 'group': 'education', 'fields': {'school': 'Kite school'}, 'notes': '', 'from': '2026-01', 'to': None})}); 0")
    keys = d.js("(await import(new URL('js/records.js', location.origin).href)).GROUPS.find((g) => g.key === 'education').fields.map((f) => f.key)")
    d.js(f"{RUN}('rec-edit', {{ dataset: {{ id: 'rec1' }} }}); 0")
    opened(d)
    d.type(f"#dlg [name=f_{keys[0]}]", "Typed here")
    change(d, "life", "rec1", {"fields": {"school": "Kite school", keys[1]: "Written there"}, "to": "2026-11"})
    d.click("Save")
    d.until("!document.getElementById('dlg').open", "the record to be saved")
    now = one(d, "life", "rec1")
    t.eq("a record: a box typed in here and another filled in there both stay", [now["fields"].get(keys[0]), now["fields"].get(keys[1]), now["to"]], ["Typed here", "Written there", "2026-11"])
    d.js(f"await {STORE}.save('moneyCats', {json.dumps({'id': 'kites', 'name': 'Kites', 'kind': 'spend', 'order': 1, 'budgets': {'2026-01': 1000}})}); 0")
    made = one(d, "moneyCats", "kites")["createdAt"]
    t.go(d, "money")
    d.js(f"{RUN}('budget-edit', {{ dataset: {{}} }}); 0")
    opened(d)
    d.type('#dlg .bud-row[data-id="kites"] input[name="name"]', "Typed here")
    change(d, "moneyCats", "kites", {"budgets": {"2026-01": 1000, "2026-02": 2000}})
    d.click('#dlg [type="submit"]')
    d.until("!document.getElementById('dlg').open", "the budgets to be saved")
    now = one(d, "moneyCats", "kites")
    t.eq("a budget: a new name here and an amount set there both stay", [now["name"], now["budgets"], now["createdAt"]], ["Typed here", {"2026-01": 1000, "2026-02": 2000}, made])

    # A category that came with Bearings, and one of your own. "No budget from this month on" is an amount too.
    month, later = d.js("[0, 1].map((n) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + n, 15).toISOString().slice(0, 7); })")
    for id, name, budgets in (("mc-4", "Groceries", {"2026-01": 40000}), ("mc-5", "Eating out", {month: 2000, later: None}), ("kites", "Kites", {"2026-01": 1000})):
        d.js(f"await {STORE}.save('moneyCats', {json.dumps({'id': id, 'name': name, 'kind': 'spend', 'order': 1, 'budgets': budgets})}); 0")
    d.js(f"{RUN}('budget-edit', {{ dataset: {{}} }}); 0")
    opened(d)
    amount = '#dlg .bud-row[data-id="%s"] input[name="amount"]'
    for id, typed in (("mc-4", ""), ("mc-5", "60"), ("kites", "")):
        d.js(f"{{ const el = document.querySelector({json.dumps(amount % id)}); el.value = '{typed}'; el.dispatchEvent(new Event('input', {{ bubbles: true }})); }} 0")
    change(d, "moneyCats", "kites", {"order": 3})
    d.js("said.length = 0")
    d.click('#dlg [type="submit"]')
    t.toast("budgets emptied or set in the form are saved", d, "Budgets saved")
    t.eq("emptied, there's none from this month on", [one(d, "moneyCats", id)["budgets"] for id in ("mc-4", "kites")], [{"2026-01": 40000, month: None}, {"2026-01": 1000, month: None}])
    t.eq("set, it goes on past a month that had none", one(d, "moneyCats", "mc-5")["budgets"], {month: 6000})

    breaks = lambda: d.js(f"{STORE}.state.settings.schoolDays.map((x) => x[2])")
    d.js(f"await {STORE}.saveSettings({{ schoolDays: [['2027-03-01', '2027-03-01', 'Kite day'], ['2027-03-02', '2027-03-02', 'Wind day']] }}); 0")
    d.js(f"{RUN}('set-breaks'); 0")
    opened(d)
    d.js("{ const el = document.querySelector('#dlg [name=days]'); el.value = '2027-03-01 Kite day\\n2027-03-04 Typed here'; el.dispatchEvent(new Event('input', { bubbles: true })); } 0")
    d.js(f"await {STORE}.saveSettings({{ schoolDays: [['2027-03-01', '2027-03-01', 'Kite day'], ['2027-03-02', '2027-03-02', 'Wind day'], ['2027-03-03', '2027-03-03', 'Written there']] }}); 0")
    d.click("Save")
    d.until("!document.getElementById('dlg').open", "the breaks to be saved")
    t.eq("school breaks: one added and one taken out here, and one added there", breaks(), ["Kite day", "Written there", "Typed here"])

    def piece(id):
        d.js(f"{RUN}('fw-edit', {{ dataset: {{ id: '{id}' }} }}); 0")
        opened(d)

    piece("bench")
    change(d, "life", "bench", {"why": "It saves an hour."})
    d.click("Take it out")
    d.until("document.querySelector('#dlg [name=reason]')", "the reasons")
    change(d, "life", "bench", {"inLife": "Swept each night."})
    d.click("Take it out")
    d.until("!document.getElementById('dlg').open", "it to be taken out")
    t.eq("a belief taken out keeps what another device wrote", [one(d, "life", "bench")[k] for k in ("status", "why", "inLife")], ["retired", "It saves an hour.", "Swept each night."])
    was = one(d, "life", "lend")["status"]
    piece("lend")
    d.click("Take it out")
    d.until("document.querySelector('#dlg [name=reason]')", "the reasons")
    change(d, "life", "lend", {"status": "retired", "retiredFrom": was, "retiredReason": "Done there", "retiredAt": 5})
    d.click("Take it out")
    d.until("!document.getElementById('dlg').open", "it to be taken out")
    t.eq("one that another device took out first can still come back as it was", [one(d, "life", "lend")[k] for k in ("status", "retiredFrom")], ["retired", was])
    piece("sweep")
    change(d, "life", "sweep", {"why": "It clears the head."})
    d.click('#dlg [data-role="delete"]')
    d.click('#dlg [data-role="delete"]')
    d.until("!document.getElementById('dlg').open", "it to be deleted")
    t.eq("a practice deleted is what another device made of it", [one(d, "life", "sweep")[k] for k in ("deleted", "why")], [True, "It clears the head."])


@flow("Tasks & Planning: Undo after Mark done takes back what was typed in the form too")
def done_undone(t):
    d = planned(t)
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    d.type("#dlg [name=title]", "Buy finer sandpaper")
    d.click("Mark done")
    t.toast("it's checked off, by its new name", d, "Checked off: Buy finer sandpaper")
    t.eq("with the form closed", is_open(d), False)
    r = one(d, "tasks", "sand")
    t.eq("both are saved", [r["title"], bool(r["doneAt"])], ["Buy finer sandpaper", True])
    d.click("Undo")
    t.toast("undone", d, "Undone")
    r = one(d, "tasks", "sand")
    t.eq("and Undo takes both back", [r["title"], r["doneAt"]], ["Buy sandpaper", None])


# Holds everything that's saved until window.letGo() is called.
HOLD = "{ const real = crypto.subtle.encrypt.bind(crypto.subtle); let held = Promise.resolve(); crypto.subtle.encrypt = async (...a) => { await held; return real(...a); }; window.holdOn = () => { held = new Promise((ok) => { window.letGo = ok; }); }; }"


@flow("a slow save closes only its own form, not one opened meanwhile")
def slow_save(t):
    d = planned(t)
    t.settle(d)
    d.js(HOLD)
    for name, page, opener, field, press, said, after in [
        ("a task", "tasks", '[data-action="edit-task"][data-id="sand"]', "title", ["Save"], "Task saved", '[data-action="edit-task"][data-id="d0"]'),
        ("a plan", "plans", '[data-action="lifeplan-edit"][data-id="chair"]', "title", ["Save"], "Saved Something new", "#e-sweep"),
        ("a practice", "plans", "#e-sweep", "name", ["Next", "Save"], "Saved Something new", '[data-action="lifeplan-edit"][data-id="chair"]'),
    ]:
        t.go(d, page)
        d.click(opener)
        opened(d)
        d.type(f"#dlg [name={field}]", "Something new")
        d.js("holdOn()")
        for b in press:
            d.click(b)
        d.click('[aria-label="Close"]')
        d.click("Discard")
        d.click(after)
        opened(d)
        d.type("#dlg .title-input", "Half typed")
        d.js("letGo()")
        t.toast(f"{name} is saved", d, said)
        d.js("await new Promise((ok) => setTimeout(ok, 100))")
        t.eq(f"{name}: the form opened since is still there", d.js("document.querySelector('#dlg .title-input')?.value ?? null"), "Half typed")
        if is_open(d):
            d.click("Cancel")


@flow("Tasks & Planning: a half-typed plan opened again beside its link, and links added meanwhile")
def half_typed_plan(t):
    d = planned(t)
    t.go(d, "plans")
    d.js("(await import(new URL('js/ui.js', location.origin).href)).runAction('tree-go', { dataset: { id: 'chair' } })")
    change(d, "life", "chair", {"frameworkIds": ["bench", "sweep"]})
    d.click("#e-chair")
    opened(d)
    d.type("#dlg [name=title]", "Learn to make a stool")
    follow(d, '#dlg .jump[data-id="sweep"]', "plans")  # a practice, on the same screen
    d.until("document.querySelector('.trip-back')", "the way back")
    t.eq("no form is open there", is_open(d), False)
    change(d, "life", "chair", {"frameworkIds": ["bench", "sweep", "lend"], "done": "It holds a person."})
    d.click("#e-chair")
    opened(d)
    t.eq("opened again on the same screen, what was typed is there", [title(d), back_line(d)], ["Learn to make a stool", "Your unsaved changes are back."])
    d.click("Save")
    t.toast("it saves", d, "Saved Learn to make a stool")
    r = one(d, "life", "chair")
    t.eq("with what was added meanwhile", [r["title"], r["done"], sorted(r["frameworkIds"])], ["Learn to make a stool", "It holds a person.", ["bench", "lend", "sweep"]])
    d.js("history.back()")
    d.until("!document.querySelector('.trip-back')", "the way back to be done")
    t.eq("Back then opens no old form", is_open(d), False)


@flow("Tasks & Planning: a conflict marked meanwhile isn't wiped by saving the practice")
def conflict_kept(t):
    d = planned(t)
    against = f"{STORE}.state.life.filter((r) => (r.conflictsWith || []).some((x) => x === 'bench' || x === 'sweep')).map((r) => [r.id, r.conflictsWith.join()]).sort()"
    t.go(d, "plans")
    d.click("#e-sweep")
    opened(d)
    d.type("#dlg [name=name]", "Fifteen minutes of sweeping")
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.click("#e-bench")
    opened(d)
    d.js("document.querySelector('#dlg [name=conflictsWith]').closest('details').open = true")
    d.click('#dlg [name=conflictsWith][value="sweep"]')
    d.click("Next")
    d.click("Save")
    t.toast("the belief is saved", d, "Saved A tidy bench")
    t.eq("with its conflict", d.js(against), [["bench", "sweep"]])
    d.click(".trip-back a")
    screen(d, "plans")
    opened(d)
    t.eq("Back has the practice's form with what was typed, and the conflict ticked",
         [d.js("document.querySelector('#dlg [name=name]').value"), d.js("document.querySelector('#dlg [name=conflictsWith][value=bench]').checked")], ["Fifteen minutes of sweeping", True])
    d.click("Next")
    d.click("Save")
    t.toast("the practice is saved", d, "Saved Fifteen minutes of sweeping")
    t.ok("and the conflict is still there", ["bench", "sweep"] in d.js(against))
    # The same while its form stays open, as when another device marks it.
    change(d, "life", "bench", {"conflictsWith": []})
    change(d, "life", "sweep", {"conflictsWith": []})
    d.click("#e-sweep")
    opened(d)
    d.type("#dlg [name=name]", "Sweeping")
    change(d, "life", "bench", {"conflictsWith": ["sweep"]})
    change(d, "life", "sweep", {"why": "It clears the head."})
    d.click("Next")
    t.ok("what was marked meanwhile is on the list to check", "A tidy bench" in d.js("document.querySelector('#dlg .fw-conflict')?.innerText || ''"))
    d.click("Save")
    t.toast("it saves", d, "Saved Sweeping")
    t.ok("and stays marked", ["bench", "sweep"] in d.js(against))
    t.eq("with what another device wrote", [one(d, "life", "sweep")[k] for k in ("name", "why")], ["Sweeping", "It clears the head."])
    d.click("#e-sweep")
    opened(d)
    d.js("document.querySelector('#dlg [name=conflictsWith]').closest('details').open = true")
    d.click('#dlg [name=conflictsWith][value="bench"]')
    d.click("Next")
    d.click("Save")
    t.toast("it saves", d, "Saved Sweeping")
    t.eq("taken off on purpose, it goes from both", d.js(against), [])
    d.click("#e-sweep")
    opened(d)
    d.type("#dlg [name=name]", "Sweeping up")
    d.click("Next")
    change(d, "life", "bench", {"conflictsWith": ["sweep"]})
    d.click("Save")
    t.toast("it saves", d, "Saved Sweeping up")
    t.eq("marked as late as the last step, it still stays", d.js(against), [["bench", "sweep"]])


@flow("Tasks & Planning: closing a form after coming back leaves the keyboard on what opened it")
def keyboard_back(t):
    d = planned(t)
    escape = lambda: [d.ask("Input.dispatchKeyEvent", {"type": k, "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27}) for k in ("keyDown", "keyUp")]  # noqa: E731
    for page, opener, to in [("tasks", '[data-action="edit-task"][data-id="sand"]', "magnetism"), ("plans", "#t-chair", "magnetism"), ("plans", "#e-sweep", "magnetism")]:
        t.go(d, page)
        d.js(f"document.querySelector({json.dumps(opener)}).focus()")
        t.enter(d)
        opened(d)
        follow(d, '#dlg .jump[data-id="bench"]', to)
        d.js("history.back()")
        screen(d, page)
        opened(d)
        escape()
        d.until("!document.getElementById('dlg').open", "the form to close")
        t.ok(f"back on {opener} on {page}", d.js(f"document.activeElement === document.querySelector({json.dumps(opener)})"))


# Makes everything that's saved take a while, as on a slow phone, so a second press lands while it's saving.
SLOW = "{ const real = crypto.subtle.encrypt.bind(crypto.subtle); crypto.subtle.encrypt = async (...a) => { await new Promise((ok) => setTimeout(ok, 250)); return real(...a); }; }"


def twice(d, what):
    """Presses a button in the open form two times, one right after the other."""
    find = f"document.querySelector({json.dumps(what)})" if what[0] in ".#[" else f"[...document.querySelectorAll('#dlg button')].find((b) => b.innerText.trim() === {json.dumps(what)} && b.offsetParent)"
    x, y = d.until(f"(() => {{ const b = {find}; b.scrollIntoView({{ block: 'center' }}); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }})()", what)
    for kind in ("mousePressed", "mouseReleased") * 2:
        d.ask("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, "button": "left", "clickCount": 1})


@flow("a double press on Save saves once, in every kind of form, and Undo takes all of it back")
def double_press(t):
    d = planned(t)
    t.go(d, "money")
    d.js(MORE)
    t.settle(d)
    d.js(SLOW)
    live = f"Object.values({STORE}.state).flatMap((v) => Array.isArray(v) ? v : []).filter((r) => !r.deleted).map((r) => r.id).sort()"
    run = "(await import(new URL('js/ui.js', location.origin).href)).runAction"

    def undone(name, had):
        d.click("Undo")
        t.toast(f"{name}: Undo", d, "Undone")
        t.eq(f"{name}: undone, it's all as it was", d.js(live), had)

    # What opens each form, what to type, and the button.
    for name, page, action, typed, press in [
        ("a task", "tasks", "add-task", {"title": "Oil the vise"}, "Add task"),
        ("an event", "week", "add-event", {"title": "Oil day"}, "Add event"),
        ("a plan", "plans", "lifeplan-add", {"title": "Build a shed"}, "Add plan"),
        ("an account", "money", "money-add-account", {"name": "Second jar"}, '#dlg [type="submit"]'),
        ("a bill", "money", "bill-add", {"name": "Glue club", "amount": "12", "due": "2099-01-05"}, '#dlg [type="submit"]'),
        ("something to save for", "money", "plan-add", {"name": "Clamp", "amount": "40", "date": "2099-01-05"}, '#dlg [type="submit"]'),
        ("a goal", "money", "goal-add", {"name": "Lathe", "target": "900"}, '#dlg [type="submit"]'),
        ("a transaction", "money", "money-add-txn", {"description": "Glue", "amount": "4"}, '#dlg [type="submit"]'),
    ]:
        t.go(d, page)
        had = d.js(live)
        d.js(f"{run}('{action}', {{ dataset: {{}} }})")
        opened(d)
        for field, text in typed.items():
            if text.startswith("2099"):
                d.js(f"{{ const b = document.querySelector('#dlg [name={field}]'); b.value = '{text}'; b.dispatchEvent(new Event('input', {{ bubbles: true }})); }}")
            else:
                d.type(f"#dlg [name={field}]", text)
        twice(d, press)
        d.until("!document.getElementById('dlg').open", f"{name} to be saved")
        d.js("await new Promise((ok) => setTimeout(ok, 700))")  # a second one would be there by now
        t.eq(f"{name} is saved once", len([x for x in d.js(live) if x not in had]), 1)
        undone(name, had)

    t.go(d, "plans")
    had = d.js(live)
    d.js(f"{run}('change-add', {{ dataset: {{}} }})")
    opened(d)
    d.type("#dlg [name=title]", "The workshop closed")
    d.click("Next")
    d.click('#dlg [name="p-chair"][value="end"]')
    twice(d, "Save")
    d.until("!document.getElementById('dlg').open", "the change to be saved")
    d.js("await new Promise((ok) => setTimeout(ok, 700))")
    t.eq("a change is saved once, with what it ended", d.js(f"{STORE}.state.life.filter((r) => r.kind === 'change' && !r.deleted).map((r) => r.hits.map((h) => h.did))"), [["end"]])
    t.eq("and the plan is ended", one(d, "life", "chair")["status"], "dropped")
    undone("a change", had)
    t.eq("with its plan back in play", one(d, "life", "chair")["status"], "active")

    # A fast double click says so itself: the second one isn't for the step that came up under it.
    d.js(f"{run}('change-add', {{ dataset: {{}} }})")
    opened(d)
    d.type("#dlg [name=title]", "The workshop closed")
    x, y = d.js("(() => { const r = document.querySelector('#dlg [type=submit]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
    for n in (1, 2):
        for kind in ("mousePressed", "mouseReleased"):
            d.ask("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, "button": "left", "clickCount": n})
    d.js("await new Promise((ok) => setTimeout(ok, 700))")
    t.eq("a double click on Next stops at the plans", [is_open(d), d.js("document.querySelector('#dlg [data-step=plans]')?.hidden")], [True, False])
    d.click("Cancel")

    # Delete and Mark done save too.
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="floor"]')
    opened(d)
    d.type("#dlg [name=title]", "Sweep the whole floor")
    twice(d, "Mark done")
    t.toast("it's checked off", d, "Checked off.")
    d.js("await new Promise((ok) => setTimeout(ok, 700))")
    t.eq("marked done once, with one next copy", d.js(f"{STORE}.state.tasks.filter((r) => r.title.startsWith('Sweep') && !r.deleted).map((r) => !!r.doneAt).sort()"), [False, True])
    d.click('[data-action="edit-task"][data-id="sand"]')
    opened(d)
    d.click("Delete")
    twice(d, "Confirm delete")
    t.toast("it's deleted", d, "Task deleted")
    d.click("Undo")
    t.toast("and undone", d, "Undone")
    t.eq("deleted once, Undo has it back", one(d, "tasks", "sand").get("deleted", False), False)


@flow("Tasks & Planning: from a plan and a practice to their belief, and back")
def from_plans(t):
    d = planned(t)
    t.go(d, "plans")
    d.click('[data-action="lifeplan-edit"][data-id="chair"]')
    opened(d)
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.click("Back to Learn to make a chair")
    screen(d, "plans")
    opened(d)
    t.eq("the plan's form is open again", [d.js("document.querySelector('#dlg [name=title]').value"), d.js(FOCUS)], ["Learn to make a chair", "bench"])
    d.click('[aria-label="Close"]')
    d.click("#e-sweep")
    opened(d)
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.click("Back to Ten minutes of sweeping")
    screen(d, "plans")
    opened(d)
    t.eq("the practice's form is open again", d.js("document.querySelector('#dlg [name=name]').value"), "Ten minutes of sweeping")
    d.click('[aria-label="Close"]')
    d.click('.fw-item .jump[data-id="bench"]')
    screen(d, "magnetism")
    d.click(".trip-back a")
    screen(d, "plans")
    t.eq("from the page itself, back to the same link with nothing open", [d.js("document.getElementById('dlg').open"), d.js(FOCUS), d.js("document.activeElement.getBoundingClientRect().top < innerHeight")], [False, "bench", True])


@flow("Tasks & Planning: locked while there, nothing shows, and what was half typed is still there on the way back")
def locked_there(t):
    d = planned(t)
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    d.type("#dlg [name=title]", "Buy finer sandpaper")
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    idle(d)
    t.eq("nothing shows while it's locked", readable(d.js("document.documentElement.outerHTML + JSON.stringify(history.state) + document.title"), PLANNED_WORDS), [])
    d.js("history.back()")
    d.until("location.hash === '#tasks'", "the address before")
    t.eq("going back while it's locked opens nothing", [d.js("document.getElementById('dlg').open"), t.locked(d), readable(d.js("document.documentElement.outerHTML"), PLANNED_WORDS)], [False, True, []])
    t.unlock(d)
    opened(d)
    t.eq("unlocked, the form is back with what was typed", d.js("document.querySelector('#dlg [name=title]').value"), "Buy finer sandpaper")
    # Back while something else is half typed there, and then it locks.
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.click("#e-bench")
    d.type("#dlg [name=meaning]", "Half a chair.")
    d.js("history.back()")
    screen(d, "tasks")
    t.eq("what's half typed in front stays in front", d.js("document.querySelector('#dlg [name=meaning]')?.value"), "Half a chair.")
    idle(d)
    t.eq("locked, neither form shows", [d.js("document.getElementById('dlg').open"), readable(d.js("document.documentElement.outerHTML"), PLANNED_WORDS)], [False, []])
    t.unlock(d)
    opened(d)
    t.eq("unlocked, the one in front is back first", d.js("document.querySelector('#dlg [name=meaning]')?.value"), "Half a chair.")
    d.click("Cancel")
    d.until("document.querySelector('#dlg [name=title]')", "the task's form")
    t.eq("and then the one behind it", d.js("document.querySelector('#dlg [name=title]').value"), "Buy finer sandpaper")


@flow("Tasks & Planning: a new version waits for a form left half typed through a link")
def update_while_away(t):
    s = t.server()
    d = planned(t, s)
    t.offline_ready(d, t.root)
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    d.type("#dlg [name=title]", "Buy finer sandpaper")
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    to = t.next_version()
    s.root = to
    d.js("window.samePage = true")
    t.look_for_update(d)
    t.offline_ready(d, to)
    idle(d)
    time.sleep(1.5)
    t.ok("locked, the page doesn't start again and lose it", d.js("window.samePage === true"))
    t.unlock(d)
    d.js("history.back()")
    screen(d, "tasks")
    opened(d)
    t.eq("what was typed is still there", d.js("document.querySelector('#dlg [name=title]').value"), "Buy finer sandpaper")
    d.click('#dlg [type="submit"]')
    d.until("!document.getElementById('dlg').open", "it to be saved")
    t.go(d, "settings")
    d.click("Lock now")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the lock screen of the new version")
    runs = t.running(d)
    t.eq("saved, the new version starts", runs, {p: sha(to, p) for p in runs})
    t.unlock(d)
    t.ok("with what was typed", "Buy finer sandpaper" in t.titles(d))


@flow("Tasks & Planning: a newer version that has to change the storage waits for a form left half typed through a link")
def storage_while_away(t):
    s = t.server()
    d = planned(t, s)
    t.go(d, "tasks")
    d.click('[data-action="edit-task"][data-id="sand"]')
    d.type("#dlg [name=title]", "Buy finer sandpaper")
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.js("window.samePage = true")
    beside = t.window(d, s.url + "icon.svg")
    beside.js("""{
      window.upgraded = false;
      const had = (await indexedDB.databases()).find((x) => x.name === 'bearings').version;
      const r = indexedDB.open('bearings', had + 1);
      r.onupgradeneeded = () => { window.upgraded = true; r.transaction.abort(); };
      r.onerror = (e) => e.preventDefault();
    } 0""")
    time.sleep(1.5)
    t.eq("the page is still there, and the newer one waits", [d.js("window.samePage"), beside.js("window.upgraded")], [True, False])
    t.ok("it says which one to open", re.search(r'"[^"]+" has changes you didn\'t save', d.text() + d.js("said.join()")))
    d.js("history.back()")
    screen(d, "tasks")
    opened(d)
    d.click('#dlg [type="submit"]')
    beside.until("window.upgraded", "the newer one to go on")
    d.until("!window.samePage && document.getElementById('gate-pass')", "the page to start again")
    t.unlock(d)
    t.ok("what was typed was saved", "Buy finer sandpaper" in t.titles(d))
    d.errors = [e for e in d.errors if "newer Bearings" not in str(e)]


@flow("Tasks & Planning: what needs you, and the plans to check after a belief changes")
def needs(t):
    d = planned(t)
    t.go(d, "tasks")
    t.ok("Tasks says something is waiting", "this week's question" in d.js("document.querySelector('.needs-line').innerText"))
    follow(d, ".needs-line", "plans")
    t.eq("the line leads to it, open", [d.js(FOCUS), d.js("document.getElementById('tree-look').open")], ["tree-look-s", True])
    text = d.js("document.getElementById('tree-look').innerText")
    t.eq("it has the question, the drift, the stalled plan and the beliefs in conflict",
         [w for w in ("What needs you (4)", "Whose ladder is it?", "Sweep the floor was missed", "1 plan hasn't moved", "Lend your tools", "Keep tools to hand") if w not in text], [])
    t.ok("beliefs no plan uses come last, without a practice that a task carries out", "Not used by any plan yet: Lend your tools and Keep tools to hand." in text)
    d.click("Not this week")
    d.until("document.getElementById('tree-look-s').innerText === 'What needs you (3)'", "the question to be passed over")
    t.toast("it says so", d, "Skipped this week's question")  # once it's saved, which the screen doesn't wait for
    t.eq("the keyboard stays there", d.js(FOCUS), "tree-look-s")
    d.click("Undo")
    d.until("document.getElementById('tree-look-s').innerText === 'What needs you (4)'", "it to be undone")
    t.toast("it says so", d, "Undone")
    follow(d, '#tree-look a[data-id="lend"]', "magnetism")
    t.eq("a belief in conflict is where its link leads", d.js(FOCUS), "p-lend")
    d.click("Back to What needs you")
    screen(d, "plans")
    t.eq("and back, still open", d.js("document.getElementById('tree-look').open"), True)
    t.go(d, "magnetism")
    d.click("#e-bench")
    d.type("#dlg [name=meaning]", "Made up again.")
    d.click("Next")
    d.click("Save")
    t.toast("saving says how many plans to check", d, "1 plan built on it to check")
    follow(d, "Check", "plans")
    t.ok("and leads there", "1 plan is built on something you changed" in d.js("document.getElementById('tree-look').innerText"))
    d.click("Back to A tidy bench")
    screen(d, "magnetism")
    t.eq("and back to where it was changed", d.js(FOCUS), "e-bench")


@flow("Tasks & Planning: Check goes to the plans to check, with Undo still there, and every plan can be reached")
def check_plans(t):
    d = planned(t)
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 320, "height": 600, "deviceScaleFactor": 1, "mobile": True})
    d.js(f"{{ const s = {STORE}; const p = s.state.life.find((r) => r.id === 'chair'); await s.saveMany('life', Array.from({{ length: 7 }}, (_, i) => ({{ ...p, id: `more${{i}}`, title: `Build shelf ${{i + 1}}`, createdAt: p.createdAt + i + 1 }}))); }}")
    t.go(d, "plans")
    d.js("(await import(new URL('js/ui.js', location.origin).href)).runAction('lifeplan-edit', { dataset: { id: 'chair' } })")
    opened(d)
    d.type("#dlg [name=title]", "Learn to make a stool")
    follow(d, '#dlg .jump[data-id="bench"]', "magnetism")
    d.click("#e-bench")
    opened(d)
    d.type("#dlg [name=name]", "A tidy bench, " + "with every tool back in its own place " * 2)
    d.click("Next")
    d.click("Save")
    t.toast("it says how many, with the name cut short", d, "every tool back in its own place with... 8 plans built on it to check")
    d.js("await new Promise((ok) => setTimeout(ok, 300))")
    t.ok("with a long name, the message leaves most of a small screen free", d.js("document.getElementById('toast').offsetHeight") < 190)
    t.eq("its buttons are side by side and tall enough", d.js("(() => { const b = [...document.querySelectorAll('.toast-act')].map((x) => x.getBoundingClientRect()); return [b.length, b[0].top === b[1].top, b.every((r) => r.height >= 44)]; })()"), [2, True, True])
    follow(d, "Check", "plans")
    t.eq("Check leads there, and the half-typed form stays out of the way", [is_open(d), d.js("document.getElementById('tree-look').open"), d.js(FOCUS)], [False, True, "tree-look-s"])
    t.toast("the message is still there", d, "8 plans built on it to check")
    t.eq("with Undo", d.js("[...document.querySelectorAll('.toast-act')].map((b) => b.innerText)"), ["Undo"])
    names = "[...document.querySelectorAll('#tree-look [data-list=recheck] .btn')].map((b) => b.innerText)"
    t.eq("three are named", d.js(names), ["Learn to make a chair", "Build shelf 1", "Build shelf 2", "Show 5 more"])
    d.js("document.querySelector('#toast .toast-act').focus()")
    d.click('#tree-look [data-list="recheck"] [data-action="needs-more"]')
    t.eq("the rest show in place, with the keyboard on the first of them", [len(d.js(names)), d.js("document.activeElement.innerText")], [8, "Build shelf 3"])
    d.click('#tree-look [data-list="recheck"] [data-id="more6"]')
    t.eq("and each leads to its plan", d.js(FOCUS), "c-more6")
    d.js("[...document.querySelectorAll('.toast-act')].find((b) => b.innerText === 'Undo').click()")
    t.toast("Undo from there works", d, "Undone")
    t.eq("the belief is as it was", one(d, "life", "bench")["name"], "A tidy bench")


@flow("Tasks & Planning: practices have their place before there are any, and importing them says where they went")
def practices_place(t):
    d = t.device(t.server())
    t.set_up(d)
    t.go(d, "plans")
    t.ok("Plans has a place to add the first practice", d.js("!!document.querySelector('[data-action=fw-add][data-value=practices]')?.checkVisibility()"))
    t.go(d, "magnetism")
    d.file("#fw-file", t.file_of({"bearings": "magnetism", "pieces": [{"layer": "practices", "name": "Oil the hinges", "meaning": "Once a month."}]}, "pieces.json"))
    opened(d)
    d.click('#dlg [type="submit"]')
    t.toast("the message says where it went", d, "Imported 1 piece. The practice is on Tasks & Planning")
    t.eq("and beliefs are what's missing, not everything", readable(d.js("document.getElementById('view').innerText"), ["No beliefs yet.", "Your practices are on Tasks & Planning.", "No pieces yet"]), ["No beliefs yet.", "Your practices are on Tasks & Planning."])
    follow(d, "Show", "plans")
    d.until("document.querySelector('.is-here')", "the practice to be marked")
    t.ok("and Show leads to it", "Oil the hinges" in d.js("document.querySelector('.is-here').innerText"))


@flow("Tasks & Planning: buttons to tap, grey words to read, and rows a screen reader can tell apart")
def easy_to_use(t):
    d = planned(t)
    d.ask("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "light"}]})
    contrast = """(() => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
      const lum = (c) => c.slice(0, 3).map((x) => x / 255).map((x) => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [.2126, .7152, .0722][i], 0);
      const under = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
      const root = document.querySelector('dialog[open]') || document.getElementById('view');
      return [...root.querySelectorAll('.hint, .opt small, .opt-tag, .label, .lede')].filter((e) => e.checkVisibility() && e.innerText.trim())
        .map((e) => { const [a, b] = [lum(rgb(getComputedStyle(e).color)), lum(under(e))].sort((x, y) => y - x); return [(a + .05) / (b + .05), e.innerText.slice(0, 40)]; })
        .filter(([r]) => r < 4.5);
    })()"""
    for scheme in ("light", "dark"):
        d.ask("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": scheme}]})
        for page in ("tasks", "plans", "magnetism"):
            t.go(d, page)
            t.eq(f"the grey words on {page} can be read, {scheme}", d.js(contrast), [])
        t.go(d, "tasks")
        d.click('[data-action="edit-task"][data-id="floor"]')
        opened(d)
        t.eq(f"and in a task's form, {scheme}", d.js(contrast), [])
        d.click('[aria-label="Close"]')
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 375, "height": 700, "deviceScaleFactor": 1, "mobile": True})
    small = "[...document.querySelectorAll('#dlg .btn')].filter((b) => b.offsetParent && (b.offsetHeight < 44 || b.offsetWidth < 44)).map((b) => b.innerText || b.getAttribute('aria-label'))"
    for page, what in [("tasks", '[data-action="edit-task"][data-id="floor"]'), ("tasks", '[data-action="edit-task"][data-id="sand"]'), ("magnetism", "#e-bench")]:
        t.go(d, page)
        d.click(what)
        opened(d)
        t.eq(f"every button in the form of {what} is big enough to tap", d.js(small), [])
        if "sand" in what:
            t.eq("each row of links is named by what it is", d.js("[...document.querySelectorAll('#dlg .origins [role=group]')].map((g) => document.getElementById(g.getAttribute('aria-labelledby')).innerText)"), ["Serves", "Comes from"])
        d.click('[aria-label="Close"]')
    d.ask("Emulation.setDeviceMetricsOverride", {"width": 1920, "height": 1000, "deviceScaleFactor": 1, "mobile": False})
    spots = []
    for page in ("tasks", "plans"):
        t.go(d, page)
        spots.append(d.js("(() => { const r = document.querySelector('.plan-tabs').getBoundingClientRect(); const h = document.querySelector('.page-head').getBoundingClientRect(); return [Math.round(r.left - h.left), Math.round(r.top)]; })()"))
    t.eq("on a wide screen the switch stays put when it's pressed", spots[0], spots[1])
    t.ok("and is near the heading", spots[0][0] < 640)


# ---------- The files kept for offline ----------

class Links(html.parser.HTMLParser):
    """The files a page asks for."""

    def __init__(self, text):
        super().__init__()
        self.found = []
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        got = a.get("src") if tag in ("script", "img") else a.get("href") if tag == "link" else None
        if got:
            self.found.append(got)


@flow("every file the app uses is kept for offline")
def shell_files(t):
    kept = shell(t.root)
    t.eq("none is listed twice", sorted(p for p in set(kept) if kept.count(p) > 1), [])
    t.eq("each one exists", [p for p in kept if p != "./" and not os.path.isfile(os.path.join(t.root, p))], [])
    used, todo = set(), ["index.html", "oauth.html"]
    while todo:
        path = todo.pop()
        if path in used:
            continue
        used.add(path)
        with open(os.path.join(t.root, path), encoding="utf-8", errors="replace") as f:
            text = f.read()
        if path.endswith(".html"):
            todo += Links(text).found
        elif path.endswith(".webmanifest"):
            todo += [i["src"] for i in json.loads(text)["icons"]]
        elif path.endswith(".js"):
            # import ... from 'x', export ... from 'x', import 'x' and import('x')
            for m in re.findall(r"""(?:^|[\s;}])(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]""", text):
                todo.append(os.path.normpath(os.path.join(os.path.dirname(path), m)).replace("\\", "/"))
    t.ok("the files the app uses were found", len(used) > 40)
    t.ok("the page itself is on the list", "./" in kept)
    used.discard("index.html")  # kept as ./
    t.eq("each file it uses is on the list", sorted(used - set(kept)), [])
    t.eq("nothing is on it that it doesn't use", sorted(set(kept) - used - {"./"}), [])
