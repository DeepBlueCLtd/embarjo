"""Dataset files (architecture §3.3): one SQLite file per build, disposable, never migrated.

Tables: ``meta``, ``obs`` (one row per sensor pack reading, keyed by time then pack, plus
derived columns; decision record 0007), ``lvl_{seconds}`` (overview levels, one row per
pack per bucket, keyed by bucket start then pack), ``model_annotations``. A bump of
``FORMAT_VERSION`` makes datasets stale so they are rebuilt (AR-03).

Neither side holds a whole file in memory (decision record 0011): a ``Writer`` is given
the trip a slice at a time, in time order, and a ``Reader`` answers a question from the
rows or buckets of its window, a batch at a time.
"""

from __future__ import annotations

import json
import math
import sqlite3
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .levels import LEVELS, Level, build_pack_level, concat_levels, slice_rows

# 2: one row per sensor pack reading (decision record 0007).
# 3: each bucket records how many rows have a value, per numeric parameter (OQ-28).
# 4: rows and buckets are stored in time order, so a window is read without the rest.
FORMAT_VERSION = "4"
#: Rows or buckets a reader hands on at a time.
BATCH_ROWS = 100_000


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


def concat_rows(parts: Sequence[Rows]) -> Rows:
    """``parts`` (same columns) one after another."""
    first = parts[0]
    if len(parts) == 1:
        return first
    return Rows(
        np.concatenate([p.time for p in parts]),
        np.concatenate([p.lat for p in parts]),
        np.concatenate([p.lon for p in parts]),
        {k: np.concatenate([p.numeric[k] for p in parts]) for k in first.numeric},
        {k: np.concatenate([p.text[k] for p in parts]) for k in first.text},
        np.concatenate([p.pack for p in parts]),
    )


def q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _level_columns(name: str, kind: str) -> list[str]:
    """The level table's columns for one parameter."""
    if kind in ("categorical", "text"):
        return [f"{name}_mode", f"{name}_counts"]
    if kind == "circular":
        return [f"{name}_cmean", f"{name}_cspread", f"{name}_values"]
    return [f"{name}_min", f"{name}_max", f"{name}_mean", f"{name}_values"]


class LevelStream:
    """Overview levels from rows that arrive a slice at a time, in time order. Rows are
    held until the longest bucket they belong to is complete, so every bucket is built
    from all its rows and the result is that of building the levels from the whole."""

    def __init__(self, kinds: dict[str, str], seconds: Sequence[int], hold: int | None = None):
        self.kinds = kinds
        self.seconds = list(seconds)
        self.cut = max(self.seconds)
        if any(self.cut % s for s in self.seconds):
            raise ValueError("every level must divide the longest one")
        self.hold = slice_rows(BATCH_ROWS) if hold is None else hold
        self.parts: list[Rows] = []
        self.rows = 0

    def feed(self, rows: Rows) -> list[Level]:
        """Add rows; returns the levels' buckets that are now complete (may be none)."""
        if not len(rows):
            return []
        self.parts.append(rows)
        self.rows += len(rows)
        if self.rows < self.hold:
            return []
        held = concat_rows(self.parts)
        edge = math.floor(float(held.time[-1]) / self.cut) * self.cut
        k = int(np.searchsorted(held.time, edge, side="left"))
        self.parts = [held.slice(k, len(held))]
        self.rows = len(held) - k
        return self._build(held.slice(0, k)) if k else []

    def flush(self) -> list[Level]:
        """The buckets of the rows still held, once the last rows have been fed."""
        if not self.parts:
            return []
        held = concat_rows(self.parts)
        self.parts, self.rows = [], 0
        return self._build(held)

    def _build(self, r: Rows) -> list[Level]:
        return [
            build_pack_level(r.time, r.pack, r.lat, r.lon, r.numeric, r.text, self.kinds, s)
            for s in self.seconds
        ]


def build_level_from(
    slices: Iterator[Rows], kinds: dict[str, str], seconds: int, like: Rows
) -> Level:
    """One level from a stream of row slices; ``like`` gives the columns when it is empty."""
    stream = LevelStream(kinds, [seconds])
    parts: list[Level] = []
    for rows in slices:
        parts += stream.feed(rows)
    parts += stream.flush()
    parts = [p for p in parts if len(p.start)]
    if not parts:
        return build_pack_level(
            like.time, like.pack, like.lat, like.lon, like.numeric, like.text, kinds, seconds
        )
    return concat_levels(parts)


