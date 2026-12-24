"""Import steps (FR-04 to FR-06): group and order each sensor pack's file sequence, check
continuity, quarantine unreadable rows, drop exact repeats at file boundaries, and store
one row per pack reading (FR-05, decision record 0007): packs are never matched here.
Nothing is patched. Mirrors mock/src/ingest.ts; the contract tests keep them aligned.

A pack is identified by the file-name prefix before the sequence number (assumed until
real files arrive, SRD §9).
"""

from __future__ import annotations

import csv
import hashlib
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
from embarjo_helper.naming import measured_name

from .levels import RECORDER_INTERVAL_SECONDS
from .mapping import MappingEntry
from .timeutil import from_iso, to_iso

_FILE = re.compile(r"^([A-Za-z][A-Za-z0-9]*)_(\d+)\.csv$", re.I)
REPEAT_WINDOW = 64


def parse_file_name(name: str) -> tuple[str, int] | None:
    m = _FILE.match(name)
    return (m.group(1).lower(), int(m.group(2))) if m else None


def group_files(paths: list[Path]) -> dict[str, list[Path]]:
    groups: dict[str, list[tuple[int, Path]]] = {}
    for p in paths:
        parsed = parse_file_name(p.name)
        if parsed:
            groups.setdefault(parsed[0], []).append((parsed[1], p))
    return {s: [p for _, p in sorted(v)] for s, v in sorted(groups.items())}


def file_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def trip_files(folder: Path) -> list[Path]:
    return sorted(p for p in folder.iterdir() if p.is_file() and parse_file_name(p.name))


def _text(raw: bytes) -> str:
    return raw.decode("utf-8", errors="replace").rstrip("\r\n")


def _header_names(path: Path) -> list[tuple[str, str]]:
    with path.open("rb") as f:  # the first line only: files may be long
        first = _text(f.readline())
    header = [h.strip() for h in next(csv.reader([first]))]
    return [(h, measured_name(h)) for h in header[3:]]


def trip_shape_problem(paths: list[Path]) -> tuple[str, str] | None:
    """Refusals checked before any row is read (preview, import and build alike): two
    columns with one name (OQ-06), or packs that do not share the same columns (FR-02).
    Any number of packs is accepted (decision record 0007)."""
    columns: dict[str, set[str]] = {}
    for pack, files in group_files(paths).items():
        names: set[str] = set()
        for f in files:
            seen: dict[str, str] = {}
            for h, name in _header_names(f):
                if name in seen:
                    return (
                        "ParameterNameClash",
                        f'{f.name}: columns "{seen[name]}" and "{h}" both become {name}; '
                        "rename one",
                    )
                seen[name] = h
            names |= set(seen)
        columns[pack] = names
    if len(columns) > 1:
        first, *rest = columns
        for pack in rest:
            if columns[pack] != columns[first]:
                only_first = sorted(columns[first] - columns[pack])
                only_this = sorted(columns[pack] - columns[first])
                detail = "; ".join(
                    x
                    for x in (
                        f"{first} has {', '.join(only_first)}" if only_first else "",
                        f"{pack} has {', '.join(only_this)}" if only_this else "",
                    )
                    if x
                )
                return (
                    "PackColumnsDiffer",
                    f"sensor packs {first} and {pack} do not have the same columns ({detail}); "
                    "every pack must carry the same instruments",
                )
    return None


@dataclass
class Pack:
    pack: str
    files: list[dict[str, Any]]
    time: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    numeric: dict[str, np.ndarray]
    text: dict[str, list[str | None]]


@dataclass
class ParsedTrip:
    packs: list[Pack] = field(default_factory=list)
    quarantined: list[dict[str, Any]] = field(default_factory=list)
    dropped: list[dict[str, Any]] = field(default_factory=list)
    boundaries: list[dict[str, Any]] = field(default_factory=list)
    total_rows: int = 0


# Hour 24 is spelled out as refused: newer Pythons read it as the next day's midnight.
_RECORDER_TIME = re.compile(r"\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?Z")


def _time(cell: str) -> float | None:
    """A recorder time: ``YYYY-MM-DDTHH:MM:SS``, an optional fraction, then ``Z``. Nothing
    looser is read as a time: a line taken for a later time than it holds would push the
    good lines after it into quarantine."""
    if not _RECORDER_TIME.fullmatch(cell):
        return None
    try:
        return from_iso(cell)
    except ValueError:
        return None


