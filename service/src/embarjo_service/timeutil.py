"""Times are UTC in storage and on the wire (AGENTS.md)."""

from __future__ import annotations

from datetime import UTC, datetime


def to_iso(t: float) -> str:
    """Epoch seconds to ISO 8601 with Z; milliseconds only when not whole (as the mock)."""
    d = datetime.fromtimestamp(t, UTC)
    if d.microsecond:
        return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def from_iso(s: str) -> float:
    """ISO 8601 UTC to epoch seconds. Raises ValueError unless the time is UTC."""
    if not (s.endswith("Z") or s.endswith("+00:00")):
        raise ValueError(f"time {s!r} is not UTC")
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def now_iso() -> str:
    return to_iso(float(int(datetime.now(UTC).timestamp())))