class Writer:
    """Writes a dataset file from slices of the trip given in time order. The file is
    written beside its final name and renamed by ``finish``; ``abort`` removes it."""

    def __init__(
        self, path: Path, numeric: Sequence[str], text: Sequence[str], kinds: dict[str, str]
    ) -> None:
        self.path = path
        self.numeric, self.text = list(numeric), list(text)
        #: The kind of every column a level summarises (text columns default to categorical).
        self.kinds = {
            **{k: "circular" if kinds.get(k) == "circular" else "continuous" for k in self.numeric},
            **dict.fromkeys(self.text, "categorical"),
        }
        self.rows = 0
        path.parent.mkdir(parents=True, exist_ok=True)
        self.tmp = path.with_suffix(".part")
        self.tmp.unlink(missing_ok=True)
        self.con = sqlite3.connect(self.tmp)
        # The file is disposable until it is renamed: no journal, no waiting on the disk.
        self.con.execute("PRAGMA journal_mode=OFF")
        self.con.execute("PRAGMA synchronous=OFF")
        self.con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        cols = ["pack", "time", "lat", "lon", *self.numeric, *self.text]
        types = ["TEXT", "REAL", "REAL", "REAL"]
        types += ["REAL"] * len(self.numeric) + ["TEXT"] * len(self.text)
        defs = ", ".join(f"{q(c)} {t}" for c, t in zip(cols, types, strict=True))
        self.con.execute(f"CREATE TABLE obs ({defs}, PRIMARY KEY (time, pack)) WITHOUT ROWID")
        self._obs = f"INSERT INTO obs VALUES ({', '.join('?' * len(cols))})"
        self._lvl: dict[int, str] = {}
        for seconds, _ in LEVELS:
            lcols = ["pack", "bucket_start", "n", "lat", "lon"]
            for name, kind in self.kinds.items():
                lcols += _level_columns(name, kind)
            self.con.execute(
                f"CREATE TABLE lvl_{seconds} ({', '.join(q(c) for c in lcols)}, "
                "PRIMARY KEY (bucket_start, pack)) WITHOUT ROWID"
            )
            self._lvl[seconds] = f"INSERT INTO lvl_{seconds} VALUES ({', '.join('?' * len(lcols))})"
        self.con.execute("CREATE TABLE model_annotations (body TEXT)")
        self.levels = LevelStream(self.kinds, [s for s, _ in LEVELS])
        self.buckets = {s: 0 for s, _ in LEVELS}

    def add(self, r: Rows) -> None:
        """The next rows, later than every row already added (same time: later pack)."""
        if not len(r):
            return
        arrays: list[list[Any]] = [
            [str(p) for p in r.pack],
            r.time.tolist(),
            r.lat.tolist(),
            r.lon.tolist(),
        ]
        arrays += [r.numeric[k].tolist() for k in self.numeric]  # NaN is stored as NULL
        arrays += [r.text[k].tolist() for k in self.text]
        self.con.executemany(self._obs, zip(*arrays, strict=True))
        self.rows += len(r)
        self._add_levels(self.levels.feed(r))

    def _add_levels(self, levels: list[Level]) -> None:
        for lv in levels:
            if not len(lv.start):
                continue
            arrays: list[list[Any]] = [
                [str(p) for p in lv.pack],
                lv.start.tolist(),
                lv.n.tolist(),
                lv.lat.tolist(),
                lv.lon.tolist(),
            ]
            for name in self.kinds:
                c = lv.columns[name]
                if c["kind"] == "categorical":
                    arrays += [list(c["mode"]), [json.dumps(x) for x in c["counts"]]]
                else:
                    keys = (
                        ["cmean", "cspread"] if c["kind"] == "circular" else ["min", "max", "mean"]
                    )
                    arrays += [c[k].tolist() for k in keys]
                    arrays.append(c["values"].tolist())
            self.con.executemany(self._lvl[lv.seconds], zip(*arrays, strict=True))
            self.buckets[lv.seconds] += len(lv.start)

    def finish(self, kinds: dict[str, str], annotations: Sequence[dict[str, Any]] = ()) -> None:
        """Complete the file. ``kinds`` names the parameters the dataset keeps: a column
        it does not name (a failed model's output) is removed from every table."""
        self._add_levels(self.levels.flush())
        for name in [*self.numeric, *self.text]:
            if name in kinds:
                continue
            self.con.execute(f"ALTER TABLE obs DROP COLUMN {q(name)}")
            for seconds, _ in LEVELS:
                for col in _level_columns(name, self.kinds[name]):
                    self.con.execute(f"ALTER TABLE lvl_{seconds} DROP COLUMN {q(col)}")
        text = [k for k in self.text if k in kinds]
        self.con.executemany(
            "INSERT INTO meta VALUES (?, ?)",
            [
                ("format_version", FORMAT_VERSION),
                ("kinds", json.dumps(kinds)),
                ("text", json.dumps(text)),
            ],
        )
        self.con.executemany(
            "INSERT INTO model_annotations VALUES (?)", [(json.dumps(a),) for a in annotations]
        )
        self.con.commit()
        self.con.close()
        self.tmp.replace(self.path)

    def abort(self) -> None:
        self.con.close()
        self.tmp.unlink(missing_ok=True)


