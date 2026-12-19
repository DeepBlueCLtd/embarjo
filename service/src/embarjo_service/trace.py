"""The trace event stream of the verification extension (FR-58, contract §9).

One ordered list of events for everything the service does that a viewer may want to
follow: each request and its response, each job state change, and each line on the pipe
between the service and the build worker. It exists only when the service was started
with the verification setting; otherwise nothing is recorded.

Events are summaries (sizes and statistics, never whole result sets) and the list is a
ring: the oldest events are dropped once ``CAPACITY`` is reached, and a reader that fell
behind is told how many it missed.
"""

from __future__ import annotations

import asyncio
import contextlib
import threading
import time
from typing import Any

from .timeutil import to_iso

Doc = dict[str, Any]

#: Events kept; a reader further behind than this is told how many it missed.
CAPACITY = 5000
#: Most events returned by one read.
PAGE = 1000
#: Longest a read may wait for a new event, in seconds.
MAX_WAIT = 25.0
#: Request and response bodies longer than this are left out of ``http`` events.
BODY_LIMIT = 16_384


class Trace:
    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.events: list[Doc] = []
        self.seq = 0
        self._lock = threading.Lock()
        self._waiters: list[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = []

    def add(self, source: str, kind: str, **data: Any) -> None:
        """Record one event. Safe from any thread; does nothing when tracing is off."""
        if not self.enabled:
            return
        with self._lock:
            self.seq += 1
            self.events.append(
                {
                    "seq": self.seq,
                    "time": to_iso(round(time.time(), 3)),
                    "source": source,
                    "kind": kind,
                    **data,
                }
            )
            if len(self.events) > CAPACITY:
                del self.events[: len(self.events) - CAPACITY]
            waiters, self._waiters = self._waiters, []
        for loop, event in waiters:
            if not loop.is_closed():
                loop.call_soon_threadsafe(event.set)

    def since(self, seq: int, limit: int = PAGE) -> Doc:
        """Events after ``seq``, oldest first: ``events``, ``next`` (pass it as the next
        ``since``) and ``dropped`` (events after ``seq`` that are no longer kept). A ``seq``
        beyond the newest event counts as 0."""
        with self._lock:
            if seq > self.seq or seq < 0:
                seq = 0  # a reader from an earlier run of the service starts again
            first = self.events[0]["seq"] if self.events else self.seq + 1
            page = [e for e in self.events if e["seq"] > seq][:limit]
            return {
                "events": page,
                "next": page[-1]["seq"] if page else seq,
                "dropped": max(0, first - 1 - seq),
            }

    async def read(self, seq: int, wait: float, limit: int = PAGE) -> Doc:
        """``since``, waiting up to ``wait`` seconds for a first event when there is none."""
        if seq > self.seq or seq < 0:
            seq = 0
        out = self.since(seq, limit)
        if out["events"] or wait <= 0:
            return out
        event = asyncio.Event()
        with self._lock:
            if seq == self.seq:
                self._waiters.append((asyncio.get_running_loop(), event))
            else:
                event.set()
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(event.wait(), min(wait, MAX_WAIT))
        return self.since(seq, limit)


def body_text(raw: bytes, content_type: str) -> str | None:
    """A JSON or text body short enough to show, else None (the size is still reported)."""
    kind = content_type.split(";")[0].strip().lower()
    if len(raw) > BODY_LIMIT or not (kind.endswith("json") or kind.startswith("text/")):
        return None
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return None
