"""Runs every check of Bearings with one command, in a hidden browser. Nothing here touches your real
Bearings, the live site or the live sync server, and everything it makes is deleted afterwards.

  python tools/check.py                 everything (about two minutes)
  python tools/check.py --only link     only the safety net checks and screens with "link" in their name
  python tools/check.py --part tests    one part: tests, standin, net or screens (can be repeated)
  python tools/check.py --was REF       compare with another version than the one that's live (origin/main)
  python tools/check.py --example       makes this version's example, checks/examples/v<n>.json
                                        (with --was REF, that version's example instead)

The parts:
  tests     tests.html: dates, money, encryption, the sync server's rules and the rest
  standin   the same server rules against sync_standin.py, so the two stay in step
  net       checks/: unlocking, backups, linking and sync on pretend devices, and older versions
  screens   screens.py: the same through the real screens, with real downloads, updates and offline

When everything passes and nothing is uncommitted, it notes the exact files that passed in .git, and
the guard on pushing lets only those go live.
"""

import argparse
import http.server
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import shutil
import threading
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True

from browser import Browser, Trouble  # noqa: E402
from sync_standin import SyncStandIn  # noqa: E402
import shell  # noqa: E402

TYPES = {".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".json": "application/json",
         ".webmanifest": "application/manifest+json", ".png": "image/png"}


class Server(http.server.ThreadingHTTPServer):
    """The app at an address of its own, with a sync server of its own (sync_standin.py).

    root: the folder it serves; change it to put another version live. was: a folder served under
    /was/. down: when True it answers nothing, as with no connection."""

    daemon_threads = True

    def __init__(self, root, was=None):
        super().__init__(("127.0.0.1", 0), Handler)
        self.root, self.was, self.down = root, was, False
        self.sync = SyncStandIn()
        self.seen = []  # the sync requests, as (route, status)
        self.url = f"http://localhost:{self.server_address[1]}/"
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def handle_error(self, request, address):
        pass  # a page that closed before its answer

    def stop(self):
        self.shutdown()
        self.server_close()


class Handler(http.server.BaseHTTPRequestHandler):
    # One connection carries many files. With one for each, a few runs in a row use up every port this
    # computer has, and pages stop loading.
    protocol_version = "HTTP/1.1"
    wbufsize = -1  # an answer goes out in one piece, right away
    disable_nagle_algorithm = True

    def log_message(self, *a):
        pass

    def answer(self, status, body, kind):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        if self.server.down:
            self.close_connection = True
            return
        path = self.path.split("?")[0].split("#")[0]
        root = self.server.root
        if path.startswith("/was/") and self.server.was:
            root, path = self.server.was, path[4:]
        if path.endswith("/"):
            path += "index.html"
        full = os.path.abspath(os.path.join(root, path.lstrip("/")))
        if not full.startswith(os.path.abspath(root) + os.sep) or not os.path.isfile(full):
            self.answer(404, b"not found", "text/plain")
            return
        with open(full, "rb") as f:
            self.answer(200, f.read(), TYPES.get(os.path.splitext(full)[1], "application/octet-stream"))

    def do_POST(self):
        if self.server.down or not self.path.startswith("/sync/"):
            self.close_connection = True
            return
        text = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        route = self.path[len("/sync/"):].split("?")[0].rstrip("/")
        status, body = self.server.sync.handle(route, text)
        self.server.seen.append((route, status))
        self.answer(status, json.dumps(body).encode(), "application/json; charset=utf-8")


def git(*a, **k):
    return subprocess.run(["git", "-C", ROOT, *a], capture_output=True, **k)


def version_of(folder):
    with open(os.path.join(folder, "sw.js"), encoding="utf-8") as f:
        return int(re.search(r"bearings-v(\d+)", f.read()).group(1))


def unpack(ref, into):
    got = git("archive", ref)
    if got.returncode:
        raise Trouble(f"git doesn't know the version “{ref}”: {got.stderr.decode(errors='replace').strip()}")
    tarfile.open(fileobj=io.BytesIO(got.stdout)).extractall(into, filter="data")
    return into


def page(browser, server, path, wait):
    """Opens a page of checks and returns its title and its failures once it's done."""
    d = browser.device()
    try:
        d.open(server.url + path)
        d.until("/^(PASS|FAIL|NOT)/.test(document.title)", f"{path} to finish", wait)
        lines = d.js("[...document.querySelectorAll('li.fail, li.gap')].map(li => li.innerText)")
        report = d.js("window.report ? { ...window.report, results: undefined } : null")
        return d.js("document.title"), lines, report
    finally:
        d.close()


def part_page(path, wait=150):
    def run(ctx):
        server = Server(ROOT, ctx["was"])
        try:
            title, lines, report = page(ctx["browser"], server, path, wait)
        finally:
            server.stop()
        gaps = [x for x in lines if x.startswith("Known gap")]
        return title.startswith("PASS"), title, [x for x in lines if x not in gaps], gaps, report
    return run