class FormatMismatch(Exception):
    """The file was written by another format version: stale, rebuild it (OPS-04)."""


def _f64(values: Sequence[Any]) -> np.ndarray:
    return np.array(values, dtype=np.float64)  # None (SQL NULL) becomes NaN


def _obj(values: Sequence[Any]) -> np.ndarray:
    out = np.empty(len(values), dtype=object)
    out[:] = values
    return out


class Reader:
    """Reads the rows or buckets of a window from a dataset file, a batch at a time. Holds
    the file open only while in use: close it (or use ``with``) before the file is replaced."""

    def __init__(self, path: Path) -> None:
        self.con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
        try:
            meta = dict(self.con.execute("SELECT key, value FROM meta"))
            if meta.get("format_version") != FORMAT_VERSION:
                raise FormatMismatch(
                    f"{path.name} has format {meta.get('format_version')}, not {FORMAT_VERSION}"
                )
            self.kinds: dict[str, str] = json.loads(meta["kinds"])
            text = set(json.loads(meta["text"]))
        except BaseException:
            self.con.close()
            raise
        self.numeric = [k for k in self.kinds if k not in text]
        self.text = [k for k in self.kinds if k in text]

    def __enter__(self) -> Reader:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def close(self) -> None:
        self.con.close()

    # Rows -------------------------------------------------------------------------------

    def span(self) -> tuple[float, float] | None:
        """The first and last row times; None for a file without rows."""
        # One statement each: asked for together, SQLite reads the whole table.
        (lo,) = self.con.execute("SELECT min(time) FROM obs").fetchone()
        (hi,) = self.con.execute("SELECT max(time) FROM obs").fetchone()
        return None if lo is None else (float(lo), float(hi))

    def empty_rows(self, names: Sequence[str] | None = None) -> Rows:
        wanted = self._names(names)
        return Rows(
            np.zeros(0), np.zeros(0), np.zeros(0),
            {k: np.zeros(0) for k in wanted if k in self.numeric},
            {k: np.zeros(0, dtype=object) for k in wanted if k in self.text},
            np.zeros(0, dtype=object),
        )  # fmt: skip

    def _names(self, names: Sequence[str] | None) -> list[str]:
        known = [*self.numeric, *self.text]
        return known if names is None else [k for k in known if k in set(names)]

    def rows(
        self,
        lo: float,
        hi: float,
        names: Sequence[str] | None = None,
        *,
        hi_open: bool = False,
        limit: int | None = None,
        offset: int = 0,
        batch: int | None = None,
    ) -> Iterator[Rows]:
        """Rows with ``lo <= time <= hi`` (``< hi`` when ``hi_open``) in time then pack
        order, with the named parameters (all when None)."""
        wanted = self._names(names)
        cols = ", ".join(q(c) for c in ["pack", "time", "lat", "lon", *wanted])
        sql = (
            f"SELECT {cols} FROM obs WHERE time >= ? AND time {'<' if hi_open else '<='} ? "
            "ORDER BY time, pack"
        )
        args: list[Any] = [lo, hi]
        if limit is not None:
            sql += " LIMIT ? OFFSET ?"
            args += [limit, offset]
        cur = self.con.execute(sql, args)
        while True:
            got = cur.fetchmany(batch or slice_rows(BATCH_ROWS))
            if not got:
                return
            by = list(zip(*got, strict=True))
            yield Rows(
                _f64(by[1]), _f64(by[2]), _f64(by[3]),
                {k: _f64(by[4 + i]) for i, k in enumerate(wanted) if k in self.numeric},
                {k: _obj(by[4 + i]) for i, k in enumerate(wanted) if k not in self.numeric},
                _obj(by[0]),
            )  # fmt: skip

    def count_rows(self, lo: float, hi: float) -> int:
        """How many rows have ``lo <= time <= hi``. Whole hours are counted from the
        one-hour level, so a long window does not read its rows."""
        span = self.span()
        if span is None:
            return 0
        lo, hi = max(lo, span[0]), min(hi, span[1])
        if not lo <= hi:
            return 0

        def raw(a: float, b: float, op: str) -> int:
            sql = f"SELECT count(*) FROM obs WHERE time >= ? AND time {op} ?"
            return int(self.con.execute(sql, (a, b)).fetchone()[0])

        hour = LEVELS[-1][0]
        first, last = math.ceil(lo / hour) * hour, math.floor(hi / hour) * hour
        if last <= first:
            return raw(lo, hi, "<=")
        whole = self.con.execute(
            f"SELECT coalesce(sum(n), 0) FROM lvl_{hour} WHERE bucket_start >= ? "
            "AND bucket_start < ?",
            (first, last),
        ).fetchone()[0]
        return raw(lo, first, "<") + int(whole) + raw(last, hi, "<=")

    def packs(self, lo: float, hi: float) -> list[str]:
        """The packs with a row in ``lo <= time <= hi``, in id order (from hourly buckets)."""
        hour = LEVELS[-1][0]
        got = self.con.execute(
            f"SELECT DISTINCT pack FROM lvl_{hour} WHERE bucket_start > ? AND bucket_start <= ?",
            (lo - hour, hi),
        )
        return sorted(str(p) for (p,) in got)

    # Levels -----------------------------------------------------------------------------

    def level_names(self, names: Sequence[str] | None = None) -> list[str]:
        return list(self.kinds) if names is None else [k for k in self.kinds if k in set(names)]

    def count_buckets(self, seconds: int, after: float, hi: float) -> int:
        sql = f"SELECT count(*) FROM lvl_{seconds} WHERE bucket_start > ? AND bucket_start <= ?"
        return int(self.con.execute(sql, (after, hi)).fetchone()[0])

    def level(
        self,
        seconds: int,
        after: float,
        hi: float,
        names: Sequence[str] | None = None,
        *,
        limit: int | None = None,
        offset: int = 0,
        batch: int | None = None,
    ) -> Iterator[Level]:
        """Buckets with ``after < bucket start <= hi`` in bucket start then pack order,
        with the named parameters (all when None)."""
        wanted = self.level_names(names)
        cols = ["pack", "bucket_start", "n", "lat", "lon"]
        for name in wanted:
            cols += _level_columns(name, self.kinds[name])
        sql = (
            f"SELECT {', '.join(q(c) for c in cols)} FROM lvl_{seconds} "
            "WHERE bucket_start > ? AND bucket_start <= ? ORDER BY bucket_start, pack"
        )
        args: list[Any] = [after, hi]
        if limit is not None:
            sql += " LIMIT ? OFFSET ?"
            args += [limit, offset]
        cur = self.con.execute(sql, args)
        while True:
            got = cur.fetchmany(batch or slice_rows(BATCH_ROWS))
            if not got:
                return
            by = dict(zip(cols, zip(*got, strict=True), strict=True))
            lv = Level(
                seconds,
                _f64(by["bucket_start"]),
                np.array(by["n"], dtype=np.int64),
                _f64(by["lat"]),
                _f64(by["lon"]),
                pack=_obj(by["pack"]),
            )
            for name in wanted:
                kind = self.kinds[name]
                if kind in ("categorical", "text"):
                    lv.columns[name] = {
                        "kind": "categorical",
                        "mode": list(by[f"{name}_mode"]),
                        "counts": [json.loads(x) for x in by[f"{name}_counts"]],
                    }
                elif kind == "circular":
                    lv.columns[name] = {
                        "kind": kind,
                        "cmean": _f64(by[f"{name}_cmean"]),
                        "cspread": _f64(by[f"{name}_cspread"]),
                        "values": np.array(by[f"{name}_values"], dtype=np.int64),
                    }
                else:
                    lv.columns[name] = {
                        "kind": "continuous",
                        "min": _f64(by[f"{name}_min"]),
                        "max": _f64(by[f"{name}_max"]),
                        "mean": _f64(by[f"{name}_mean"]),
                        "values": np.array(by[f"{name}_values"], dtype=np.int64),
                    }
            yield lv

    def empty_level(self, seconds: int, names: Sequence[str] | None = None) -> Level:
        r = self.empty_rows(names)
        kinds = {k: self.kinds[k] for k in self.level_names(names)}
        return build_pack_level(r.time, r.pack, r.lat, r.lon, r.numeric, r.text, kinds, seconds)

    def annotations(self) -> list[dict[str, Any]]:
        return [json.loads(b) for (b,) in self.con.execute("SELECT body FROM model_annotations")]
