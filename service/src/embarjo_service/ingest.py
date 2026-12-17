"""Import steps (FR-04 to FR-06): group and order file sequences, check continuity,
quarantine unreadable rows, drop exact repeats at file boundaries, pair the sensors.
Nothing is patched. Mirrors mock/src/ingest.ts; the contract tests keep them aligned.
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
PAIR_TOLERANCE = 0.5
OFFSET_WARNING_SECONDS = 0.2  # [proposed] FR-05
#: At most two sensors are paired (FR-05, OQ-07).
MAX_SENSORS = 2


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


def trip_shape_problem(paths: list[Path]) -> tuple[str, str] | None:
    """Refusals checked before any row is read (preview, import and build alike): more
    than two sensors (OQ-07), or two columns of one sensor with one name (OQ-06)."""
    groups = group_files(paths)
    sensors = list(groups)
    if len(sensors) > MAX_SENSORS:
        extra = sensors[MAX_SENSORS:]
        return (
            "TooManySensors",
            f"files from {len(sensors)} sensors ({', '.join(sensors)}); at most {MAX_SENSORS} "
            f"are supported. Remove the files of {', '.join(extra)}",
        )
    for sensor, files in groups.items():
        for f in files:
            first = f.read_bytes().decode("utf-8", errors="replace").replace("\r\n", "\n")
            header = [h.strip() for h in next(csv.reader([first.split("\n", 1)[0]]))]
            seen: dict[str, str] = {}
            for h in header[3:]:
                name = measured_name(sensor, h)
                if name in seen:
                    return (
                        "ParameterNameClash",
                        f'{f.name}: columns "{seen[name]}" and "{h}" both become {name}; '
                        "rename one",
                    )
                seen[name] = h
    return None


@dataclass
class Sensor:
    sensor: str
    files: list[dict[str, Any]]
    time: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    numeric: dict[str, np.ndarray]
    text: dict[str, list[str | None]]


@dataclass
class ParsedTrip:
    sensors: list[Sensor] = field(default_factory=list)
    quarantined: list[dict[str, Any]] = field(default_factory=list)
    dropped: list[dict[str, Any]] = field(default_factory=list)
    boundaries: list[dict[str, Any]] = field(default_factory=list)
    total_rows: int = 0


def _time(cell: str) -> float | None:
    if not cell.endswith("Z"):
        return None
    try:
        return from_iso(cell)
    except ValueError:
        return None


def parse_sensor(
    sensor: str, files: list[Path], mapping: dict[str, MappingEntry], trip: ParsedTrip
) -> Sensor:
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
            name = measured_name(sensor, h)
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
                            "sensor": sensor,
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
    return Sensor(
        sensor=sensor,
        files=info,
        time=np.asarray(time, dtype=np.float64),
        lat=np.asarray(lat, dtype=np.float64),
        lon=np.asarray(lon, dtype=np.float64),
        numeric={k: np.asarray(v, dtype=np.float64) for k, v in numeric.items()},
        text=text,
    )


def parse_trip(folder: Path, mapping: dict[str, MappingEntry]) -> ParsedTrip:
    trip = ParsedTrip()
    for sensor, files in group_files(trip_files(folder)).items():
        s = parse_sensor(sensor, files, mapping, trip)
        trip.total_rows += len(s.time)
        trip.sensors.append(s)
    trip.total_rows += len(trip.quarantined) + len(trip.dropped)
    return trip


@dataclass
class Paired:
    time: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    numeric: dict[str, np.ndarray]
    text: dict[str, np.ndarray]
    spans: list[dict[str, Any]]
    offset_warning: str | None


def pair_sensors(sensors: list[Sensor]) -> Paired:
    """FR-05: nearest reading of the other sensor within ±0.5 s; the first sensor gives time."""
    if not sensors:
        raise ValueError("no sensor files found")
    spans: list[dict[str, Any]] = [
        {
            "sensor": s.sensor,
            "time_start": to_iso(float(s.time[0])) if len(s.time) else None,
            "time_end": to_iso(float(s.time[-1])) if len(s.time) else None,
            "offset_start": None,
            "offset_end": None,
        }
        for s in sensors
    ]
    a = sensors[0]
    if len(sensors) == 1:
        return Paired(
            a.time,
            a.lat,
            a.lon,
            a.numeric,
            {k: np.array(v, dtype=object) for k, v in a.text.items()},
            spans,
            None,
        )
    b = sensors[1]
    ra: list[int] = []
    rb: list[int] = []
    i = j = 0
    na, nb = len(a.time), len(b.time)
    at, bt = a.time.tolist(), b.time.tolist()
    inf = math.inf
    while i < na or j < nb:
        ta = at[i] if i < na else inf
        tb = bt[j] if j < nb else inf
        if abs(ta - tb) <= PAIR_TOLERANCE:
            tb2 = bt[j + 1] if j + 1 < nb else inf
            if abs(ta - tb2) < abs(ta - tb):
                ra.append(-1)
                rb.append(j)
                j += 1
                continue
            ra.append(i)
            rb.append(j)
            i += 1
            j += 1
        elif ta < tb:
            ra.append(i)
            rb.append(-1)
            i += 1
        else:
            ra.append(-1)
            rb.append(j)
            j += 1
    ia = np.asarray(ra)
    ib = np.asarray(rb)
    use_a = ia >= 0
    time = np.where(use_a, a.time[np.maximum(ia, 0)], b.time[np.maximum(ib, 0)])
    lat = np.where(use_a, a.lat[np.maximum(ia, 0)], b.lat[np.maximum(ib, 0)])
    lon = np.where(use_a, a.lon[np.maximum(ia, 0)], b.lon[np.maximum(ib, 0)])

    def pick_num(arr: np.ndarray, rows: np.ndarray) -> np.ndarray:
        if arr.size == 0:
            return np.full(rows.shape, np.nan)
        return np.where(rows >= 0, arr[np.maximum(rows, 0)], np.nan)

    def pick_text(arr: list[str | None], rows: np.ndarray) -> np.ndarray:
        src = np.array([*arr, None], dtype=object)
        out: np.ndarray = src[np.where(rows >= 0, rows, len(arr))]
        return out

    numeric = {k: pick_num(v, ia) for k, v in a.numeric.items()}
    numeric.update({k: pick_num(v, ib) for k, v in b.numeric.items()})
    text = {k: pick_text(v, ia) for k, v in a.text.items()}
    text.update({k: pick_text(v, ib) for k, v in b.text.items()})
    both = (ia >= 0) & (ib >= 0)
    warning = None
    if both.any():
        offsets = b.time[ib[both]] - a.time[ia[both]]
        k = min(60, len(offsets))
        start, end = float(offsets[:k].mean()), float(offsets[-k:].mean())
        for span in spans:
            span["offset_start"] = round(start, 3)
            span["offset_end"] = round(end, 3)
        if abs(end - start) > OFFSET_WARNING_SECONDS:
            warning = (
                f"pairing offset changed by {end - start:.2f} s "
                "between start and end of the overlap"
            )
    return Paired(time, lat, lon, numeric, text, spans, warning)
