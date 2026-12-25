"""Overview levels (AR-05): 10 s, 1 min, 10 min, 1 h buckets aligned to the epoch.

Continuous: min, max, mean. Circular: circular mean and spread. Categorical: mode and
counts (ties to the value that sorts first). Built per sensor pack and per bucket
(decision record 0007): one bucket row per pack, ordered by bucket start then pack.
Mirrors mock/src/dataset.ts.
"""

from __future__ import annotations

import math
import os
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

import numpy as np

LEVELS = [
    (10, "observations-10s"),
    (60, "observations-1m"),
    (600, "observations-10m"),
    (3600, "observations-1h"),
]
#: Recorders log once a second (OQ-08, OQ-13); one named value so faster data can come later.
RECORDER_INTERVAL_SECONDS = 1
ROW_LIMIT = 200_000
#: Exact filtering on overview levels is offered up to this window (FR-34, OQ-05).
RAW_FILTER_MAX_SECONDS = 31 * 86400


def slice_rows(default: int) -> int:
    """How many rows a build or an answer handles at a time (decision record 0011).
    ``EMBARJO_SLICE_ROWS`` overrides it, so tests can make small trips span many slices."""
    return int(os.environ.get("EMBARJO_SLICE_ROWS") or default)


def choose_collection(window_seconds: float, packs: int = 1) -> tuple[str, int]:
    """Raw rows when they fit, else the finest level within the row limit, counting rows
    across the packs requested (contract §6.3)."""
    if window_seconds / RECORDER_INTERVAL_SECONDS * packs <= ROW_LIMIT:
        return "observations", RECORDER_INTERVAL_SECONDS
    for seconds, name in LEVELS:
        if math.ceil(window_seconds / seconds) * packs <= ROW_LIMIT:
            return name, seconds
    return LEVELS[-1][1], LEVELS[-1][0]


def level_seconds(collection: str) -> int | None:
    return next((s for s, n in LEVELS if n == collection), None)


@dataclass
class Level:
    seconds: int
    start: np.ndarray
    n: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    #: name -> {"kind", arrays...}
    columns: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: Each bucket row's sensor pack.
    pack: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=object))


def circular_stats(deg: np.ndarray) -> tuple[float, float]:
    d = deg[np.isfinite(deg)]
    if d.size == 0:
        return np.nan, np.nan
    r = np.radians(d)
    s, c = float(np.sin(r).sum()), float(np.cos(r).sum())
    big_r = float(np.hypot(s, c)) / d.size
    mean = round(float(np.degrees(np.arctan2(s, c))), 6)
    if mean < 0:
        mean += 360
    if mean >= 360:
        mean -= 360
    return mean + 0.0, round(1 - big_r, 6) + 0.0


def mode_with_counts(values: np.ndarray) -> tuple[str | None, dict[str, int]]:
    counts = Counter(v for v in values if v is not None and v != "")
    mode = None
    for k in sorted(counts):
        if mode is None or counts[k] > counts[mode]:
            mode = k
    return mode, dict(counts)


def _value_counts(arr: np.ndarray, starts_idx: np.ndarray) -> np.ndarray:
    """How many rows of each bucket have a value, so a filter can tell that some do not."""
    if not len(starts_idx):
        return np.zeros(0, dtype=np.int64)
    counts: np.ndarray = np.add.reduceat(np.isfinite(arr).astype(np.int64), starts_idx)
    return counts


