"""A stand-in for the sync server, so sync can be tried on the laptop without Cloudflare.

It answers the same requests the same way as server/core.js; keep the two in step.
Everything is kept in memory, so restarting serve.py starts the server over.

Notifications: the routes answer like the real server, but nothing is sent, since sending
needs encryption Python's standard library doesn't have. What would be sent can be read at
/sync/notify/peek, for trying things on the laptop. notify/key gives a fixed public key, so a
browser can subscribe; pushes for it never come.
"""

import hashlib
import json
import re
import secrets
import threading
import time

STORES = {"categories", "tasks", "events", "settings", "accounts", "transactions", "moneyCats", "moneyRules", "moneyPlans", "life"}
PAGE = 500
MAX_PUSH = 500
LINK_MINUTES = 10
LINK_TRIES = 5
RESET_CODE_MIN = 20
MAX_BODY = 8 * 1024 * 1024
MAX_REMINDERS = 500
MAX_DEVICES = 10
# A valid P-256 public key (the example in RFC 8291), so browsers accept it to subscribe.
STANDIN_KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
NOTIFY_ROUTES = ("notify/key", "notify/on", "notify/off", "notify/plan", "notify/test", "notify/status")
B64 = re.compile(r"^[A-Za-z0-9+/_-]+={0,2}$")


def _text(v, most):
    return isinstance(v, str) and 0 < len(v) <= most


def _b64(v, most):
    return _text(v, most) and B64.match(v) is not None


def _sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _valid_record(r):
    return (
        isinstance(r, dict) and r.get("s") in STORES and _text(r.get("id"), 200)
        and _b64(r.get("iv"), 64) and _b64(r.get("ct"), 1_000_000)
    )


