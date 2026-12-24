"""Drives a hidden Edge or Chrome for the checks, with nothing but Python's standard library.

Each device is a browser context of its own: its own storage, its own offline copy of the app and
its own passkeys, as separate as two real devices. The browser starts with an empty profile that's
deleted afterwards, and can't reach anything but this computer.
"""

import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.request

PLACES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/microsoft-edge",
]


def tie(process):
    """On Windows, ties a program to this one, so it ends when this one does, even one that's cut off.
    Otherwise every run stopped partway would leave a hidden browser behind, using memory. Returns
    what has to be kept for as long as the tie should last."""
    if os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes

    class Basic(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("flags", wintypes.DWORD), ("c", ctypes.c_size_t), ("d", ctypes.c_size_t),
                    ("e", wintypes.DWORD), ("f", ctypes.c_size_t), ("g", wintypes.DWORD), ("h", wintypes.DWORD)]

    class Extended(ctypes.Structure):
        _fields_ = [("basic", Basic), ("io", ctypes.c_uint64 * 6), ("w", ctypes.c_size_t), ("x", ctypes.c_size_t), ("y", ctypes.c_size_t), ("z", ctypes.c_size_t)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = wintypes.HANDLE
    k.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    k.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    k.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    job = k.CreateJobObjectW(None, None)
    limits = Extended()
    limits.basic.flags = 0x2000  # end everything in it when the last handle closes
    if not job or not k.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)) \
            or not k.AssignProcessToJobObject(job, int(process._handle)):
        return None
    return job


def memory_gb():
    """How much memory this computer has, or 0 if it doesn't say."""
    try:
        if os.name != "nt":
            return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30
        import ctypes
        kb = ctypes.c_ulonglong()
        ctypes.WinDLL("kernel32").GetPhysicallyInstalledSystemMemory(ctypes.byref(kb))
        return kb.value / 2**20
    except (OSError, ValueError, AttributeError):
        return 0


class Turn:
    """Waits for a turn: one hidden browser at a time on a computer with little memory, two on others.
    More of them only slow each other down until things time out."""

    def __init__(self, wait=1800):
        most = 2 if memory_gb() > 12 else 1
        end = time.time() + wait
        said = False
        while True:
            for i in range(most):
                f = open(os.path.join(tempfile.gettempdir(), f"bearings-check-turn-{i}"), "a+b")
                if self._take(f):
                    self.f = f
                    return
                f.close()
            if time.time() > end:
                raise Trouble("other runs of the checks never finished")
            if not said:
                print("Waiting for another run of the checks to finish...", flush=True)
                said = True
            time.sleep(0.5)

    @staticmethod
    def _take(f):
        try:
            if os.name == "nt":
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def close(self):
        self.f.close()


class Trouble(Exception):
    """Something the page or the browser did that a check didn't expect."""