def build_level(
    time: np.ndarray,
    lat: np.ndarray,
    lon: np.ndarray,
    numeric: dict[str, np.ndarray],
    text: dict[str, np.ndarray],
    kinds: dict[str, str],
    seconds: int,
) -> Level:
    buckets = np.floor(time / seconds) * seconds
    if len(time):
        edges = np.flatnonzero(np.diff(buckets)) + 1
        starts_idx = np.concatenate([[0], edges])
        ends_idx = np.concatenate([edges, [len(time)]])
    else:
        starts_idx = ends_idx = np.zeros(0, dtype=int)
    m = len(starts_idx)
    counts = (ends_idx - starts_idx).astype(np.int64)
    level = Level(
        seconds, buckets[starts_idx] if m else np.zeros(0), counts, np.zeros(m), np.zeros(m)
    )
    if m:
        level.lat = np.add.reduceat(lat, starts_idx) / counts
        r = np.radians(lon)
        level.lon = np.degrees(
            np.arctan2(
                np.add.reduceat(np.sin(r), starts_idx), np.add.reduceat(np.cos(r), starts_idx)
            )
        )
    for name, arr in numeric.items():
        if kinds.get(name) == "circular":
            cm = np.empty(m)
            cs = np.empty(m)
            for g in range(m):
                cm[g], cs[g] = circular_stats(arr[starts_idx[g] : ends_idx[g]])
            level.columns[name] = {
                "kind": "circular",
                "cmean": cm,
                "cspread": cs,
                "values": _value_counts(arr, starts_idx),
            }
        else:
            if m:
                valid = np.isfinite(arr)
                k = np.add.reduceat(valid.astype(np.int64), starts_idx)
                s = np.add.reduceat(np.where(valid, arr, 0.0), starts_idx)
                lo = np.minimum.reduceat(np.where(valid, arr, np.inf), starts_idx)
                hi = np.maximum.reduceat(np.where(valid, arr, -np.inf), starts_idx)
                with np.errstate(invalid="ignore", divide="ignore"):
                    mean = np.where(k > 0, s / np.maximum(k, 1), np.nan)
                lo = np.where(k > 0, lo, np.nan)
                hi = np.where(k > 0, hi, np.nan)
            else:
                lo = hi = mean = np.zeros(0)
            level.columns[name] = {
                "kind": "continuous",
                "min": lo,
                "max": hi,
                "mean": mean,
                "values": _value_counts(arr, starts_idx),
            }
    for name, tarr in text.items():
        modes: list[str | None] = []
        cnts: list[dict[str, int]] = []
        for g in range(m):
            mo, c = mode_with_counts(tarr[starts_idx[g] : ends_idx[g]])
            modes.append(mo)
            cnts.append(c)
        level.columns[name] = {"kind": "categorical", "mode": modes, "counts": cnts}
    return level


def build_pack_level(
    time: np.ndarray,
    pack: np.ndarray,
    lat: np.ndarray,
    lon: np.ndarray,
    numeric: dict[str, np.ndarray],
    text: dict[str, np.ndarray],
    kinds: dict[str, str],
    seconds: int,
) -> Level:
    """One level built separately for each pack, then ordered by bucket start and pack."""
    ids = sorted({str(p) for p in pack})
    parts: list[Level] = []
    for pid in ids:
        rows = np.flatnonzero(pack.astype(str) == pid)
        lv = build_level(
            time[rows],
            lat[rows],
            lon[rows],
            {k: v[rows] for k, v in numeric.items()},
            {k: v[rows] for k, v in text.items()},
            kinds,
            seconds,
        )
        lv.pack = np.full(len(lv.start), pid, dtype=object)
        parts.append(lv)
    if not parts:
        empty = build_level(time, lat, lon, numeric, text, kinds, seconds)
        return empty
    if len(parts) == 1:
        return parts[0]
    start = np.concatenate([p.start for p in parts])
    packs = np.concatenate([p.pack for p in parts])
    order = np.lexsort((packs.astype(str), start))
    out = Level(
        seconds,
        start[order],
        np.concatenate([p.n for p in parts])[order],
        np.concatenate([p.lat for p in parts])[order],
        np.concatenate([p.lon for p in parts])[order],
        pack=packs[order],
    )
    for name, c in parts[0].columns.items():
        merged: dict[str, Any] = {"kind": c["kind"]}
        for key in c:
            if key == "kind":
                continue
            if isinstance(c[key], list):
                joined = [x for p in parts for x in p.columns[name][key]]
                merged[key] = [joined[i] for i in order]
            else:
                merged[key] = np.concatenate([p.columns[name][key] for p in parts])[order]
        out.columns[name] = merged
    return out


def concat_levels(parts: list[Level]) -> Level:
    """Levels of successive time spans (same seconds and columns) as one level."""
    first = parts[0]
    if len(parts) == 1:
        return first
    out = Level(
        first.seconds,
        np.concatenate([p.start for p in parts]),
        np.concatenate([p.n for p in parts]),
        np.concatenate([p.lat for p in parts]),
        np.concatenate([p.lon for p in parts]),
        pack=np.concatenate([p.pack for p in parts]),
    )
    for name, c in first.columns.items():
        merged: dict[str, Any] = {"kind": c["kind"]}
        for key in c:
            if key == "kind":
                continue
            if isinstance(c[key], list):
                merged[key] = [x for p in parts for x in p.columns[name][key]]
            else:
                merged[key] = np.concatenate([p.columns[name][key] for p in parts])
        out.columns[name] = merged
    return out


def take_level(level: Level, idx: np.ndarray) -> Level:
    """The buckets at ``idx`` (an index array)."""
    out = Level(
        level.seconds,
        level.start[idx],
        level.n[idx],
        level.lat[idx],
        level.lon[idx],
        pack=level.pack[idx],
    )
    for name, c in level.columns.items():
        out.columns[name] = {
            k: (
                v
                if k == "kind"
                else [v[i] for i in idx.tolist()]
                if isinstance(v, list)
                else v[idx]
            )
            for k, v in c.items()
        }
    return out