class SyncStandIn:
    def __init__(self):
        self.lock = threading.Lock()
        self.meta = {}
        self.records = {}
        self.seq = 0
        self.reset_code = ""
        self.ahead = 0  # how far its clock is ahead of this computer's, in ms
        self.freed = None

    def handle(self, route, raw):
        """Returns (status, answer as a dict)."""
        if len(raw) > MAX_BODY:
            return 413, {"error": "too-big"}
        try:
            body = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return 400, {"error": "bad-request"}
        if not isinstance(body, dict):
            return 400, {"error": "bad-request"}
        with self.lock:
            return self._route(route, body, time.time() * 1000 + self.ahead)

    def _route(self, route, body, now):
        if route == "link/claim":
            if not _text(body.get("proof"), 200):
                return 400, {"error": "bad-request"}
            return self._claim_link(_sha(body["proof"]), now)
        if route == "notify/peek":
            return 200, {"subs": self.meta.get("subs", {}), "plan": self.meta.get("plan", []), "queue": self.meta.get("queue", [])}
        if route == "keys/get":
            if not _text(body.get("proof"), 200):
                return 400, {"error": "bad-request"}
            keys = self.meta.get("keys")
            if not keys or not secrets.compare_digest(keys["proof"], _sha(body["proof"])):
                return 404, {"error": "no-keys"}
            return 200, {"iv": keys["iv"], "ct": keys["ct"], "at": keys["at"]}
        if route == "free/code":  # only here: what adding the RESET_CODE secret in Cloudflare does
            self.reset_code = str(body.get("code") or "")
            return 200, {"ok": True}
        if route == "clock":  # only here: for checking what runs out
            self.ahead = int(body.get("ahead") or 0)
            return 200, {"ok": True}
        if route == "free":
            code = self.reset_code.strip()
            if not _text(body.get("code"), 200):
                return 400, {"error": "bad-request"}
            if len(code) < RESET_CODE_MIN:
                return 404, {"error": "no-code"}
            if not secrets.compare_digest(_sha(code), _sha(body["code"].strip())):
                return 403, {"error": "wrong-code"}
            if self.freed == _sha(code):
                return 410, {"error": "used-code"}
            self._erase()
            self.freed = _sha(code)
            return 200, {"ok": True}
        if route not in ("claim", "pull", "push", "link", "keys/put", "reset") + NOTIFY_ROUTES:
            return 404, {"error": "not-found"}
        if not _text(body.get("token"), 200):
            return 401, {"error": "no-token"}
        given = _sha(body["token"])
        owner = self.meta.get("owner")

        if route == "claim":
            if owner and not secrets.compare_digest(owner, given):
                return 409, {"error": "taken"}
            if not owner:
                self.meta["owner"] = given
                self.meta["epoch"] = secrets.token_hex(12)
            return 200, {"ok": True, "seq": self.seq, "epoch": self.meta["epoch"]}
        if not owner:
            return 404, {"error": "unclaimed"}
        if not secrets.compare_digest(owner, given):
            return 403, {"error": "wrong-token"}
        epoch = self.meta.get("epoch")

        fmt = body.get("format")
        if not isinstance(fmt, int) or isinstance(fmt, bool) or not 0 < fmt < 10000:
            fmt = 1
        newest = self.meta.get("format", 1)
        if route in ("pull", "push") and fmt > newest:
            newest = self.meta["format"] = fmt

        if route == "pull":
            since = body.get("since")
            if not isinstance(since, int) or isinstance(since, bool) or since < 0:
                since = 0
            if since > self.seq:  # put back to an earlier copy: every device starts over
                epoch = self.meta["epoch"] = secrets.token_hex(12)
            rows = sorted((r for r in self.records.values() if r["seq"] > since), key=lambda r: r["seq"])[: PAGE + 1]
            more = len(rows) > PAGE
            records = rows[:PAGE]
            seq = records[-1]["seq"] if more else max(since, self.seq)
            return 200, {"records": records, "seq": seq, "more": more, "epoch": epoch, "keys": self.meta.get("keys", {}).get("at", 0), "format": newest}

        if route == "push":
            if fmt < newest:
                return 409, {"error": "old-format", "format": newest}
            items = body.get("records")
            if not isinstance(items, list) or len(items) > MAX_PUSH or not all(_valid_record(r) for r in items):
                return 400, {"error": "bad-records"}
            for r in items:
                self.seq += 1
                self.records[(r["s"], r["id"])] = {"s": r["s"], "id": r["id"], "iv": r["iv"], "ct": r["ct"], "seq": self.seq}
            return 200, {"seq": self.seq, "epoch": epoch, "format": newest}

        if route == "link":
            if not _text(body.get("proof"), 200) or not _b64(body.get("iv"), 64) or not _b64(body.get("ct"), 200_000):
                return 400, {"error": "bad-request"}
            expires = now + LINK_MINUTES * 60000
            self.meta["link"] = {"proof": _sha(body["proof"]), "iv": body["iv"], "ct": body["ct"], "expires": expires, "tries": 0}
            return 200, {"ok": True, "expires": expires}

        if route == "keys/put":
            base = body.get("base")
            if not _text(body.get("proof"), 200) or not _b64(body.get("iv"), 64) or not _b64(body.get("ct"), 20_000) \
                    or not isinstance(base, int) or isinstance(base, bool) or base < 0:
                return 400, {"error": "bad-request"}
            had = self.meta.get("keys", {}).get("at", 0)
            if base != had:
                return 409, {"error": "keys-changed", "at": had}
            at = max(int(now), had + 1)
            self.meta["keys"] = {"proof": _sha(body["proof"]), "iv": body["iv"], "ct": body["ct"], "at": at}
            return 200, {"ok": True, "at": at}

        if route.startswith("notify/"):
            return self._notify(route, body, now)

        # reset
        self._erase()
        return 200, {"ok": True}

    def _erase(self):
        self.records.clear()
        for k in ("owner", "link", "epoch", "keys", "format", "subs", "plan", "queue"):
            self.meta.pop(k, None)

    def _notify(self, route, body, now):
        def sealed(r):
            return isinstance(r, dict) and _b64(r.get("iv"), 64) and _b64(r.get("ct"), 4000)

        if route == "notify/key":
            return 200, {"key": STANDIN_KEY}
        if route == "notify/plan":
            items = body.get("items")
            ok = isinstance(items, list) and len(items) <= MAX_REMINDERS and all(
                sealed(r) and _text(r.get("id"), 120) and isinstance(r.get("at"), int) and not isinstance(r.get("at"), bool) and r["at"] > 0
                for r in items
            )
            if not ok:
                return 400, {"error": "bad-request"}
            self.meta["plan"] = [{"id": r["id"], "at": r["at"], "iv": r["iv"], "ct": r["ct"]} for r in items]
            return 200, {"ok": True, "count": len(items)}
        device = body.get("device")
        if not _text(device, 64):
            return 400, {"error": "bad-request"}
        subs = self.meta.setdefault("subs", {})
        if route == "notify/on":
            sub = body.get("sub")
            if not isinstance(sub, dict) or not _text(sub.get("endpoint"), 1000) or not str(sub.get("endpoint")).startswith("https://") \
                    or not _b64(sub.get("p256dh"), 120) or not _b64(sub.get("auth"), 40):
                return 400, {"error": "bad-request"}
            if device not in subs and len(subs) >= MAX_DEVICES:
                return 409, {"error": "too-many"}
            subs[device] = {"endpoint": sub["endpoint"], "p256dh": sub["p256dh"], "auth": sub["auth"], "at": now}
            return 200, {"ok": True}
        if route == "notify/status":
            return 200, {"on": device in subs, "last": None}
        if route == "notify/off":
            subs.pop(device, None)
            return 200, {"ok": True}
        # test
        if device not in subs:
            return 404, {"error": "not-on"}
        if not sealed(body):
            return 400, {"error": "bad-request"}
        queue = self.meta.setdefault("queue", [])
        queue.append({"id": f"test:{int(now)}", "at": int(now), "iv": body["iv"], "ct": body["ct"], "to": device})
        del queue[:-10]
        return 200, {"ok": True}

    def _claim_link(self, proof, now):
        link = self.meta.get("link")
        if not link:
            return 404, {"error": "no-link"}
        if now > link["expires"]:
            self.meta.pop("link", None)
            return 410, {"error": "expired"}
        if not secrets.compare_digest(link["proof"], proof):
            link["tries"] += 1
            if link["tries"] >= LINK_TRIES:
                self.meta.pop("link", None)
            return 403, {"error": "wrong-code", "left": max(0, LINK_TRIES - link["tries"])}
        self.meta.pop("link", None)
        return 200, {"iv": link["iv"], "ct": link["ct"]}
