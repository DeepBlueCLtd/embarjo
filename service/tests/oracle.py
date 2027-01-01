"""A second, deliberately naive calculator of the service's answers.

Written from the system specification (``docs/spec/``) alone, without reading the
service's or the mock's source, and kept that way: it imports nothing from the service and
uses only the standard library. It reads a trip's CSV files and works every answer out by
brute force over all rows (no stored levels, no SQL, no Arrow, no pandas), so a mistake
has to be made twice, in two different ways, to go unnoticed. Rule IDs cite the
specification.

Times are whole milliseconds since 1970-01-01 UTC, so no answer depends on float rounding
of a time.

The example models are worked out from their model documents (``docs/models/``), which are
their definitions, never from the model scripts.
"""

from __future__ import annotations

import calendar
import hashlib
import itertools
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


def operand(row: Row, x: Any) -> Value:
    """A literal, a parameter, or arithmetic on them (CQL2 ``+ - * /``).

    FB-40: numbers only; a missing operand gives no value, and so does dividing by zero.
    """
    if not isinstance(x, dict):
        return _literal(x)
    if "property" in x:
        return row_value(row, x["property"])
    a, b = (operand(row, arg) for arg in x["args"])
    if not isinstance(a, float) or not isinstance(b, float):
        return None
    if x["op"] == "/":
        return a / b if b != 0 else None
    out = {"+": a + b, "-": a - b, "*": a * b}[x["op"]]
    return out if math.isfinite(out) else None