def part_screens(ctx):
    import screens
    todo = [f for f in screens.FLOWS if ctx["only"] in f[0].lower()]
    if not todo:  # fine beside net, where the words may fit something; on its own it's a mistake in the words
        return ctx["parts"] != ["screens"], "none with those words", [], [], None
    results = [None] * len(todo)
    spare = threading.Semaphore(4)

    def one(i, name, work):
        with spare:
            t = screens.Tools(ctx["browser"], Server, ROOT, ctx["was"], ctx["tmp"])
            try:
                work(t)
                t.finish()
            except Exception as err:  # noqa: BLE001
                t.bad.append(f"it stopped: {err if isinstance(err, Trouble) else traceback.format_exc()}")
                t.snap(name)
            finally:
                t.close()
            results[i] = t

    threads = [threading.Thread(target=one, args=(i, n, w)) for i, (n, w) in enumerate(todo)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    bad = [f"{n}: {b}" for (n, _), t in zip(todo, results) for b in t.bad]
    count = sum(t.count for t in results)
    for (n, _), t in zip(todo, results):
        if not t.count and not t.bad:
            bad.append(f"{n}: it checked nothing")
    return not bad, f"{len(todo)} walks through the screens, {count} things looked at", bad, [], None


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--only", default="")
    ap.add_argument("--part", action="append", choices=["tests", "standin", "net", "screens"])
    ap.add_argument("--was", default="origin/main")
    ap.add_argument("--example", action="store_true")
    ap.add_argument("--keep-pictures", default="", help="a folder for pictures of screens where a walk stopped")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    started = time.time()
    before = tree_now()
    tmp = tempfile.mkdtemp(prefix="bearings-was-")
    browser = None
    try:
        was = unpack(a.was, os.path.join(tmp, "was"))
        browser = Browser()
        if a.example:
            return make_example(browser, was, a.was != "origin/main")
        only = a.only.lower()
        ctx = {"browser": browser, "was": was, "only": only, "tmp": a.keep_pictures or tmp}
        parts = {
            "tests": part_page("tests.html"),
            "standin": part_page("tests.html?server"),
            "net": part_page(f"checks/?only={only}", 400),
            "screens": part_screens,
        }
        chosen = ctx["parts"] = a.part or (["net", "screens"] if only else list(parts))
        print(f"Version {version_of(ROOT)}, compared with version {version_of(was)}", flush=True)
        done = {}

        def run(name):
            from_ = time.time()
            try:
                done[name] = (*parts[name](ctx), time.time() - from_)
            except Exception as err:  # noqa: BLE001
                done[name] = (False, "it stopped", [str(err) if isinstance(err, Trouble) else traceback.format_exc()], [], None, time.time() - from_)
            ok, title, bad, gaps, _, took = done[name]
            print(f"{'ok  ' if ok else 'FAIL'}  {name:8} {title}  ({took:.0f} s)", flush=True)
            for line in bad:
                print("      " + line.replace("\n", "\n        ")[:1500], flush=True)
            for line in gaps:
                print("      " + line.split("\n")[0], flush=True)

        threads = [threading.Thread(target=run, args=(n,)) for n in chosen]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        good = all(done[n][0] for n in chosen)
        if shell.noted(ROOT) != shell.total(ROOT):
            print("FAIL  sw.js    its number is out of date, so nobody would get this version. Run: python tools/shell.py", flush=True)
            good = False
        whole = good and not only and not a.part and a.was == "origin/main"
        print(f"{'Everything passed' if good else 'Something failed'} in {time.time() - started:.0f} s", flush=True)
        if whole:
            note(before)
        return 0 if good else 1
    finally:
        if browser:
            browser.close()
        shutil.rmtree(tmp, ignore_errors=True)


def tree_now():
    """The exact files that are here, or None when something isn't committed."""
    if git("status", "--porcelain").stdout.strip():
        return None
    return git("rev-parse", "HEAD^{tree}").stdout.decode().strip()


def note(before):
    if not before or tree_now() != before:
        print("Not noted as ready to go live: there are changes that aren't committed.")
        return
    where = os.path.join(ROOT, git("rev-parse", "--git-common-dir").stdout.decode().strip(), "bearings-checked")
    with open(where, "a", encoding="utf-8") as f:
        f.write(before + "\n")
    print(f"Noted these exact files ({before[:10]}) as ready to go live.")


def make_example(browser, was, older):
    """A version's example (checks/example.js), kept for every later version to open. It's made by
    that version's own code, app and sync server both."""
    n = version_of(was if older else ROOT)
    where = os.path.join(ROOT, "checks", "examples", f"v{n}.json")
    if os.path.exists(where):
        print(f"{where} is already there. Examples are never changed: that's the point of them.")
        return 1
    server = Server(ROOT, was)
    d = browser.device()
    try:
        d.open(server.url + "checks/example.html" + ("?app=../was/" if older else ""))
        d.until("window.example || window.trouble", "the example", 60)
        if d.js("window.trouble || ''"):
            raise Trouble(d.js("window.trouble"))
        got = d.js("JSON.stringify(window.example)")
    finally:
        d.close()
        server.stop()
    with open(where, "w", encoding="utf-8", newline="\n") as f:
        f.write(got + "\n")
    print(f"Made {where} ({len(got) // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
