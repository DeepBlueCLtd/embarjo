"""Spike harness, worker side: the real build worker, given its job as a dict instead of
stdin, its protocol lines collected instead of written to stdout.

SPIKE CODE: not product code.
"""

from __future__ import annotations

import json
import sys
from typing import Any

from embarjo_service import build_worker as bw

Doc = dict[str, Any]


class _Lines:
    def __init__(self) -> None:
        self.lines: list[Doc] = []

    def write(self, s: str) -> None:
        for part in s.splitlines():
            if part.strip():
                self.lines.append(json.loads(part))

    def flush(self) -> None:
        pass


def run(spec_json: str) -> str:
    sink = _Lines()
    bw._OUT = sink  # type: ignore[assignment]
    job = json.loads(spec_json)
    try:
        bw.emit({"result": bw.KINDS[job["kind"]](job)})
    except bw.BuildFailed as e:
        bw.emit({"error": str(e)})
    except Exception as e:
        bw.emit({"error": f"{type(e).__name__}: {e}"})
    return json.dumps(sink.lines)