def parse_pack(
    pack: str, files: list[Path], mapping: dict[str, MappingEntry], trip: ParsedTrip
) -> Pack:
    time: list[float] = []
    lat: list[float] = []
    lon: list[float] = []
    numeric: dict[str, list[float]] = {}
    text: dict[str, list[str | None]] = {}
    info: list[dict[str, Any]] = []
    last_time = -math.inf
    previous_tail: set[str] = set()
    previous_name = ""
    for f in files:
        raw_bytes = f.read_bytes()
        lines = raw_bytes.decode("utf-8", errors="replace").replace("\r\n", "\n").split("\n")
        header = [h.strip() for h in next(csv.reader([lines[0] if lines else ""]))]
        cols: list[tuple[str, bool]] = []
        for h in header[3:]:
            name = measured_name(h)
            kind = mapping[name].kind if name in mapping else "continuous"
            cols.append((name, kind in ("continuous", "circular")))
        for name, is_num in cols:
            if is_num:
                numeric.setdefault(name, [math.nan] * len(time))
            else:
                text.setdefault(name, [None] * len(time))
        rows = 0
        repeats = 0
        tail: list[str] = []
        for i in range(1, len(lines)):
            raw = lines[i]
            if not raw.strip():
                continue
            line = i + 1
            cells = next(csv.reader([raw]))

            def reject(reason: str, line: int = line, name: str = f.name) -> None:
                trip.quarantined.append({"file": name, "line": line, "reason": reason})

            if len(cells) != len(header):
                reject(f"expected {len(header)} fields, found {len(cells)}")
                continue
            t = _time(cells[0])
            if t is None:
                reject(f'time "{cells[0]}" is not a UTC timestamp')
                continue
            if t <= last_time:
                if rows == 0 and raw in previous_tail:
                    trip.dropped.append({"file": f.name, "line": line})
                    repeats += 1
                    continue
                reject(f"time {cells[0]} does not increase")
                continue
            try:
                la, lo = float(cells[1]), float(cells[2])
            except ValueError:
                la = lo = math.nan
            if not (math.isfinite(la) and math.isfinite(lo) and abs(la) <= 90 and abs(lo) <= 180):
                reject("latitude or longitude is not a valid WGS84 position")
                continue
            values: list[float | str | None] = []
            bad: str | None = None
            for k, (_name, is_num) in enumerate(cols):
                cell = cells[k + 3].strip()
                if not is_num:
                    values.append(cell or None)
                elif cell == "":
                    values.append(math.nan)
                else:
                    try:
                        v = float(cell)
                        if not math.isfinite(v):
                            raise ValueError
                    except ValueError:
                        bad = bad or f'{header[k + 3]} value "{cell}" is not a number'
                        v = math.nan
                    values.append(v)
            if bad:
                reject(bad)
                continue
            if rows == 0 and time:
                gap = t - last_time - RECORDER_INTERVAL_SECONDS
                if gap != 0 or repeats > 0:
                    trip.boundaries.append(
                        {
                            "pack": pack,
                            "after_file": previous_name,
                            "before_file": f.name,
                            "kind": "gap" if gap > 0 else "overlap",
                            "seconds": gap if gap > 0 else repeats,
                            "exact_repeats": repeats,
                        }
                    )
            time.append(t)
            lat.append(la)
            lon.append(lo)
            for (name, is_num), value in zip(cols, values, strict=True):
                if is_num:
                    numeric[name].append(float(value) if isinstance(value, float) else math.nan)
                else:
                    text[name].append(value if isinstance(value, str) else None)
            for arr in numeric.values():
                if len(arr) < len(time):
                    arr.append(math.nan)
            for tarr in text.values():
                if len(tarr) < len(time):
                    tarr.append(None)
            last_time = t
            rows += 1
            tail.append(raw)
            if len(tail) > REPEAT_WINDOW:
                tail.pop(0)
        previous_tail = set(tail)
        previous_name = f.name
        info.append({"name": f.name, "hash": hashlib.sha256(raw_bytes).hexdigest(), "rows": rows})
    return Pack(
        pack=pack,
        files=info,
        time=np.asarray(time, dtype=np.float64),
        lat=np.asarray(lat, dtype=np.float64),
        lon=np.asarray(lon, dtype=np.float64),
        numeric={k: np.asarray(v, dtype=np.float64) for k, v in numeric.items()},
        text=text,
    )


def parse_trip(folder: Path, mapping: dict[str, MappingEntry]) -> ParsedTrip:
    trip = ParsedTrip()
    for pack, files in group_files(trip_files(folder)).items():
        p = parse_pack(pack, files, mapping, trip)
        trip.total_rows += len(p.time)
        trip.packs.append(p)
    trip.total_rows += len(trip.quarantined) + len(trip.dropped)
    return trip


@dataclass
class Readings:
    """One row per pack reading, ordered by time then pack (FR-05)."""

    time: np.ndarray
    pack: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    numeric: dict[str, np.ndarray]
    text: dict[str, np.ndarray]
    spans: list[dict[str, Any]]


