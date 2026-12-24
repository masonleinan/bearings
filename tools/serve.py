"""Local development server for Bearings.

Serves the app folder on http://127.0.0.1:<port> with correct content types
(Windows can map .js to text/plain, which breaks ES modules) and no caching,
so a change shows up once the page's worker has fetched it: reload twice.

It also answers /sync/ with a stand-in for the sync server (sync_standin.py), so sync
can be tried between http://localhost:<port> and http://127.0.0.1:<port>, which the
browser keeps apart like two devices.

Usage: python bearings/tools/serve.py [port]
"""

import http.server
import json
import os
import sys

import shell
from sync_standin import SyncStandIn

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SYNC = SyncStandIn()


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".svg": "image/svg+xml",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] != "/sw.js":
            super().do_GET()
            return
        # With the number that fits the files as they are now, so a change shows up without running shell.py.
        data = shell.SUM.sub(f"const SUM = '{shell.total(ROOT)}';", shell.read(ROOT), count=1).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if not self.path.startswith("/sync/"):
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        status, answer = SYNC.handle(self.path[len("/sync/"):].split("?")[0].rstrip("/"), self.rfile.read(length))
        data = json.dumps(answer).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"Bearings running at http://127.0.0.1:{PORT}/", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
