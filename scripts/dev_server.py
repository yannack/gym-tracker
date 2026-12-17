#!/usr/bin/env python3
"""
Zero-build live development HTTP server for Gym Tracker (src/).
Serves src/ on 0.0.0.0:3090 with strict no-cache headers so browser refreshes
over LAN Wi-Fi or WireGuard reflect edits immediately without build/commit/push.
"""

import argparse
import functools
import http.server
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "src")


class NoCacheRequestHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
    }

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def main() -> None:
    parser = argparse.ArgumentParser(description="Gym Tracker zero-build dev server")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=3090)
    args = parser.parse_args()

    handler = functools.partial(NoCacheRequestHandler, directory=SRC_DIR)
    server = http.server.ThreadingHTTPServer((args.host, args.port), handler)
    print(f"Gym Tracker dev server serving {SRC_DIR} on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
