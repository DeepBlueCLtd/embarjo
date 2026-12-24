"""A second, deliberately naive calculator of the service's answers.

Written from the system specification (``docs/spec/``) alone, without reading the
service's or the mock's source, and kept that way: it imports nothing from the service and
uses only the standard library. It reads a trip's CSV files and works every answer out by
brute force over all rows (no stored levels, no SQL, no Arrow, no pandas), so a mistake
has to be made twice, in two different ways, to go unnoticed. Rule IDs cite the
specification.

Times are whole milliseconds since 1970-01-01 UTC, so no answer depends on float rounding
of a time.
"""

from __future__ import annotations

import calendar
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

Value = float | str | None
LEVELS = {
    "observations-10s": 10,
    "observations-1m": 60,
    "observations-10m": 600,
    "observations-1h": 3600,
}
INTERVAL_MS = 1000

_TIME = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$")
_NAME = re.compile(r"^([A-Za-z][A-Za-z0-9]*)_(\d+)\.csv$", re.IGNORECASE)
_PLAIN = {"ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "đ": "d", "ð": "d", "þ": "th", "ł": "l"}
_PLAIN["\u0131"] = "i"  # dotless i


def parse_time(text: str) -> int | None:
    """IMP-06 step 2: ``YYYY-MM-DDTHH:MM:SS`` with an optional fraction, then ``Z``."""
    m = _TIME.match(text)
    if not m:
        return None
    y, mo, d, h, mi, s = (int(m.group(i)) for i in range(1, 7))
    if not (1 <= mo <= 12 and 1 <= d <= calendar.monthrange(y, mo)[1]):
        return None
    if h > 23 or mi > 59 or s > 59:
        return None
    frac = (m.group(7) or "") + "000"
    return calendar.timegm((y, mo, d, h, mi, s)) * 1000 + int(frac[:3])


def normalise_name(text: str) -> str:
    """API-12."""
    out = []
    for ch in unicodedata.normalize("NFKD", text.lower()):
        if unicodedata.combining(ch):
            continue
        out.append(_PLAIN.get(ch, ch))
    return re.sub(r"[^a-z0-9]+", "_", "".join(out)).strip("_")


def split_fields(line: str) -> list[str]:
    """IMP-04: commas separate; a quoted field may hold commas; ``""`` is one quote."""
    fields: list[str] = []
    cur: list[str] = []
    quoted = False
    i = 0
    while i < len(line):
        ch = line[i]
        if quoted:
            if ch == '"' and line[i + 1 : i + 2] == '"':
                cur.append('"')
                i += 1
            elif ch == '"':
                quoted = False
            else:
                cur.append(ch)
        elif ch == '"':
            quoted = True
        elif ch == ",":
            fields.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
        i += 1
    fields.append("".join(cur))
    return fields


def _number(text: str) -> float | None:
    try:
        v = float(text)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


@dataclass
class Row:
    pack: str
    time: int
    lat: float
    lon: float
    values: dict[str, Value]


@dataclass
class Trip:
    rows: list[Row] = field(default_factory=list)
    """Every pack's accepted rows, ordered by time then pack id (IMP-11)."""
    packs: list[str] = field(default_factory=list)
    parameters: list[str] = field(default_factory=list)
    quarantined: set[tuple[str, int]] = field(default_factory=set)
    dropped: set[tuple[str, int]] = field(default_factory=set)
    file_rows: dict[str, int] = field(default_factory=dict)
    boundaries: list[dict[str, Any]] = field(default_factory=list)


def read_mapping(path: Path) -> dict[str, str]:
    """Parameter → kind, from the mapping file's ``parameter`` and ``kind`` columns."""
    lines = path.read_text(encoding="utf-8").splitlines()
    head = split_fields(lines[0])
    p, k = head.index("parameter"), head.index("kind")
    return {f[p]: f[k] for f in map(split_fields, lines[1:]) if len(f) > max(p, k)}


def read_trip(folder: Path, kinds: dict[str, str]) -> Trip:
    """IMP-01 to IMP-11, the long way round."""
    groups: dict[str, list[tuple[int, Path]]] = {}
    for path in folder.iterdir():
        m = _NAME.match(path.name)
        if m and path.is_file():
            groups.setdefault(m.group(1).lower(), []).append((int(m.group(2)), path))
    trip = Trip(packs=sorted(groups))
    for pack in trip.packs:
        previous_time: int | None = None
        previous_lines: list[str] = []
        previous_name = ""
        for _, path in sorted(groups[pack]):
            lines = path.read_bytes().decode("utf-8").split("\n")
            lines = [ln[:-1] if ln.endswith("\r") else ln for ln in lines]
            header: list[str] | None = None
            accepted_lines: list[str] = []
            repeats = 0
            for number, line in enumerate(lines, start=1):
                if not line.strip():
                    continue
                if header is None:
                    header = split_fields(line)
                    names = [normalise_name(h.strip()) for h in header[3:]]
                    for n in names:
                        if n not in trip.parameters:
                            trip.parameters.append(n)
                    continue
                where = (path.name, number)
                f = split_fields(line)
                if len(f) != len(header):
                    trip.quarantined.add(where)
                    continue
                t = parse_time(f[0])
                if t is None:
                    trip.quarantined.add(where)
                    continue
                if previous_time is not None and t <= previous_time:
                    if not accepted_lines and line in previous_lines[-64:]:
                        trip.dropped.add(where)
                        repeats += 1
                    else:
                        trip.quarantined.add(where)
                    continue
                lat, lon = _number(f[1].strip()), _number(f[2].strip())
                if lat is None or lon is None or abs(lat) > 90 or abs(lon) > 180:
                    trip.quarantined.add(where)
                    continue
                values: dict[str, Value] = {}
                bad = False
                for name, raw in zip(names, f[3:], strict=True):
                    cell = raw.strip()
                    if kinds.get(name, "continuous") in ("categorical", "text"):
                        values[name] = cell or None
                    elif not cell:
                        values[name] = None
                    else:
                        v = _number(cell)
                        if v is None:
                            bad = True
                            break
                        values[name] = v
                if bad:
                    trip.quarantined.add(where)
                    continue
                if not accepted_lines and previous_name:
                    assert previous_time is not None
                    gap = t - previous_time - INTERVAL_MS
                    if gap != 0 or repeats:
                        trip.boundaries.append(
                            {
                                "pack": pack,
                                "previous": previous_name,
                                "file": path.name,
                                "kind": "gap" if gap > 0 else "overlap",
                                "seconds": gap / 1000 if gap > 0 else repeats,
                                "exact_repeats": repeats,
                            }
                        )
                accepted_lines.append(line)
                previous_time = t
                trip.rows.append(Row(pack, t, lat, lon, values))
            trip.file_rows[path.name] = len(accepted_lines)
            previous_lines, previous_name = accepted_lines, path.name
    trip.rows.sort(key=lambda r: (r.time, r.pack))
    return trip


# --- overview levels (LVL-02 to LVL-06) ---------------------------------------------------


def circular(degrees: list[float]) -> tuple[float | None, float | None]:
    """LVL-05: mean in [0, 360) and spread, both to 6 decimals."""
    if not degrees:
        return None, None
    s = math.fsum(math.sin(math.radians(d)) for d in degrees)
    c = math.fsum(math.cos(math.radians(d)) for d in degrees)
    mean = round(math.degrees(math.atan2(s, c)), 6) % 360
    return mean, round(1 - math.hypot(s, c) / len(degrees), 6)


def mode_counts(values: list[str]) -> tuple[str | None, dict[str, int]]:
    """LVL-06: ties go to the value that sorts first by character code."""
    counts = Counter(v for v in values if v != "")
    if not counts:
        return None, {}
    top = max(counts.values())
    return min(v for v, n in counts.items() if n == top), dict(counts)


@dataclass
class Bucket:
    start: int
    pack: str
    seconds: int
    n: int
    lat: float
    lon: float
    stats: dict[str, Any]
    rows: list[Row]


def build_level(rows: list[Row], seconds: int, kinds: dict[str, str]) -> list[Bucket]:
    """One bucket per pack per ``floor(t / s) * s`` that holds a row; start, then pack."""
    groups: dict[tuple[int, str], list[Row]] = {}
    names: list[str] = []
    for r in rows:
        groups.setdefault((r.time // (seconds * 1000) * seconds * 1000, r.pack), []).append(r)
        names.extend(n for n in r.values if n not in names)
    out = []
    for (start, pack), members in sorted(groups.items()):
        stats: dict[str, Any] = {}
        for name in names:
            present = [r.values.get(name) for r in members]
            kind = kinds.get(name, "continuous")
            if kind in ("categorical", "text"):
                mode, counts = mode_counts([v for v in present if isinstance(v, str)])
                stats[f"{name}_mode"], stats[f"{name}_counts"] = mode, counts
                continue
            nums = [v for v in present if isinstance(v, float) and math.isfinite(v)]
            if kind == "circular":
                stats[f"{name}_cmean"], stats[f"{name}_cspread"] = circular(nums)
            else:
                stats[f"{name}_min"] = min(nums) if nums else None
                stats[f"{name}_max"] = max(nums) if nums else None
                stats[f"{name}_mean"] = math.fsum(nums) / len(nums) if nums else None
        lon = math.degrees(
            math.atan2(
                math.fsum(math.sin(math.radians(r.lon)) for r in members),
                math.fsum(math.cos(math.radians(r.lon)) for r in members),
            )
        )
        lat = math.fsum(r.lat for r in members) / len(members)
        out.append(Bucket(start, pack, seconds, len(members), lat, lon, stats, members))
    return out


# --- filters on rows (FB-31 to FB-37): True, False or None for unknown -------------------


def _like(value: str, pattern: str) -> bool:
    """FB-33: ``%`` any run, ``_`` one character, whole value, case-sensitive."""
    memo: dict[tuple[int, int], bool] = {}

    def go(i: int, j: int) -> bool:
        if (i, j) not in memo:
            if j == len(pattern):
                memo[i, j] = i == len(value)
            elif pattern[j] == "%":
                memo[i, j] = go(i, j + 1) or (i < len(value) and go(i + 1, j))
            else:
                ok = i < len(value) and pattern[j] in ("_", value[i])
                memo[i, j] = ok and go(i + 1, j + 1)
        return memo[i, j]

    return go(0, 0)


def _compare(op: str, v: Value, x: Value) -> bool | None:
    if v is None or x is None:
        return None
    if isinstance(v, str) != isinstance(x, str):
        return False
    if op == "=":
        return v == x
    if op == "<>":
        return v != x
    assert not isinstance(v, str) and not isinstance(x, str)
    return {"<": v < x, "<=": v <= x, ">": v > x, ">=": v >= x}[op]


def _and(parts: list[bool | None]) -> bool | None:
    if any(p is False for p in parts):
        return False
    return None if any(p is None for p in parts) else True


def row_value(row: Row, name: str) -> Value:
    if name == "pack":
        return row.pack
    v = row.values.get(name)
    return None if isinstance(v, float) and math.isnan(v) else v


def _literal(x: Any) -> Value:
    return x if isinstance(x, str) or x is None else float(x)


def matches(row: Row, f: dict[str, Any]) -> bool | None:
    """The filter's value on one row. Arithmetic and spatial operators are not covered."""
    op, args = f["op"], f["args"]
    if op == "and":
        return _and([matches(row, a) for a in args])
    if op == "or":
        inverse = _and([_not(matches(row, a)) for a in args])
        return _not(inverse)
    if op == "not":
        return _not(matches(row, args[0]))
    v = row_value(row, args[0]["property"])
    if op == "isNull":
        return v is None
    if op == "like":
        if v is None:
            return None
        return isinstance(v, str) and isinstance(args[1], str) and _like(v, args[1])
    if op == "between":
        return _and([_compare(">=", v, _literal(args[1])), _compare("<=", v, _literal(args[2]))])
    if op == "in":
        if v is None:
            return None
        return any(isinstance(x, str) == isinstance(v, str) and _literal(x) == v for x in args[1])
    return _compare(op, v, _literal(args[1]))


def _not(p: bool | None) -> bool | None:
    return None if p is None else not p
