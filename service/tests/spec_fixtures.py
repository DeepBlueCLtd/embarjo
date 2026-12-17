"""Loads the system specification's language-neutral fixtures (docs/spec/<slice>/fixtures/)
for the service's conformance tests. Every case must match today's behaviour, including
those marked incidental or open, so the specification cannot drift from the service."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import pytest

SPEC = Path(__file__).resolve().parents[2] / "docs/spec"


def rounded(x: Any) -> Any:
    """Every number rounded to 9 decimal places, as the fixtures compare (conventions.md)."""
    if isinstance(x, bool) or x is None or isinstance(x, str):
        return x
    if isinstance(x, int | float):
        return round(float(x), 9) + 0.0 if math.isfinite(x) else x
    if isinstance(x, list | tuple):
        return [rounded(v) for v in x]
    if isinstance(x, dict):
        return {k: rounded(v) for k, v in x.items()}
    return x


def cases(slice_: str, operation: str, diverges: dict[str, str] | None = None) -> list[Any]:
    """One pytest parameter per case of the slice's fixture file for ``operation``.

    ``diverges`` names cases where the service and the mock disagree today, each with the
    open question that records it. They are strict expected failures: once the service
    agrees, the test fails until the entry is removed.
    """
    diverges = diverges or {}
    for path in sorted((SPEC / slice_ / "fixtures").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["operation"] == operation:
            return [
                pytest.param(
                    c,
                    id=c["id"],
                    marks=[pytest.mark.xfail(strict=True, reason=diverges[c["id"]])]
                    if c["id"] in diverges
                    else [],
                )
                for c in data["cases"]
            ]
    raise AssertionError(f"no fixtures for {slice_}/{operation}")
