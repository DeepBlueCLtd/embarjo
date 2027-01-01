"""Climatology for models, read through the OGC API EDR collection (FR-27, contract §2.8).

Models never open climatology files or call the service's internals. The runner gives each
model ``ctx.climatology(variable, lat, lon, time)``; behind it, this module reads the
``climatology`` EDR collection once per build, with one ``cube`` query over the trip's
bounding box for each calendar month the trip covers, keeps the CoverageJSON grids in
memory, and answers every later call from that copy. The read happens on first use; the
build's ingest-time comparison (FR-12) uses the same copy, so a build reads it once.

Lookups take the value of the grid cell whose centre is nearest (ties go to the cell with
the larger coordinate, so a point on a cell edge belongs to the cell above it), for the
UTC calendar month of each time. Anything the grid does not cover answers NaN.

A climatology may have depth levels (metres below the surface, positive down). A lookup
then also takes a depth: the level nearest it (a depth exactly between two levels takes
the deeper), the shallowest level for a depth above it, and no value for a depth below
the deepest level or a missing depth (:func:`nearest_level`). A lookup that gives no
depth takes the shallowest level.

Pure Python and NumPy so it stays Pyodide-compatible; the HTTP transport is injectable.
"""

from __future__ import annotations

import json
import math
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping, Sequence
from typing import Any

import numpy as np

from .chunk import FloatArray

#: ``get(url) -> parsed JSON``; raises :class:`ClimatologyError` on failure.
Fetch = Callable[[str], Any]

COLLECTION = "climatology"
#: The vendor field that names the installed climatology version (contract §2.8).
VERSION_FIELD = "x-uuv-climatology-version"


class ClimatologyError(Exception):
    """The EDR collection could not be read, or its answer is not a usable grid."""