def _on_segment(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> bool:
    cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    if abs(cross) > 1e-12:
        return False
    return min(a[0], b[0]) <= p[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= p[1] <= max(a[1], b[1])


def in_ring(p: tuple[float, float], ring: list[list[float]]) -> bool:
    """Inside or on the edge of a closed ring: crossings of a ray to the east, counted."""
    inside = False
    for q, r in itertools.pairwise(ring):
        a, b = (q[0], q[1]), (r[0], r[1])
        if _on_segment(p, a, b):
            return True
        if (a[1] > p[1]) != (b[1] > p[1]):
            x = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
            if x > p[0]:
                inside = not inside
    return inside


def point_in(lon: float, lat: float, shape: dict[str, Any]) -> bool:
    """``s_intersects`` of a point with a box or a polygon; an edge counts as inside, as
    "intersects" means in OGC Simple Features. Coordinates are taken as plain numbers."""
    if "bbox" in shape:
        w, s, e, n = shape["bbox"]
        return bool(w <= lon <= e and s <= lat <= n)
    rings = shape["coordinates"]
    if not in_ring((lon, lat), rings[0]):
        return False
    return not any(
        in_ring((lon, lat), hole) and not _on_ring((lon, lat), hole) for hole in rings[1:]
    )


def _on_ring(p: tuple[float, float], ring: list[list[float]]) -> bool:
    return any(_on_segment(p, (q[0], q[1]), (r[0], r[1])) for q, r in itertools.pairwise(ring))


def _literal(x: Any) -> Value:
    return x if isinstance(x, str) or x is None else float(x)


def matches(row: Row, f: dict[str, Any]) -> bool | None:
    """The filter's value on one row."""
    op, args = f["op"], f["args"]
    if op == "and":
        return _and([matches(row, a) for a in args])
    if op == "or":
        inverse = _and([_not(matches(row, a)) for a in args])
        return _not(inverse)
    if op == "not":
        return _not(matches(row, args[0]))
    if op == "s_intersects":
        return point_in(row.lon, row.lat, args[1])
    v = operand(row, args[0])
    if op == "isNull":
        return v is None
    if op == "like":
        if v is None:
            return None
        return isinstance(v, str) and isinstance(args[1], str) and _like(v, args[1])
    if op == "between":
        lo, hi = operand(row, args[1]), operand(row, args[2])
        return _and([_compare(">=", v, lo), _compare("<=", v, hi)])
    if op == "in":
        if v is None:
            return None
        return any(isinstance(x, str) == isinstance(v, str) and _literal(x) == v for x in args[1])
    return _compare(op, v, operand(row, args[1]))


def _not(p: bool | None) -> bool | None:
    return None if p is None else not p


# --- identity and preview (IMP-03, IMP-20) -------------------------------------------------


def trip_files(folder: Path) -> dict[str, list[Path]]:
    """IMP-01, IMP-02: each pack's files in sequence order, packs in id order."""
    groups: dict[str, list[tuple[int, Path]]] = {}
    for path in folder.iterdir():
        m = _NAME.match(path.name)
        if m and path.is_file():
            groups.setdefault(m.group(1).lower(), []).append((int(m.group(2)), path))
    return {pack: [p for _, p in sorted(groups[pack])] for pack in sorted(groups)}


def file_hashes(folder: Path) -> list[str]:
    """IMP-03: the SHA-256 of each trip file's bytes, sorted (the dataset key)."""
    files = [p for group in trip_files(folder).values() for p in group]
    return sorted(hashlib.sha256(p.read_bytes()).hexdigest() for p in files)


def dataset_id(folder: Path) -> str:
    """IMP-03."""
    joined = "\n".join(file_hashes(folder)).encode()
    return "ds-" + hashlib.sha256(joined).hexdigest()[:16]


def quick_look(folder: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """IMP-20: packs and boundaries from each file's first and last timed line, found here
    by reading every line."""
    packs, boundaries = [], []
    for pack, files in trip_files(folder).items():
        spans: list[tuple[str, int, int]] = []
        for path in files:
            lines = [ln.rstrip("\r") for ln in path.read_bytes().decode("utf-8").split("\n")]
            body = [ln for ln in lines if ln.strip()][1:]
            times = [t for t in (parse_time(split_fields(ln)[0]) for ln in body) if t is not None]
            if times:
                spans.append((path.name, times[0], times[-1]))
        for (before, _, last), (name, first, _) in itertools.pairwise(spans):
            gap = first - last - INTERVAL_MS
            if gap:
                boundaries.append(
                    {
                        "pack": pack,
                        "after_file": before,
                        "before_file": name,
                        "kind": "gap" if gap > 0 else "overlap",
                        "seconds": abs(gap) / 1000,
                    }
                )
        packs.append(
            {
                "id": pack,
                "files": [p.name for p in files],
                "time_start": min((a for _, a, _ in spans), default=None),
                "time_end": max((b for _, _, b in spans), default=None),
                "estimated_rows": sum(max(0, (b - a) // INTERVAL_MS) + 1 for _, a, b in spans),
            }
        )
    return packs, boundaries


# --- climatology (REF-06, MOD-20) ----------------------------------------------------------


#: REF-06: the synthetic climatology's depth levels, in metres below the surface.
SYNTHETIC_LEVELS = [0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500]


def level_for(levels: list[int], depth: object) -> int | None:
    """REF-21, read literally: no level for a missing depth or one below the deepest;
    otherwise the nearest, and of two equally near the deeper."""
    if not isinstance(depth, int | float) or math.isnan(depth) or depth > levels[-1]:
        return None
    best = levels[0]
    for level in levels[1:]:
        if abs(level - depth) <= abs(best - depth):
            best = level
    return best


def synthetic_climatology(
    variable: str, lat: float, lon: float, time: int, depth: object = 0
) -> float | None:
    """REF-06, read literally: the cell centre is ``floor + 0.5`` on each axis, so a position
    exactly on a cell edge takes the larger cell, the month is the UTC calendar month, and
    the value is that of the level for the depth (none where there is no level, or below
    100 m in a cell centred north of 60°)."""
    level = level_for(SYNTHETIC_LEVELS, depth)
    surface = _synthetic_surface(variable, lat, lon, time)
    if level is None or surface is None:
        return None
    if math.floor(lat) + 0.5 > 60 and level > 100:
        return None
    if variable == "temperature":
        v = 4 + (surface - 4) * math.exp(-level / 200)
    else:
        v = surface + 0.3 * (1 - math.exp(-level / 300))
    return math.floor(1000 * v + 0.5) / 1000


def _synthetic_surface(variable: str, lat: float, lon: float, time: int) -> float | None:
    yc, xc = math.floor(lat) + 0.5, math.floor(lon) + 0.5
    month = _civil_month(time // 86_400_000)
    s = math.cos(2 * math.pi * (month - 8) / 12) * (1 if lat >= 0 else -1)
    if variable == "temperature":
        v = max(-1.8, 28 - 0.3 * abs(yc) + 2.5 * s + 0.4 * math.sin(math.pi * xc / 60))
    elif variable == "salinity":
        v = 34.5 + 0.6 * math.cos(math.pi * yc / 90) + 0.1 * s
    else:
        return None
    return math.floor(1000 * v + 0.5) / 1000


def _civil_month(days: int) -> int:
    """Month of the day ``days`` after 1970-01-01, by counting through the calendar."""
    year = 1970
    while True:
        length = 366 if calendar.isleap(year) else 365
        if days < length:
            break
        days -= length
        year += 1
    for month in range(1, 13):
        length = calendar.monthrange(year, month)[1]
        if days < length:
            return month
        days -= length
    raise AssertionError


# --- alignment (MOD-24) ---------------------------------------------------------------------


def nearest_reading(t: int, times: list[int], tolerance_ms: int) -> int | None:
    """Index of the reading nearest ``t`` within the tolerance; the earlier of two equally
    near. Every reading is tried."""
    best: int | None = None
    for i, x in enumerate(times):
        d = abs(x - t)
        if d <= tolerance_ms and (best is None or d < abs(times[best] - t)):
            best = i
    return best


# --- the example models, from their documents ----------------------------------------------


def surface_temp(temperature: Value, pressure: Value) -> float | None:
    """docs/models/surface_temp.md, Method: S = T + A (1 - exp(-(p / k) / H))."""
    if not isinstance(temperature, float) or not isinstance(pressure, float):
        return None
    return temperature + 3.0 * (1 - math.exp(-(pressure / 1.0094) / 80.0))


@dataclass
class Front:
    start: int
    end: int
    peak: float
    positions: list[tuple[float, float]]


def front_detector(
    readings: list[tuple[int, float | None, float, float]],
) -> tuple[list[float | None], list[Front]]:
    """docs/models/front_detector.md, Method steps 1 to 7, for one pack's readings
    ``(time ms, surface-equivalent temperature, lat, lon)`` in time order."""
    window: list[tuple[int, float]] = []
    gradients: list[float | None] = []
    fronts: list[Front] = []
    current: Front | None = None
    for t, v, lat, lon in readings:
        if v is None:
            gradients.append(None)
            continue
        window = [(wt, wv) for wt, wv in window if wt >= t - 300_000]
        d = 0.0
        if window:
            t0, v0 = window[0]
            d = v - v0
            gradients.append(d / max((t - t0) / 1000, 1.0) * 60)
        else:
            gradients.append(None)
        window.append((t, v))
        c = t - 150_000
        if abs(d) > 0.6:
            if current is None:
                current = Front(c, c, d, [])
            current.end = c
            current.positions.append((lat, lon))
            if abs(d) > abs(current.peak):
                current.peak = d
        elif current is not None and c - current.end > 120_000:
            fronts.append(current)
            current = None
    if current is not None:
        fronts.append(current)
    return gradients, fronts


# --- annotations (ANN-08) -------------------------------------------------------------------


def centroid(geometry: dict[str, Any] | None) -> tuple[float, float] | None:
    """ANN-08: the mean of every point the geometry lists."""
    if geometry is None:
        return None
    points: list[tuple[float, float]] = []

    def walk(x: Any) -> None:
        if x and isinstance(x[0], int | float):
            points.append((float(x[0]), float(x[1])))
        else:
            for part in x:
                walk(part)

    walk(geometry["coordinates"])
    n = len(points)
    return math.fsum(p[0] for p in points) / n, math.fsum(p[1] for p in points) / n


def _instant(x: Any, a: dict[str, Any]) -> int | None:
    if isinstance(x, dict) and "property" in x:
        text = a[x["property"]]
        return None if text is None else parse_time(text)
    return parse_time(x["timestamp"] if isinstance(x, dict) else x)


def _span(x: Any, a: dict[str, Any]) -> tuple[int, int] | None:
    ends = x["interval"] if isinstance(x, dict) and "interval" in x else [x, x]
    lo, hi = _instant(ends[0], a), _instant(ends[1], a)
    return None if lo is None or hi is None else (lo, hi)


def annotation_matches(
    a: dict[str, Any], geometry: dict[str, Any] | None, f: dict[str, Any]
) -> bool | None:
    """A filter's value on one annotation's properties ``a``: comparisons of its times,
    whether its time range meets, precedes or follows another, and whether its centroid
    lies in an area. True, False or None for unknown, as for rows."""
    op, args = f["op"], f["args"]
    if op == "and":
        return _and([annotation_matches(a, geometry, x) for x in args])
    if op == "or":
        return _not(_and([_not(annotation_matches(a, geometry, x)) for x in args]))
    if op == "not":
        return _not(annotation_matches(a, geometry, args[0]))
    if op == "s_intersects":
        c = centroid(geometry)
        return False if c is None else point_in(c[0], c[1], args[1])
    if op == "isNull":
        return a[args[0]["property"]] is None
    if op in ("t_intersects", "t_before", "t_after"):
        x, y = _span(args[0], a), _span(args[1], a)
        if x is None or y is None:
            return None
        return {
            "t_intersects": x[0] <= y[1] and y[0] <= x[1],
            "t_before": x[1] < y[0],
            "t_after": x[0] > y[1],
        }[op]
    left, right = _instant(args[0], a), _instant(args[1], a)
    if left is None or right is None:
        return None
    return _compare(op, float(left), float(right))