def combine_packs(packs: list[Pack]) -> Readings:
    """FR-05: every pack's readings in one table keyed by (pack, time); no matching."""
    if not packs:
        raise ValueError("no sensor pack files found")
    spans: list[dict[str, Any]] = [
        {
            "id": p.pack,
            "time_start": to_iso(float(p.time[0])) if len(p.time) else None,
            "time_end": to_iso(float(p.time[-1])) if len(p.time) else None,
            "rows": len(p.time),
        }
        for p in packs
    ]
    time = np.concatenate([p.time for p in packs])
    pack = np.concatenate([np.full(len(p.time), p.pack, dtype=object) for p in packs])
    order = np.lexsort((pack.astype(str), time))
    num_names = sorted({k for p in packs for k in p.numeric})
    txt_names = sorted({k for p in packs for k in p.text})

    def num(name: str) -> np.ndarray:
        parts = [p.numeric.get(name, np.full(len(p.time), np.nan)) for p in packs]
        out: np.ndarray = np.concatenate(parts)[order]
        return out

    def txt(name: str) -> np.ndarray:
        parts = [np.array(p.text.get(name, [None] * len(p.time)), dtype=object) for p in packs]
        out: np.ndarray = np.concatenate(parts)[order]
        return out

    return Readings(
        time=time[order],
        pack=pack[order],
        lat=np.concatenate([p.lat for p in packs])[order],
        lon=np.concatenate([p.lon for p in packs])[order],
        numeric={k: num(k) for k in num_names},
        text={k: txt(k) for k in txt_names},
        spans=spans,
    )


# Quick look (FR-02): what the preview shows, from each file's first and last timed line.

_TAIL_BLOCK = 65536


def _line_time(raw: bytes) -> float | None:
    """The time of a data line, judged by its first field alone; ``None`` if blank or
    not a UTC timestamp. The rest of the line is not examined."""
    line = _text(raw)
    if not line.strip():
        return None
    return _time(next(csv.reader([line]))[0])


def _first_time(path: Path) -> float | None:
    with path.open("rb") as f:
        f.readline()  # header
        for raw in f:
            t = _line_time(raw)
            if t is not None:
                return t
    return None


def _last_time(path: Path) -> float | None:
    """Reads back from the end of the file in blocks, so a long file costs one block."""
    with path.open("rb") as f:
        header_end = len(f.readline())
        pos = f.seek(0, 2)
        rest = b""
        while pos > header_end:
            start = max(header_end, pos - _TAIL_BLOCK)
            f.seek(start)
            lines = (f.read(pos - start) + rest).split(b"\n")
            pos = start
            # The first piece may be the end of a line that starts in an earlier block.
            rest = lines[0] if start > header_end else b""
            for raw in reversed(lines[1:] if start > header_end else lines):
                t = _line_time(raw)
                if t is not None:
                    return t
    return None


def quick_look(paths: list[Path]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Per pack, in id order: files in order, the span from the files' first and last
    timed lines, and a row count estimated from the recorder interval; then the gaps
    and overlaps between one file's last time and the next file's first. No other row
    is read, so quarantined rows and exact repeats are found only by the import."""
    packs: list[dict[str, Any]] = []
    boundaries: list[dict[str, Any]] = []
    for pack, files in group_files(paths).items():
        start = end = None
        rows = 0
        previous: tuple[str, float] | None = None
        for f in files:
            first = _first_time(f)
            last = _last_time(f) if first is not None else None
            if first is None or last is None:
                continue
            if previous is not None:
                gap = first - previous[1] - RECORDER_INTERVAL_SECONDS
                if gap != 0:
                    boundaries.append(
                        {
                            "pack": pack,
                            "after_file": previous[0],
                            "before_file": f.name,
                            "kind": "gap" if gap > 0 else "overlap",
                            "seconds": abs(gap),
                        }
                    )
            start = first if start is None else min(start, first)
            end = last if end is None else max(end, last)
            rows += max(0, math.floor((last - first) / RECORDER_INTERVAL_SECONDS)) + 1
            previous = (f.name, last)
        packs.append(
            {
                "id": pack,
                "files": [f.name for f in files],
                "time_start": to_iso(start) if start is not None else None,
                "time_end": to_iso(end) if end is not None else None,
                "estimated_rows": rows,
            }
        )
    return packs, boundaries


def numeric_columns(paths: list[Path], mapping: dict[str, MappingEntry]) -> int:
    """How many numeric parameters the trip's headers name (for the size estimate)."""
    names = {name for p in paths for _h, name in _header_names(p)}
    return sum(
        1 for n in names if n not in mapping or mapping[n].kind in ("continuous", "circular")
    )
