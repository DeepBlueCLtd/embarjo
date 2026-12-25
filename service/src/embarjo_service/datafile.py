"""Dataset files (architecture §3.3): one SQLite file per build, disposable, never migrated.

Tables: ``meta``, ``obs`` (one row per sensor pack reading, keyed by pack and time, plus
derived columns; decision record 0007), ``lvl_{seconds}`` (overview levels, one row per
pack per bucket), ``model_annotations``. A bump of ``FORMAT_VERSION`` makes datasets stale so they
are rebuilt (AR-03). Readers load a file's columns once and keep a small cache.
"""

from __future__ import annotations

import json
import math
import sqlite3
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .levels import LEVELS, Level, build_pack_level

# 2: one row per sensor pack reading (decision record 0007).
# 3: each bucket records how many rows have a value, per numeric parameter (OQ-28).
FORMAT_VERSION = "3"


@dataclass
class Rows:
    """One row per pack reading, ordered by time then pack."""

    time: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    numeric: dict[str, np.ndarray]
    text: dict[str, np.ndarray]
    pack: np.ndarray

    def __len__(self) -> int:
        return int(self.time.shape[0])

    def slice(self, a: int, b: int) -> Rows:
        return Rows(
            self.time[a:b], self.lat[a:b], self.lon[a:b],
            {k: v[a:b] for k, v in self.numeric.items()},
            {k: v[a:b] for k, v in self.text.items()},
            self.pack[a:b],
        )  # fmt: skip

    def take(self, keep: np.ndarray) -> Rows:
        """The rows selected by a boolean mask or index array."""
        return Rows(
            self.time[keep], self.lat[keep], self.lon[keep],
            {k: v[keep] for k, v in self.numeric.items()},
            {k: v[keep] for k, v in self.text.items()},
            self.pack[keep],
        )  # fmt: skip

    @property
    def packs(self) -> list[str]:
        return sorted({str(p) for p in self.pack})


@dataclass
class DatasetData:
    rows: Rows
    levels: list[Level]
    kinds: dict[str, str]
    annotations: list[dict[str, Any]] = field(default_factory=list)


def q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _nullable(a: np.ndarray) -> list[float | None]:
    return [None if math.isnan(x) else x for x in a.tolist()]


def build_levels(rows: Rows, kinds: dict[str, str]) -> list[Level]:
    return [
        build_pack_level(
            rows.time, rows.pack, rows.lat, rows.lon, rows.numeric, rows.text, kinds, s
        )
        for s, _ in LEVELS
    ]


def write(path: Path, data: DatasetData) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    try:
        r = data.rows
        con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        con.executemany(
            "INSERT INTO meta VALUES (?, ?)",
            [("format_version", FORMAT_VERSION), ("kinds", json.dumps(data.kinds))],
        )
        num, txt = list(r.numeric), list(r.text)
        cols = ["pack", "time", "lat", "lon", *num, *txt]
        types = ["TEXT", "REAL", "REAL", "REAL", *["REAL"] * len(num), *["TEXT"] * len(txt)]
        defs = ", ".join(f"{q(c)} {t}" for c, t in zip(cols, types, strict=True))
        con.execute(f"CREATE TABLE obs ({defs}, PRIMARY KEY (pack, time))")
        arrays: list[list[Any]] = [
            [str(p) for p in r.pack],
            r.time.tolist(),
            r.lat.tolist(),
            r.lon.tolist(),
        ]
        arrays += [_nullable(r.numeric[k]) for k in num]
        arrays += [list(r.text[k]) for k in txt]
        con.executemany(
            f"INSERT INTO obs VALUES ({', '.join('?' * len(cols))})", zip(*arrays, strict=True)
        )
        for lv in data.levels:
            lcols = ["pack", "bucket_start", "n", "lat", "lon"]
            larrays: list[list[Any]] = [
                [str(p) for p in lv.pack],
                lv.start.tolist(),
                lv.n.tolist(),
                lv.lat.tolist(),
                lv.lon.tolist(),
            ]
            for name, c in lv.columns.items():
                if c["kind"] == "categorical":
                    lcols += [f"{name}_mode", f"{name}_counts"]
                    larrays += [list(c["mode"]), [json.dumps(x) for x in c["counts"]]]
                else:
                    keys = (
                        ["cmean", "cspread"] if c["kind"] == "circular" else ["min", "max", "mean"]
                    )
                    for k in keys:
                        lcols.append(f"{name}_{k}")
                        larrays.append(_nullable(c[k]))
                    lcols.append(f"{name}_values")
                    larrays.append(c["values"].tolist())
            con.execute(f"CREATE TABLE lvl_{lv.seconds} ({', '.join(q(c) for c in lcols)})")
            if larrays[0]:
                con.executemany(
                    f"INSERT INTO lvl_{lv.seconds} VALUES ({', '.join('?' * len(lcols))})",
                    zip(*larrays, strict=True),
                )
        con.execute("CREATE TABLE model_annotations (body TEXT)")
        con.executemany(
            "INSERT INTO model_annotations VALUES (?)", [(json.dumps(a),) for a in data.annotations]
        )
        con.commit()
    finally:
        con.close()
    tmp.replace(path)


