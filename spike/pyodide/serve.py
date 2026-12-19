"""Static server with cross-origin isolation headers, for the spike page (SPIKE CODE)."""

from __future__ import annotations

import functools
import http.server
import sys


ISOLATE = "--no-isolation" not in sys.argv


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        if ISOLATE:
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    root, port = sys.argv[1], int(sys.argv[2])
    http.server.ThreadingHTTPServer(
        ("127.0.0.1", port), functools.partial(Handler, directory=root)
    ).serve_forever()
