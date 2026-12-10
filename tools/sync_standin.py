"""A stand-in for the sync server, so sync can be tried on the laptop without Cloudflare.

It answers the same requests the same way as server/core.js; keep the two in step.
Everything is kept in memory, so restarting serve.py starts the server over.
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
MAX_BODY = 8 * 1024 * 1024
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
            return self._route(route, body, time.time() * 1000)

    def _route(self, route, body, now):
        if route == "link/claim":
            if not _text(body.get("proof"), 200):
                return 400, {"error": "bad-request"}
            return self._claim_link(_sha(body["proof"]), now)
        if route not in ("claim", "pull", "push", "link", "reset"):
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

        if route == "pull":
            since = body.get("since")
            if not isinstance(since, int) or isinstance(since, bool) or since < 0:
                since = 0
            rows = sorted((r for r in self.records.values() if r["seq"] > since), key=lambda r: r["seq"])[: PAGE + 1]
            more = len(rows) > PAGE
            records = rows[:PAGE]
            seq = records[-1]["seq"] if more else max(since, self.seq)
            return 200, {"records": records, "seq": seq, "more": more, "epoch": epoch}

        if route == "push":
            items = body.get("records")
            if not isinstance(items, list) or len(items) > MAX_PUSH or not all(_valid_record(r) for r in items):
                return 400, {"error": "bad-records"}
            for r in items:
                self.seq += 1
                self.records[(r["s"], r["id"])] = {"s": r["s"], "id": r["id"], "iv": r["iv"], "ct": r["ct"], "seq": self.seq}
            return 200, {"seq": self.seq, "epoch": epoch}

        if route == "link":
            if not _text(body.get("proof"), 200) or not _b64(body.get("iv"), 64) or not _b64(body.get("ct"), 200_000):
                return 400, {"error": "bad-request"}
            expires = now + LINK_MINUTES * 60000
            self.meta["link"] = {"proof": _sha(body["proof"]), "iv": body["iv"], "ct": body["ct"], "expires": expires, "tries": 0}
            return 200, {"ok": True, "expires": expires}

        # reset
        self.records.clear()
        for k in ("owner", "link", "epoch"):
            self.meta.pop(k, None)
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