class FormatMismatch(Exception):
    """The file was written by another format version: stale, rebuild it (OPS-04)."""


def read(path: Path) -> DatasetData:
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        row = con.execute("SELECT value FROM meta WHERE key='format_version'").fetchone()
        if row is None or row[0] != FORMAT_VERSION:
            raise FormatMismatch(f"{path.name} has format {row and row[0]}, not {FORMAT_VERSION}")
        kinds: dict[str, str] = json.loads(
            con.execute("SELECT value FROM meta WHERE key='kinds'").fetchone()[0]
        )
        cur = con.execute("SELECT * FROM obs ORDER BY time, pack")
        names = [d[0] for d in cur.description]
        data = cur.fetchall()
        cols = list(zip(*data, strict=True)) if data else [()] * len(names)
        by = dict(zip(names, cols, strict=True))

        def f64(v: tuple[Any, ...]) -> np.ndarray:
            return np.array([np.nan if x is None else x for x in v], dtype=np.float64)

        rows = Rows(
            f64(by["time"]), f64(by["lat"]), f64(by["lon"]),
            {k: f64(by[k]) for k in names[4:] if kinds.get(k) != "categorical"},
            {k: np.array(by[k], dtype=object) for k in names[4:] if kinds.get(k) == "categorical"},
            np.array(by["pack"], dtype=object),
        )  # fmt: skip
        levels: list[Level] = []
        for seconds, _ in LEVELS:
            cur = con.execute(f"SELECT * FROM lvl_{seconds} ORDER BY bucket_start, pack")
            lnames = [d[0] for d in cur.description]
            ldata = cur.fetchall()
            lc = dict(
                zip(
                    lnames,
                    list(zip(*ldata, strict=True)) if ldata else [()] * len(lnames),
                    strict=True,
                )
            )
            lv = Level(
                seconds,
                f64(lc["bucket_start"]),
                np.array(lc["n"], dtype=np.int64),
                f64(lc["lat"]),
                f64(lc["lon"]),
                pack=np.array(lc["pack"], dtype=object),
            )
            for name, kind in kinds.items():
                if kind == "categorical" and f"{name}_mode" in lc:
                    lv.columns[name] = {
                        "kind": kind,
                        "mode": list(lc[f"{name}_mode"]),
                        "counts": [json.loads(x) for x in lc[f"{name}_counts"]],
                    }
                elif kind == "circular" and f"{name}_cmean" in lc:
                    lv.columns[name] = {
                        "kind": kind,
                        "cmean": f64(lc[f"{name}_cmean"]),
                        "cspread": f64(lc[f"{name}_cspread"]),
                        "values": np.array(lc[f"{name}_values"], dtype=np.int64),
                    }
                elif f"{name}_mean" in lc:
                    lv.columns[name] = {
                        "kind": "continuous",
                        "min": f64(lc[f"{name}_min"]),
                        "max": f64(lc[f"{name}_max"]),
                        "mean": f64(lc[f"{name}_mean"]),
                        "values": np.array(lc[f"{name}_values"], dtype=np.int64),
                    }
            levels.append(lv)
        anns = [json.loads(b) for (b,) in con.execute("SELECT body FROM model_annotations")]
        return DatasetData(rows, levels, kinds, anns)
    finally:
        con.close()


class Cache:
    """Keeps the most recently used dataset files in memory."""

    def __init__(self, size: int = 3) -> None:
        self.size = size
        self.items: OrderedDict[Path, DatasetData] = OrderedDict()
        self.lock = threading.Lock()

    def get(self, path: Path) -> DatasetData:
        with self.lock:
            if path in self.items:
                self.items.move_to_end(path)
                return self.items[path]
        data = read(path)
        with self.lock:
            self.items[path] = data
            while len(self.items) > self.size:
                self.items.popitem(last=False)
        return data

    def drop(self, path: Path) -> None:
        with self.lock:
            self.items.pop(path, None)
