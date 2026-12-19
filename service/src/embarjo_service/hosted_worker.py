"""The build worker inside a host without processes (decision record 0008): the job
arrives as text instead of on stdin, and each JSON line goes to a callable instead of
stdout. Everything else is the build worker itself.

Like ``hosted.py`` this imports nothing of the browser, so it runs under CPython too.
"""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request
import urllib.response
from collections.abc import Callable
from email.message import Message
from typing import TextIO, cast

from . import build_worker


class _Lines(io.TextIOBase):
    def __init__(self, emit: Callable[[str], None]) -> None:
        self._emit = emit

    def write(self, text: str) -> int:
        for line in text.splitlines():
            if line.strip():
                self._emit(line)
        return len(text)


def run(spec: str, emit: Callable[[str], None]) -> None:
    """Run one job to its ``result`` or ``error`` line. Blocks until the job ends."""
    build_worker._OUT = cast(TextIO, _Lines(emit))
    build_worker.run_job(json.loads(spec))


def route_http(fetch: Callable[[str], tuple[int, str]]) -> None:
    """Send this interpreter's HTTP reads (FR-27: climatology from the service) through
    ``fetch(url) -> (status, body)``, which must block until it has the answer. The build
    worker's own code is unchanged: it still opens a URL."""

    class Bridge(urllib.request.BaseHandler):
        handler_order = 100

        def http_open(self, req: urllib.request.Request) -> urllib.response.addinfourl:
            status, body = fetch(req.full_url)
            data = io.BytesIO(body.encode("utf-8"))
            if status >= 400:
                raise urllib.error.HTTPError(req.full_url, status, "error", Message(), data)
            answer = urllib.response.addinfourl(data, Message(), req.full_url, status)
            answer.msg = "OK"  # type: ignore[attr-defined]
            return answer

    urllib.request.install_opener(urllib.request.build_opener(Bridge))