class Socket:
    """Just enough of a WebSocket to talk to a browser on this computer."""

    def __init__(self, url):
        rest = url.split("://", 1)[1]
        host, path = rest.split("/", 1)
        name, port = host.split(":")
        self.s = socket.create_connection((name, int(port)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET /{path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            head += self._read(1)
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise Trouble("the browser didn't answer")

    def _read(self, n):
        out = b""
        while len(out) < n:
            got = self.s.recv(n - len(out))
            if not got:
                raise Trouble("the browser closed")
            out += got
        return out

    def send(self, text, op=1):
        data = text.encode() if isinstance(text, str) else text
        mask = os.urandom(4)
        n = len(data)
        head = bytes([0x80 | op])
        if n < 126:
            head += bytes([0x80 | n])
        elif n < 65536:
            head += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            head += bytes([0x80 | 127]) + struct.pack(">Q", n)
        whole = int.from_bytes(data, "big") ^ int.from_bytes((mask * (n // 4 + 1))[:n], "big") if n else 0
        self.s.sendall(head + mask + whole.to_bytes(n, "big"))

    def recv(self):
        out = b""
        while True:
            a, b = self._read(2)
            n = b & 127
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            data = self._read(n)
            op = a & 15
            if op == 9:
                self.send(data, 10)
                continue
            if op == 8:
                raise Trouble("the browser closed")
            if op in (0, 1, 2):
                out += data
                if a & 0x80:
                    return out.decode()

    def close(self):
        try:
            self.s.close()
        except OSError:
            pass


class Browser:
    def __init__(self):
        exe = next((p for p in PLACES if os.path.exists(p)), None)
        if not exe:
            raise Trouble("Edge or Chrome wasn't found")
        self.turn = Turn()
        self.dir = tempfile.mkdtemp(prefix="bearings-check-")
        self.p = subprocess.Popen(
            [exe, "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions",
             "--disable-background-networking", "--disable-sync", "--disable-component-update", "--remote-debugging-port=0",
             "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
             "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost",
             f"--user-data-dir={self.dir}", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.tied = tie(self.p)
        note = os.path.join(self.dir, "DevToolsActivePort")
        lines = []
        for _ in range(300):
            try:
                with open(note, encoding="utf-8") as f:
                    lines = f.read().split("\n")
            except OSError:
                pass  # not there yet, or still being written
            if len(lines) > 1:
                break
            time.sleep(0.1)
        else:
            self.close()
            raise Trouble("the browser didn't start")
        port = lines[0]
        self.url = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=10))["webSocketDebuggerUrl"]

    def device(self, beside=None):
        return Device(self, beside)

    def close(self):
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(self.p.pid), "/T", "/F"], capture_output=True)
        else:
            self.p.kill()
        try:
            self.p.wait(10)
        except subprocess.TimeoutExpired:
            pass  # slow to end: the results still count
        for _ in range(20):
            shutil.rmtree(self.dir, ignore_errors=True)
            if not os.path.exists(self.dir):
                break
            time.sleep(0.2)
        self.turn.close()


class Device:
    """One device with one page open. Its connection to the browser is its own, so devices can be
    driven from different threads. beside: another device whose storage this one shares, so it's a second
    window of that one."""

    def __init__(self, browser, beside=None):
        self.ws = Socket(browser.url)
        self.n = 0
        self.lock = threading.Lock()
        self.errors = []  # what went wrong in the page without anyone catching it
        self.session = None
        self.target = None
        self.downloads = tempfile.mkdtemp(prefix="down-", dir=browser.dir)
        self.context = beside.context if beside else self._ask("Target.createBrowserContext", {"disposeOnDetach": True})["browserContextId"]
        self._ask("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": self.downloads, "browserContextId": self.context})

    def _ask(self, method, params=None, session=None, wait=60):
        with self.lock:
            self.n += 1
            n = self.n
            msg = {"id": n, "method": method, "params": params or {}}
            if session:
                msg["sessionId"] = session
            self.ws.s.settimeout(wait)
            self.ws.send(json.dumps(msg))
            while True:
                try:
                    m = json.loads(self.ws.recv())
                except (TimeoutError, socket.timeout):
                    raise Trouble(f"no answer to {method} in {wait} seconds") from None
                if m.get("id") == n:
                    if "error" in m:
                        raise Trouble(f"{method}: {m['error'].get('message')}")
                    return m.get("result", {})
                self._heard(m)

    def _heard(self, m):
        p = m.get("params", {})
        if m.get("sessionId") != self.session:
            return
        if m.get("method") == "Runtime.exceptionThrown":
            d = p["exceptionDetails"]
            self.errors.append((d.get("exception") or {}).get("description") or d.get("text"))
        elif m.get("method") == "Runtime.consoleAPICalled" and p.get("type") == "error":
            self.errors.append(" ".join(str(a.get("description") or a.get("value")) for a in p["args"]))

    def ask(self, method, params=None, wait=60):
        return self._ask(method, params, self.session, wait)

    def open(self, url):
        """Opens an address in a new page, closing the one before it, as starting the app again does."""
        self.shut()
        self.target = self._ask("Target.createTarget", {"url": "about:blank", "browserContextId": self.context, "newWindow": True, "width": 1100, "height": 900})["targetId"]
        self.session = self._ask("Target.attachToTarget", {"targetId": self.target, "flatten": True})["sessionId"]
        for d in ("Page", "Runtime", "DOM"):
            self.ask(f"{d}.enable")
        self.ask("Page.navigate", {"url": url})
        self.until("document.readyState === 'complete' && location.href !== 'about:blank'", "the page to load")

    def shut(self):
        if self.target:
            self._ask("Target.closeTarget", {"targetId": self.target})
            self.target = self.session = None

    def reload(self):
        self.js("window.__old = true")
        self.ask("Page.reload")
        self.until("!window.__old && document.readyState === 'complete'", "the page to load again")

    def js(self, code, wait=60):
        """Runs code in the page and returns what the last expression gives. await works."""
        r = self.ask("Runtime.evaluate", {"expression": code, "awaitPromise": True, "returnByValue": True, "replMode": True, "userGesture": True}, wait)
        if "exceptionDetails" in r:
            d = r["exceptionDetails"]
            raise Trouble(f"{(d.get('exception') or {}).get('description') or d.get('text')} (running: {code[:200]})")
        return r["result"].get("value")

    def until(self, code, what=None, wait=20):
        """Waits until code gives something true, and returns it."""
        end = time.time() + wait
        last = None
        while time.time() < end:
            try:
                got = self.js(code)
                if got or got == {}:  # an element of the page comes back as {}
                    return got
            except Trouble as err:  # the page is changing under us
                last = err
                if "browser closed" in str(err):
                    raise
            time.sleep(0.05)
        raise Trouble(f"waited {wait} seconds for {what or code}{f' ({last})' if last else ''}; the page says: {self.text()[:400]}")

    def text(self):
        try:
            return self.js("(document.querySelector('dialog[open]') || document.body).innerText") or ""
        except Trouble:
            return ""

    def click(self, what):
        """Clicks what a person would: a button or link by its words, or a CSS selector starting with . # or [."""
        find = (f"document.querySelector({json.dumps(what)})" if what[0] in ".#["
                else f"[...(document.querySelector('dialog[open]') || document).querySelectorAll('button, a, summary, [role=button]')].find(b => b.innerText.trim() === {json.dumps(what)} && b.offsetParent)")
        spot = self.until(
            f"(() => {{ const b = {find}; if (!b || b.disabled) return null; b.scrollIntoView({{ block: 'center' }}); const r = b.getBoundingClientRect(); if (!r.width) return null;"
            " const x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y);"
            " return top && (b.contains(top) || top.contains(b)) ? { x, y } : null; })()", f"“{what}” to click")
        for kind in ("mousePressed", "mouseReleased"):
            self.ask("Input.dispatchMouseEvent", {"type": kind, "x": spot["x"], "y": spot["y"], "button": "left", "clickCount": 1})

    def type(self, selector, text):
        """Replaces what's in a box with text, typed."""
        self.until(f"!!document.querySelector({json.dumps(selector)})", f"the box {selector}")
        self.js(f"(() => {{ const b = document.querySelector({json.dumps(selector)}); b.focus(); b.select?.(); }})()")
        self.ask("Input.insertText", {"text": text})

    def file(self, selector, path):
        """Chooses a file in a file box."""
        for last in (False, False, True):
            root = self.ask("DOM.getDocument")["root"]["nodeId"]
            node = self.ask("DOM.querySelector", {"nodeId": root, "selector": selector})["nodeId"]
            try:
                self.ask("DOM.setFileInputFiles", {"files": [os.path.abspath(path)], "nodeId": node})
                return
            except Trouble as err:  # the screen was drawn again between finding the box and filling it
                if last or "Could not find node" not in str(err):
                    raise

    def downloaded(self, wait=15):
        """The path of the newest finished download, waiting for one."""
        end = time.time() + wait
        while time.time() < end:
            done = [os.path.join(self.downloads, f) for f in os.listdir(self.downloads) if not f.endswith((".crdownload", ".tmp"))]
            if done:
                return max(done, key=os.path.getmtime)
            time.sleep(0.05)
        raise Trouble("no file was downloaded")

    def passkeys(self):
        """Gives this page's device a pretend fingerprint reader. Lasts until the page is closed."""
        self.ask("WebAuthn.enable")
        return self.ask("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "ctap2Version": "ctap2_1", "transport": "internal", "hasResidentKey": True, "hasUserVerification": True,
            "hasPrf": True, "isUserVerified": True, "automaticPresenceSimulation": True}})["authenticatorId"]

    def picture(self, path):
        with open(path, "wb") as f:
            f.write(base64.b64decode(self.ask("Page.captureScreenshot")["data"]))

    def close(self):
        # The page first, as when a person closes a window. Throwing its private storage away under an open
        # page whose worker has just started brings the whole browser down (Edge, December 2026).
        try:
            self.shut()
            time.sleep(1)
        except (Trouble, OSError):
            pass  # the browser is gone already
        self.ws.close()
