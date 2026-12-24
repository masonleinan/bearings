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
STORE = "(await import(new URL('js/store.js', location.origin).href))"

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

    def next_version(self):
        """A copy of this version made to look like the one after it: a number higher, and a mark in every file of code."""
        into = os.path.join(tempfile.mkdtemp(prefix="bearings-next-"), "app")
        self.folders.append(os.path.dirname(into))
        shutil.copytree(self.root, into, ignore=shutil.ignore_patterns(".git*", "checks", "tools", "__pycache__"))
        for folder, _, names in os.walk(into):
            for n in names:
                if n.endswith((".js", ".html")):
                    with open(os.path.join(folder, n), "ab") as f:
                        f.write(b"\n<!-- next version -->\n" if n.endswith(".html") else b"\n// next version\n")
        path = os.path.join(into, "sw.js")
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(re.sub(r"bearings-v(\d+)", lambda m: f"bearings-v{int(m.group(1)) + 1}", text))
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

    def offline_ready(self, d, root):
        """Waits until that version's offline copy is the only one and is in use."""
        d.until(f"navigator.serviceWorker.controller && (await caches.keys()).join() === '{cache_name(root)}'", f"the offline copy {cache_name(root)}")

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
        d.js("await (await import(new URL('js/sync.js', location.origin).href)).syncNow()")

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
        return re.search(r"const CACHE = '([^']+)'", f.read()).group(1)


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
    """Which of these words can be read in text."""
    return [w for w in words if w.lower() in text.lower()]


# Everything a person typed in these walks, none of which may be readable outside the open app.
TYPED = ["Water the plants", "Choir", "Jam jar", "kite", "Practice piece", "Principle piece", "Sample Person", "Errands", PASS]


# ---------- Setting up, locking and getting back in ----------

@flow("set up: a poor passphrase is turned away in words, a good one opens it")
def setting_up(t):
    d = t.device(t.server())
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
    d.click("Save as a file")
    path = d.downloaded()
    with open(path, encoding="utf-8") as f:
        text = f.read()
    t.eq("the file is named for what it is", os.path.basename(path), "bearings-recovery-key.txt")
    t.eq("the file holds the key that was shown", re.findall(r"[0-9A-Z]{4}(?:-[0-9A-Z]{4})+", text), [key])
    d.click("#gate-saved")
    d.click("#gate-continue")
    t.past_offer(d)
    t.eq("it starts with its categories", [c["name"] for c in sorted(t.records(d)["categories"].values(), key=lambda c: c["createdAt"])],
         ["Work", "Errands", "Home", "Bills", "Health", "Social"])
    t.lock(d)
    t.to_recovery(d, key.replace("-", " ").lower())
    d.until("document.querySelector('[data-action=\"gate-reset-skip\"]')", "the saved key to open it")
    t.ok("the saved key opens it, typed loosely", True)


@flow("lock now, a wrong passphrase, then the right one")
def locking(t):
    d = t.device(t.server())
    t.set_up(d)
    t.fill(d)
    had = t.records(d)
    t.lock(d)
    t.eq("nothing shows while it's locked", readable(d.js("document.documentElement.outerHTML"), TYPED[:-1]), [])
    t.eq("nothing can be read on its disk", readable(json.dumps(t.disk(d)), TYPED), [])
    t.refused("a wrong passphrase", d, "throwaway test vault only?")
    d.click("Unlock")  # with what was typed still there
    t.unlock(d)
    t.same("everything is there again", t.records(d), had)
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
    later = "{ const real = Date.now.bind(Date); Date.now = () => real() + %d * 60000; }"
    d.js(later % 14)
    d.ask("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16})
    t.ok("14 minutes is still in time", not t.locked(d))
    d.js(later % 16)
    d.ask("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16})
    d.until("document.getElementById('gate-pass')", "it to lock")
    t.eq("nothing shows while it's locked", readable(d.js("document.documentElement.outerHTML"), ["Water"]), [])
    t.unlock(d)
    t.eq("the half typed change is back", d.until("document.querySelector('dialog[open] .title-input')?.value"), "Water the garden")
    t.eq("and wasn't saved on its own", t.titles(d), ["Water the plants"])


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
    t.press(d, "set-pass")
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
    had = t.records(d)
    path = t.backup(d)
    with open(path, encoding="utf-8") as f:
        text = f.read()
    t.ok("the file is named for what it is", re.fullmatch(r"bearings-backup-\d{4}-\d\d-\d\d\.json", os.path.basename(path)))
    t.eq("nothing in the file can be read", readable(text, [*TYPED, key]), [])
    t.eq("it holds every record", {k: sorted(b["id"] for b in v) for k, v in json.loads(text)["data"].items()},
         {k: ["settings"] if k == "settings" else sorted(v) for k, v in had.items()})
    t.press(d, "set-erase")
    d.click("Erase everything")
    t.told("erasing asks to be sure", d, "Tick the box to confirm.")
    d.click("#dlg [name=sure]")
    d.click("Erase everything")
    d.until("document.querySelector('[data-form=\"gate-setup\"]')", "the set-up screen")
    t.eq("nothing is left on the disk", {k: v for k, v in t.disk(d).items() if v}, {})
    t.choose(d, path)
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
    d.until(f"(await import(new URL('js/sync.js', location.origin).href)).status().waiting === 0", "it to be sent")
    seen = {k: v["seq"] for k, v in s.sync.records.items()}
    d.file("#set-file", path)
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


@flow("a passphrase changed on one device is the one the other asks for")
def shared_passphrase(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.add_task(d, "Water the plants")
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.lock(d2)
    t.press(d, "set-pass")
    for box, text in (("current", PASS), ("next", NEW_PASS), ("next2", NEW_PASS)):
        d.type(f"#dlg [name={box}]", text)
    d.click('#dlg [type="submit"]')
    t.toast("it says it's shared", d, "Your other devices switch to it when they're next online.")
    d2.reload()
    d2.until("/^Your passphrase was changed on another device/.test(document.getElementById('gate-news')?.innerText)", "the lock screen to say it changed")
    t.refused("the old one on the other device", d2, PASS)
    t.unlock(d2, NEW_PASS)
    t.eq("the new one opens it", t.titles(d2), ["Water the plants"])


@flow("erase a locked device, then link it again: everything that synced comes back")
def erase_and_link(t):
    s = t.server()
    d = t.device(s)
    t.set_up(d)
    t.fill(d)
    t.turn_on_sync(d)
    d2 = t.device(s)
    t.link(d2, t.link_code(d))
    t.lock(d2)
    d2.click("Use your recovery key")
    d2.click("Other ways in")
    t.press(d2, "gate-erase-start")
    d2.type("#gate-sure", "yes")
    d2.click("Erase everything")
    t.told("it wants the word", d2, "Type the word erase to confirm.")
    t.eq("nothing is erased before that", len(t.disk(d2)["tasks"]), 1)
    d2.type("#gate-sure", "erase")
    d2.click("Erase everything")
    d2.until("document.querySelector('[data-form=\"gate-setup\"]')", "the set-up screen")
    t.eq("nothing is left on the disk", {k: v for k, v in t.disk(d2).items() if v}, {})
    t.link(d2, t.link_code(d))
    t.same("everything is back", t.records(d2), t.records(d))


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


@gap("an update cut off partway leaves the offline copy all one version", "step 3")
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


@gap("when the host answers with an error, the saved copy opens instead", "step 3")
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


def planned(t):
    d = t.device(t.server())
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
    t.eq("each file it uses is on the list", sorted(used - set(kept)), [])
    t.eq("nothing is on it that it doesn't use", sorted(set(kept) - used - {"./"}), [])
