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
        #: Month (1-12) to position on the t axis.
        self.month_index = {m: i for i, m in enumerate(months)}
        self.grids: dict[str, FloatArray] = {}
        want = ("t", "y", "x")
        shape = (len(months), self.y.size, self.x.size)
        for name, r in ranges.items():
            names = tuple(r.get("axisNames", want))
            if sorted(names) != sorted(want):
                raise ClimatologyError(f"parameter {name} has axes {names}, expected t, y, x")
            raw = [math.nan if v is None else v for v in r["values"]]
            arr = np.asarray(raw, dtype=np.float64).reshape([shape[want.index(a)] for a in names])
            self.grids[name] = np.transpose(arr, [names.index(a) for a in want])

    @classmethod
    def merge(cls, parts: Sequence[EdrClimatology], version: str = "") -> EdrClimatology:
        """One grid from per-month answers over the same x and y axes."""
        if not parts:
            raise ClimatologyError("no climatology months to merge")
        first = parts[0]
        for p in parts[1:]:
            if not (np.array_equal(p.x, first.x) and np.array_equal(p.y, first.y)):
                raise ClimatologyError("per-month answers have different grids")
        out = cls.__new__(cls)
        out.x, out.y, out.version = first.x, first.y, version
        months = [m for p in parts for m in sorted(p.month_index, key=p.month_index.__getitem__)]
        out.month_index = {m: i for i, m in enumerate(months)}
        shape = (first.y.size, first.x.size)

        def block(p: EdrClimatology, name: str) -> FloatArray:
            g = p.grids.get(name)
            return g if g is not None else np.full((len(p.month_index), *shape), np.nan)

        names = sorted({n for p in parts for n in p.grids})
        out.grids = {n: np.concatenate([block(p, n) for p in parts]) for n in names}
        return out

    @property
    def variables(self) -> list[str]:
        return sorted(self.grids)

    def __call__(
        self, variable: str, lat: FloatArray, lon: FloatArray, time: FloatArray
    ) -> FloatArray:
        return self.at_months(variable, lat, lon, months_of(time))

    def at_months(
        self, variable: str, lat: FloatArray, lon: FloatArray, month: FloatArray
    ) -> FloatArray:
        """Values at positions for calendar months (1-12); NaN where not covered."""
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
        out[ok] = grid[ti[ok], yi[ok], xi[ok]]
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
    """Read the collection's description, then one ``cube`` over ``bbox`` per month.

    ``months`` (1-12) limits the read to the calendar months a trip covers; None reads all
    the collection offers. One request per month keeps each answer small whatever the
    trip's extent. Raises :class:`ClimatologyError` when the service cannot be read, or
    when its version is not ``expect_version`` (the climatology changed under a build).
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
    parts = []
    for t in times:
        query = urllib.parse.urlencode(
            {
                "bbox": ",".join(repr(float(v)) for v in bbox),
                "datetime": t,
                "parameter-name": ",".join(names),
            }
        )
        parts.append(EdrClimatology(get(f"{root}/cube?{query}")))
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

    def __call__(
        self, variable: str, lat: FloatArray, lon: FloatArray, time: FloatArray
    ) -> FloatArray:
        return self.grid(variable, lat, lon, time)
