"""Parameter mapping (FR-17; mirrors contracts/src/mapping.ts)."""

from __future__ import annotations

import csv
import hashlib
import io
import re
from dataclasses import dataclass

from embarjo_helper.naming import normalise_name

HEADER = [
    "parameter",
    "display_name",
    "unit",
    "kind",
    "climatology_variable",
    "unit_conversion",
    "definition",
]
KINDS = ("continuous", "circular", "categorical", "text")
_CONVERSION = re.compile(r"^\s*-?\d+(\.\d+)?\s*\*\s*x\s*([+-]\s*\d+(\.\d+)?)?\s*$")


@dataclass(frozen=True)
class MappingEntry:
    parameter: str
    display_name: str
    unit: str
    kind: str
    climatology_variable: str
    unit_conversion: str
    definition: str


def parse_mapping(text: str) -> tuple[dict[str, MappingEntry], list[dict[str, object]]]:
    """Entries by parameter, and errors as ``{line, reason}`` (1-based, header is line 1)."""
    rows = list(csv.reader(io.StringIO(text.replace("\r\n", "\n"))))
    errors: list[dict[str, object]] = []
    if not rows or [h.strip() for h in rows[0]] != HEADER:
        return {}, [{"line": 1, "reason": f"header must be {','.join(HEADER)}"}]
    out: dict[str, MappingEntry] = {}
    for i, row in enumerate(rows[1:], start=2):
        if not row or all(not c.strip() for c in row):
            continue
        if len(row) != len(HEADER):
            errors.append({"line": i, "reason": f"expected {len(HEADER)} fields, found {len(row)}"})
            continue
        e = MappingEntry(*[c.strip() for c in row])
        if e.kind not in KINDS:
            errors.append(
                {"line": i, "reason": f"kind {e.kind!r} is not one of {', '.join(KINDS)}"}
            )
        elif normalise_name(e.parameter) != e.parameter:
            errors.append(
                {"line": i, "reason": f"parameter {e.parameter!r} breaks the naming rule"}
            )
        elif e.parameter in out:
            errors.append({"line": i, "reason": f"parameter {e.parameter} is listed twice"})
        elif e.kind in ("continuous", "circular") and not e.unit:
            errors.append({"line": i, "reason": f"{e.parameter} needs a unit"})
        elif e.unit_conversion and not _CONVERSION.match(e.unit_conversion):
            errors.append({"line": i, "reason": "unit_conversion must look like a*x+b"})
        else:
            out[e.parameter] = e
    return out, errors


def mapping_version(text: str) -> str:
    return "map-" + hashlib.sha256(text.encode()).hexdigest()[:12]