def http_get(url: str, *, timeout: float = 60.0) -> Any:
    """GET ``url`` and parse JSON. Sends no Origin header (a command-line client, §1)."""
    req = urllib.request.Request(url, headers={"accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read() or b"null")
            text = detail.get("description") if isinstance(detail, dict) else None
        except ValueError:
            text = None
        raise ClimatologyError(f"{url} answered {e.code}: {text or e.reason}") from e
    except (urllib.error.URLError, OSError) as e:
        raise ClimatologyError(f"cannot reach {url}: {getattr(e, 'reason', e)}") from e
    except ValueError as e:
        raise ClimatologyError(f"{url} did not answer JSON") from e


def months_of(time: FloatArray) -> FloatArray:
    """UTC calendar month (1-12) of each epoch-seconds time; NaN for NaN."""
    t = np.asarray(time, dtype=np.float64)
    out = np.full(t.shape, np.nan)
    ok = np.isfinite(t)
    secs = t[ok].astype("int64").astype("datetime64[s]")
    out[ok] = secs.astype("datetime64[M]").astype(np.int64) % 12 + 1
    return out


def _axis(values: Sequence[Any], name: str) -> FloatArray:
    a = np.asarray(values, dtype=np.float64)
    if a.ndim != 1 or a.size == 0 or not np.all(np.isfinite(a)):
        raise ClimatologyError(f"axis {name} is not a list of numbers")
    if a.size > 1 and not np.all(np.diff(a) > 0):
        raise ClimatologyError(f"axis {name} is not ascending")
    return a


def _nearest(axis: FloatArray, v: FloatArray) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    """Index of the nearest axis value (ties to the larger) and whether ``v`` is covered."""
    if axis.size == 1:
        half = 0.5
        idx = np.zeros(v.shape, dtype=np.int64)
    else:
        half = float(np.min(np.diff(axis))) / 2
        right = np.clip(np.searchsorted(axis, v, side="right"), 1, axis.size - 1)
        left = right - 1
        take_right = (v - axis[left]) >= (axis[right] - v)
        idx = np.where(take_right, right, left)
    covered = np.isfinite(v) & (v >= axis[0] - half) & (v < axis[-1] + half)
    return idx, covered


def nearest_level(
    levels: FloatArray, depth: FloatArray
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    """Index of the depth level nearest each depth, and whether the depth has a level.

    ``levels`` ascend (metres, positive down). A depth exactly between two levels takes
    the deeper; a depth above the shallowest level takes the shallowest; a depth below
    the deepest level, or one that is missing, has none. The service's EDR collection and
    the build's comparison both use this one rule."""
    d = np.asarray(depth, dtype=np.float64)
    if levels.size == 1:
        idx = np.zeros(d.shape, dtype=np.int64)
    else:
        right = np.clip(np.searchsorted(levels, d, side="right"), 1, levels.size - 1)
        left = right - 1
        with np.errstate(invalid="ignore"):
            idx = np.where((d - levels[left]) >= (levels[right] - d), right, left)
    with np.errstate(invalid="ignore"):
        covered = np.isfinite(d) & (d <= levels[-1])
    return idx.astype(np.int64), covered


class EdrClimatology:
    """A CoverageJSON grid from the EDR ``cube`` query, answering point lookups."""

    def __init__(self, coverage: Mapping[str, Any], version: str = "") -> None:
        try:
            axes = coverage["domain"]["axes"]
            self.x = _axis(axes["x"]["values"], "x")
            self.y = _axis(axes["y"]["values"], "y")
            t_values = axes["t"]["values"]
            months = [int(str(s)[5:7]) for s in t_values]
            ranges = coverage["ranges"]
        except (KeyError, TypeError, ValueError) as e:
            raise ClimatologyError(f"the climatology answer is not a CoverageJSON grid: {e}") from e
        self.version = version
        #: Depth levels (metres, positive down, ascending); None for a surface climatology.
        self.levels: FloatArray | None = _axis(axes["z"]["values"], "z") if "z" in axes else None
        #: Month (1-12) to position on the t axis.
        self.month_index = {m: i for i, m in enumerate(months)}
        #: Each parameter as [t, z, y, x]; a surface climatology has one z.
        self.grids: dict[str, FloatArray] = {}
        full = ("t", "z", "y", "x")
        want = full if self.levels is not None else ("t", "y", "x")
        nz = 1 if self.levels is None else self.levels.size
        size = {"t": len(months), "z": nz, "y": self.y.size, "x": self.x.size}
        for name, r in ranges.items():
            names = tuple(r.get("axisNames", want))
            if sorted(names) != sorted(want):
                raise ClimatologyError(
                    f"parameter {name} has axes {names}, expected {', '.join(want)}"
                )
            raw = [math.nan if v is None else v for v in r["values"]]
            arr = np.asarray(raw, dtype=np.float64).reshape([size[a] for a in names])
            arr = np.transpose(arr, [names.index(a) for a in want])
            self.grids[name] = arr.reshape([size[a] for a in full])

    @classmethod
    def merge(cls, parts: Sequence[EdrClimatology], version: str = "") -> EdrClimatology:
        """One grid from per-month answers over the same x and y axes."""
        if not parts:
            raise ClimatologyError("no climatology months to merge")
        first = parts[0]
        for p in parts[1:]:
            same_levels = (p.levels is None) == (first.levels is None) and (
                p.levels is None or first.levels is None or np.array_equal(p.levels, first.levels)
            )
            if not (np.array_equal(p.x, first.x) and np.array_equal(p.y, first.y) and same_levels):
                raise ClimatologyError("per-month answers have different grids")
        out = cls.__new__(cls)
        out.x, out.y, out.version, out.levels = first.x, first.y, version, first.levels
        months = [m for p in parts for m in sorted(p.month_index, key=p.month_index.__getitem__)]
        out.month_index = {m: i for i, m in enumerate(months)}
        shape = (1 if first.levels is None else first.levels.size, first.y.size, first.x.size)

        def block(p: EdrClimatology, name: str) -> FloatArray:
            g = p.grids.get(name)
            return g if g is not None else np.full((len(p.month_index), *shape), np.nan)

        names = sorted({n for p in parts for n in p.grids})
        out.grids = {n: np.concatenate([block(p, n) for p in parts]) for n in names}
        return out

    @classmethod
    def stack(cls, parts: Sequence[EdrClimatology]) -> EdrClimatology:
        """One grid from answers for single depth levels, shallowest first, over the same
        x and y axes and the same months."""
        first = parts[0]
        for p in parts:
            same = (
                np.array_equal(p.x, first.x)
                and np.array_equal(p.y, first.y)
                and p.month_index == first.month_index
                and p.levels is not None
            )
            if not same:
                raise ClimatologyError("per-level answers have different grids")
        out = cls.__new__(cls)
        out.x, out.y, out.version, out.month_index = first.x, first.y, "", first.month_index
        out.levels = np.concatenate([p.levels for p in parts if p.levels is not None])
        shape = (len(first.month_index), 1, first.y.size, first.x.size)
        names = sorted({n for p in parts for n in p.grids})
        out.grids = {
            n: np.concatenate([p.grids.get(n, np.full(shape, np.nan)) for p in parts], axis=1)
            for n in names
        }
        return out

    @property
    def variables(self) -> list[str]:
        return sorted(self.grids)

    def __call__(
        self,
        variable: str,
        lat: FloatArray,
        lon: FloatArray,
        time: FloatArray,
        depth: FloatArray | None = None,
    ) -> FloatArray:
        return self.at_months(variable, lat, lon, months_of(time), depth)

    def at_months(
        self,
        variable: str,
        lat: FloatArray,
        lon: FloatArray,
        month: FloatArray,
        depth: FloatArray | None = None,
    ) -> FloatArray:
        """Values at positions for calendar months (1-12); NaN where not covered.

        ``depth`` (metres, positive down) chooses the level of a climatology that has
        depth levels (:func:`nearest_level`); None takes its shallowest level. A surface
        climatology takes no notice of it."""
        la = np.asarray(lat, dtype=np.float64)
        lo = np.asarray(lon, dtype=np.float64)
        mo = np.asarray(month, dtype=np.float64)
        la, lo, mo = np.broadcast_arrays(la, lo, mo)
        out = np.full(la.shape, np.nan)
        grid = self.grids.get(variable)
        if grid is None:
            return out
        yi, y_ok = _nearest(self.y, la)
        xi, x_ok = _nearest(self.x, lo)
        ti = np.full(la.shape, -1, dtype=np.int64)
        for m, i in self.month_index.items():
            ti[mo == m] = i
        ok = y_ok & x_ok & (ti >= 0)
        zi = np.zeros(la.shape, dtype=np.int64)
        if self.levels is not None and depth is not None:
            zi, z_ok = nearest_level(self.levels, np.broadcast_to(depth, la.shape))
            ok = ok & z_ok
        out[ok] = grid[ti[ok], zi[ok], yi[ok], xi[ok]]
        return out


def track_bbox(lat: FloatArray, lon: FloatArray) -> list[float] | None:
    """West, south, east, north of the finite positions; None when there are none."""
    la = np.asarray(lat, dtype=np.float64)
    lo = np.asarray(lon, dtype=np.float64)
    ok = np.isfinite(la) & np.isfinite(lo)
    if not ok.any():
        return None
    return [float(lo[ok].min()), float(la[ok].min()), float(lo[ok].max()), float(la[ok].max())]


def fetch_climatology(
    base_url: str,
    bbox: Sequence[float] | None,
    months: Sequence[int] | None = None,
    *,
    get: Fetch = http_get,
    expect_version: str | None = None,
) -> EdrClimatology:
    """Read the collection's description, then one ``cube`` over ``bbox`` per month, and
    per depth level where the collection lists levels.

    ``months`` (1-12) limits the read to the calendar months a trip covers; None reads all
    the collection offers. One request per month and level keeps each answer small
    whatever the trip's extent and however many levels there are. Raises
    :class:`ClimatologyError` when the service cannot be read, or when its version is not
    ``expect_version`` (the climatology changed under a build).
    """
    root = f"{base_url.rstrip('/')}/collections/{COLLECTION}"
    meta = get(root)
    if not isinstance(meta, dict):
        raise ClimatologyError("the climatology collection description is not an object")
    version = str(meta.get(VERSION_FIELD, ""))
    if expect_version is not None and version != expect_version:
        raise ClimatologyError(
            f"climatology version is {version or 'unknown'}, the build expected "
            f"{expect_version}; rebuild once the install has finished"
        )
    names = list(meta.get("parameter_names") or {})
    try:
        offered = [str(v) for v in meta["extent"]["temporal"]["values"]]
    except (KeyError, TypeError) as e:
        raise ClimatologyError("the climatology collection lists no monthly time axis") from e
    wanted = None if months is None else {int(m) for m in months}
    times = [t for t in offered if wanted is None or int(t[5:7]) in wanted]
    if bbox is None or not names or not times:
        axes = {"x": {"values": [0]}, "y": {"values": [0]}, "t": {"values": []}}
        return EdrClimatology({"domain": {"axes": axes}, "ranges": {}}, version)
    try:
        levels = [float(v) for v in meta["extent"]["vertical"]["values"]]
    except (KeyError, TypeError, ValueError):
        levels = []  # a surface climatology

    def cube(t: str, level: float | None) -> EdrClimatology:
        query = {
            "bbox": ",".join(repr(float(v)) for v in bbox),
            "datetime": t,
            "parameter-name": ",".join(names),
        }
        if level is not None:
            query["z"] = repr(level)
        return EdrClimatology(get(f"{root}/cube?{urllib.parse.urlencode(query)}"))

    parts = [
        EdrClimatology.stack([cube(t, level) for level in levels]) if levels else cube(t, None)
        for t in times
    ]
    return EdrClimatology.merge(parts, version)


class BuildClimatology:
    """``ctx.climatology`` for one build: fetched on first use, then cached (FR-27)."""

    def __init__(
        self,
        base_url: str,
        lat: FloatArray,
        lon: FloatArray,
        time: FloatArray,
        *,
        get: Fetch = http_get,
        expect_version: str | None = None,
    ) -> None:
        def load() -> EdrClimatology:
            m = months_of(time)
            months = sorted({int(v) for v in m[np.isfinite(m)]})
            return fetch_climatology(
                base_url, track_bbox(lat, lon), months, get=get, expect_version=expect_version
            )

        self._start(load)

    @classmethod
    def over(
        cls,
        base_url: str,
        bbox: Sequence[float] | None,
        months: Sequence[int],
        *,
        get: Fetch = http_get,
        expect_version: str | None = None,
    ) -> BuildClimatology:
        """For a build that does not hold its whole track: the track's bounding box and
        the calendar months it covers are given instead of every position and time."""
        self = cls.__new__(cls)
        self._start(
            lambda: fetch_climatology(
                base_url, bbox, sorted(months), get=get, expect_version=expect_version
            )
        )
        return self

    def _start(self, load: Callable[[], EdrClimatology]) -> None:
        self._load = load
        self._grid: EdrClimatology | None = None
        self._error: ClimatologyError | None = None
        #: How many times the collection was read (one per build, even when it failed).
        self.fetches = 0

    @property
    def loaded(self) -> EdrClimatology | None:
        """The grid if it has been read successfully, else None."""
        return self._grid

    @property
    def grid(self) -> EdrClimatology:
        """The grid, read on first use. A failed read is not retried within the build."""
        if self._error is not None:
            raise self._error
        if self._grid is None:
            self.fetches += 1
            try:
                self._grid = self._load()
            except ClimatologyError as e:
                self._error = e
                raise
        return self._grid

    @property
    def levels(self) -> FloatArray | None:
        """The climatology's depth levels (read on first use); None when it has none."""
        return self.grid.levels

    def __call__(
        self,
        variable: str,
        lat: FloatArray,
        lon: FloatArray,
        time: FloatArray,
        depth: FloatArray | None = None,
    ) -> FloatArray:
        return self.grid(variable, lat, lon, time, depth)
