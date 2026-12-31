"""Climatology fields behind the EDR collection (FR-12, FR-16, contract §2.8, ADR 0006).

Two kinds of field answer the same questions: which cells cover a bounding box, and the
value of a variable at positions for calendar months.

- ``SYNTHETIC``: a smooth function of latitude, longitude and month on a 1° grid,
  identical to the mock's (mock/src/climatology.ts). In use until a NetCDF is installed.
- ``GridField``: a NetCDF climatology installed with ``climatology-install``, read once
  with xarray into memory and validated against the mapping (expected variables, units,
  grid). Installing swaps the field in place, so the EDR collection reloads without a
  restart.

Lookups take the nearest cell centre (a position exactly between two centres goes to the
larger coordinate) and answer NaN outside the grid or where the file has no value. Values
are never filled, interpolated or converted.

An installed file may have depth levels (metres below the surface, positive down). Its
field then holds every level, and a lookup takes the level nearest the depth asked for
(``embarjo_helper.climatology.nearest_level``, the same rule a build uses); a lookup that
gives no depth takes the shallowest level. The synthetic field has twelve.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

import numpy as np
import numpy.typing as npt
from embarjo_helper.climatology import nearest_level

F64 = npt.NDArray[np.float64]

SYNTHETIC_VERSION = "synthetic-clim-2"
#: Most values a NetCDF may hold, across its served variables [proposed]: about 160 MB.
MAX_VALUES = 20_000_000

#: Unit spellings treated as the same unit (FR-17: no conversion, only spelling).
UNIT_ALIASES: dict[str, str] = {
    **{
        a: "°C"
        for a in (
            "degC",
            "deg_C",
            "deg C",
            "degree_C",
            "degrees_C",
            "degree_Celsius",
            "degrees_Celsius",
            "Celsius",
            "celsius",
        )
    },
    **{a: "1" for a in ("PSU", "psu", "PSS-78", "pss-78", "PSS78")},
}


def same_unit(a: str, b: str) -> bool:
    a, b = a.strip(), b.strip()
    return UNIT_ALIASES.get(a, a) == UNIT_ALIASES.get(b, b)


class Field(Protocol):
    version: str
    #: Served variables: name to ``{"unit", "title"}``.
    variables: dict[str, dict[str, str]]
    #: Depth levels in metres, positive down, ascending; None for a surface climatology.
    levels: F64 | None

    def cells(self, bbox: list[float]) -> tuple[F64, F64]:
        """Centres of the cells, x then y, whose extent meets ``bbox`` (west, south, east,
        north)."""
        ...

    def value(self, variable: str, lat: F64, lon: F64, month: F64, depth: F64 | None = None) -> F64:
        """Values at positions for calendar months. ``depth`` chooses the level nearest
        each depth where the field has levels (None: the shallowest); a surface field
        takes no notice of it."""
        ...


def _round(x: F64) -> F64:
    # JS Math.round(x * 1000) / 1000: half rounds up.
    return np.floor(x * 1000 + 0.5) / 1000


#: Depth levels of the synthetic field, in metres below the surface: unevenly spaced.
SYNTHETIC_LEVELS = np.array(
    [0.0, 5.0, 10.0, 20.0, 30.0, 50.0, 75.0, 100.0, 150.0, 200.0, 300.0, 500.0]
)
#: North of this latitude the synthetic field has nothing below SHELF_DEPTH metres, as
#: over a shallow sea.
SHELF_LAT, SHELF_DEPTH = 60.0, 100.0


class SyntheticField:
    """A formula of latitude, longitude, month and depth level; the mock holds the same
    one (mock/src/climatology.ts)."""

    def __init__(self) -> None:
        self.version = SYNTHETIC_VERSION
        self.levels: F64 | None = SYNTHETIC_LEVELS
        self.variables: dict[str, dict[str, str]] = {
            "temperature": {
                "unit": "°C",
                "title": "Sea water temperature (synthetic monthly mean)",
            },
            "salinity": {"unit": "1", "title": "Practical salinity (synthetic monthly mean)"},
        }

    def cells(self, bbox: list[float]) -> tuple[F64, F64]:
        xs = np.arange(np.floor(bbox[0]) + 0.5, bbox[2] + 0.5 + 1e-9, 1.0)
        ys = np.arange(np.floor(bbox[1]) + 0.5, bbox[3] + 0.5 + 1e-9, 1.0)
        return xs, ys

    def value(self, variable: str, lat: F64, lon: F64, month: F64, depth: F64 | None = None) -> F64:
        """The value at the level nearest each depth (the shallowest without one):
        temperature falls towards 4 °C with a 200 m scale and salinity rises by up to 0.3
        with a 300 m scale, from the surface value; rounded to three decimals."""
        surface = self.surface(variable, lat, lon, month)
        if variable not in self.variables:
            return surface
        if depth is None:
            level, covered = np.zeros(surface.shape), np.ones(surface.shape, dtype=bool)
        else:
            idx, covered = nearest_level(SYNTHETIC_LEVELS, np.broadcast_to(depth, surface.shape))
            level = SYNTHETIC_LEVELS[idx]
        if variable == "temperature":
            v = 4.0 + (surface - 4.0) * np.exp(-level / 200.0)
        else:
            v = surface + 0.3 * (1.0 - np.exp(-level / 300.0))
        la = np.floor(np.asarray(lat, dtype=np.float64)) + 0.5
        return np.where(covered & ~((la > SHELF_LAT) & (level > SHELF_DEPTH)), _round(v), np.nan)

    def surface(self, variable: str, lat: F64, lon: F64, month: F64) -> F64:
        """The value at the surface."""
        lat = np.asarray(lat, dtype=np.float64)
        la = np.floor(lat) + 0.5
        lo = np.floor(np.asarray(lon, dtype=np.float64)) + 0.5
        season = np.cos((np.asarray(month, dtype=np.float64) - 8) / 12 * 2 * np.pi) * np.where(
            lat >= 0, 1.0, -1.0
        )
        if variable == "temperature":
            t = 28 - 0.3 * np.abs(la) + 2.5 * season + 0.4 * np.sin(lo * np.pi / 60)
            return _round(np.maximum(-1.8, t))
        if variable == "salinity":
            return _round(34.5 + 0.6 * np.cos(la * np.pi / 90) + 0.1 * season)
        return np.full(np.shape(lat), np.nan)


SYNTHETIC = SyntheticField()


def value(variable: str, lat: F64, lon: F64, month: F64) -> F64:
    """The synthetic field's surface value (kept for the spec fixtures, REF-06)."""
    return SYNTHETIC.surface(variable, lat, lon, month)


def _nearest(axis: F64, half: float, v: F64) -> tuple[npt.NDArray[np.int64], npt.NDArray[Any]]:
    right = np.clip(np.searchsorted(axis, v, side="right"), 1, max(axis.size - 1, 1))
    if axis.size == 1:
        idx = np.zeros(v.shape, dtype=np.int64)
    else:
        left = right - 1
        idx = np.where((v - axis[left]) >= (axis[right] - v), right, left).astype(np.int64)
    covered = np.isfinite(v) & (v >= axis[0] - half) & (v < axis[-1] + half)
    return idx, covered


@dataclass
class GridField:
    """An installed NetCDF climatology, held in memory: values[variable][month-1, y, x],
    or [month-1, level, y, x] when it has depth levels."""

    version: str
    x: F64
    y: F64
    values: dict[str, F64]
    variables: dict[str, dict[str, str]] = field(default_factory=dict)
    levels: F64 | None = None

    @property
    def half_x(self) -> float:
        return float(np.min(np.diff(self.x))) / 2 if self.x.size > 1 else 0.5

    @property
    def half_y(self) -> float:
        return float(np.min(np.diff(self.y))) / 2 if self.y.size > 1 else 0.5

    def cells(self, bbox: list[float]) -> tuple[F64, F64]:
        hx, hy = self.half_x, self.half_y
        xs = self.x[(self.x > bbox[0] - hx) & (self.x <= bbox[2] + hx)]
        ys = self.y[(self.y > bbox[1] - hy) & (self.y <= bbox[3] + hy)]
        return xs, ys

    def value(self, variable: str, lat: F64, lon: F64, month: F64, depth: F64 | None = None) -> F64:
        la, lo, mo = np.broadcast_arrays(
            np.asarray(lat, dtype=np.float64),
            np.asarray(lon, dtype=np.float64),
            np.asarray(month, dtype=np.float64),
        )
        out = np.full(la.shape, np.nan)
        grid = self.values.get(variable)
        if grid is None:
            return out
        yi, y_ok = _nearest(self.y, self.half_y, la)
        xi, x_ok = _nearest(self.x, self.half_x, lo)
        ok = y_ok & x_ok & np.isfinite(mo) & (mo >= 1) & (mo <= 12)
        if self.levels is None:
            out[ok] = grid[mo[ok].astype(np.int64) - 1, yi[ok], xi[ok]]
            return out
        zi = np.zeros(la.shape, dtype=np.int64)
        if depth is not None:
            zi, z_ok = nearest_level(self.levels, np.broadcast_to(depth, la.shape))
            ok = ok & z_ok
        out[ok] = grid[mo[ok].astype(np.int64) - 1, zi[ok], yi[ok], xi[ok]]
        return out


# Reading and validating a NetCDF (FR-16) ---------------------------------------------


class InvalidClimatology(Exception):
    def __init__(self, reasons: list[str]) -> None:
        super().__init__("; ".join(reasons))
        self.reasons = reasons


def content_hash(path: Path) -> str:
    """First 12 hex digits of the file's SHA-256."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()[:12]


def file_version(path: Path) -> str:
    """``<file name>-<content hash>``: the same file, the same version."""
    stem = re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-") or "climatology"
    return f"{stem}-{content_hash(path)}"


_LAT = ("lat", "latitude", "nav_lat")
_LON = ("lon", "longitude", "nav_lon")
#: Names a depth coordinate goes by [proposed, until the scientists' file is seen].
_DEPTH = ("depth", "deptht", "lev", "level", "z")
#: Spellings of the metre: depths are metres below the surface and are never converted.
_METRES = ("m", "meter", "meters", "metre", "metres")


def _find_depth(ds: Any) -> str | None:
    for name in ds.coords:
        if str(name).lower() in _DEPTH:
            return str(name)
    for name, c in ds.coords.items():
        if str(c.attrs.get("axis", "")).upper() == "Z" or c.attrs.get("standard_name") == "depth":
            return str(name)
    return None


def _depth_levels(ds: Any, name: str) -> tuple[F64, list[str]]:
    """A depth coordinate's values and what is wrong with them, if anything."""
    c = ds[name]
    zs = np.asarray(c.values, dtype=np.float64)
    reasons: list[str] = []
    if zs.ndim != 1 or zs.size == 0:
        return zs, [f"{name} must be one-dimensional"]
    units = str(c.attrs.get("units", "")).strip()
    if units not in _METRES:
        reasons.append(f"{name} must be in metres (units m); found {units or 'no units'}")
    up = str(c.attrs.get("positive", "")).lower() == "up"
    if up or not np.isfinite(zs).all() or zs.min() < 0:
        reasons.append(f"{name} must be depths below the surface, positive down, none missing")
    elif np.unique(zs).size != zs.size:
        reasons.append(f"{name} must not repeat a level")
    return zs, reasons


def _find(ds: Any, names: Iterable[str], units: tuple[str, ...]) -> str | None:
    for name in ds.coords:
        if str(name).lower() in names:
            return str(name)
    for name, c in ds.coords.items():
        if str(c.attrs.get("units", "")) in units:
            return str(name)
    return None


def _regular(a: F64) -> bool:
    if a.size < 2:
        return True
    d = np.diff(a)
    return bool(np.all(d > 0) and np.allclose(d, d[0], rtol=0, atol=1e-6 * max(1.0, abs(d[0]))))


def read_netcdf(
    path: Path, expected: Mapping[str, list[str]] | None = None, version: str | None = None
) -> GridField:
    """Read and validate a climatology NetCDF. ``expected`` maps each climatology variable
    the mapping names to the units its parameters use; None skips that check (start-up
    reload of a file validated at install). ``version`` names the field (default
    :func:`file_version`). Raises :class:`InvalidClimatology`."""
    import xarray as xr

    try:
        ds = xr.open_dataset(path, engine="netcdf4", decode_timedelta=False)
    except Exception as e:  # any reader failure is a reason, not a crash
        raise InvalidClimatology([f"cannot read {path.name} as NetCDF: {e}"]) from e
    with ds:
        reasons: list[str] = []
        lat = _find(ds, _LAT, ("degrees_north", "degree_north", "degrees_N"))
        lon = _find(ds, _LON, ("degrees_east", "degree_east", "degrees_E"))
        tname = next((str(n) for n in ds.coords if str(n).lower() in ("time", "month")), None)
        if lat is None:
            reasons.append("no latitude coordinate (lat or latitude, degrees_north)")
        if lon is None:
            reasons.append("no longitude coordinate (lon or longitude, degrees_east)")
        if tname is None:
            reasons.append("no time or month coordinate")
        if reasons:
            raise InvalidClimatology(reasons)
        assert lat is not None and lon is not None and tname is not None
        ys = np.asarray(ds[lat].values, dtype=np.float64)
        xs = np.asarray(ds[lon].values, dtype=np.float64)
        if ys.ndim != 1 or xs.ndim != 1:
            raise InvalidClimatology(["latitude and longitude must be one-dimensional"])
        if not (np.isfinite(ys).all() and np.isfinite(xs).all()):
            raise InvalidClimatology(["latitude and longitude must have no missing values"])
        if ys.min() < -90 or ys.max() > 90:
            reasons.append("latitudes must lie in -90 to 90")
        if xs.min() < -180 or xs.max() > 360:
            reasons.append("longitudes must lie in -180 to 180, or 0 to 360")
        # 0-360 longitudes are the same places written another way: shift to -180..180.
        x_shifted = np.where(xs >= 180, xs - 360, xs) if xs.max() > 180 else xs
        x_order = np.argsort(x_shifted, kind="stable")
        y_order = np.argsort(ys, kind="stable")
        x_sorted, y_sorted = x_shifted[x_order], ys[y_order]
        if not _regular(x_sorted) or not _regular(y_sorted):
            reasons.append("the grid must be regular: evenly spaced, distinct cell centres")

        t = ds[tname]
        if t.ndim != 1:
            reasons.append(f"{tname} must be one-dimensional")
            months: list[int] = []
        elif tname.lower() == "month" and np.issubdtype(t.dtype, np.integer):
            months = [int(m) for m in t.values]
        else:
            try:
                months = [int(m) for m in t.dt.month.values]
            except (AttributeError, TypeError, ValueError):
                months = []
                reasons.append(f"{tname} is not a time the reader can decode")
        if months and sorted(months) != list(range(1, 13)):
            reasons.append(
                f"{tname} must hold the 12 calendar months once each; found months "
                f"{', '.join(str(m) for m in months)}"
            )
        if reasons:
            raise InvalidClimatology(reasons)
        m_order = np.argsort(months)

        # Depth levels: the file has them when a numeric variable lies on its depth
        # coordinate as well. Then only such variables are served.
        dims = {lat, lon, tname}
        zname = _find_depth(ds)
        if zname is not None and not any(
            set(map(str, v.dims)) == dims | {zname} and np.issubdtype(v.dtype, np.number)
            for v in ds.data_vars.values()
        ):
            zname = None
        levels: F64 | None = None
        if zname is not None:
            zs, z_reasons = _depth_levels(ds, zname)
            if z_reasons:
                raise InvalidClimatology(z_reasons)
            z_order = np.argsort(zs, kind="stable")
            levels = zs[z_order]
            dims = dims | {zname}

        served: dict[str, F64] = {}
        variables: dict[str, dict[str, str]] = {}
        for name, var in ds.data_vars.items():
            if set(map(str, var.dims)) != dims or not np.issubdtype(var.dtype, np.number):
                continue
            if zname is None:
                arr = np.asarray(var.transpose(tname, lat, lon).values, dtype=np.float64)
                served[str(name)] = arr[m_order][:, y_order][:, :, x_order]
            else:
                arr = np.asarray(var.transpose(tname, zname, lat, lon).values, dtype=np.float64)
                served[str(name)] = arr[m_order][:, z_order][:, :, y_order][:, :, :, x_order]
            variables[str(name)] = {
                "unit": str(var.attrs.get("units", "")),
                "title": str(var.attrs.get("long_name") or var.attrs.get("standard_name") or name),
            }
        for name, units in (expected or {}).items():
            if name not in ds.data_vars:
                reasons.append(f"the mapping expects variable {name}, which the file lacks")
                continue
            var = ds[name]
            if name not in served:
                reasons.append(
                    f"{name} has dimensions {', '.join(map(str, var.dims))}; expected exactly "
                    + (
                        f"{tname}, {lat} and {lon} (monthly surface means)"
                        if zname is None
                        else f"{tname}, {zname}, {lat} and {lon}, as the file's other "
                        "variables with depth levels have"
                    )
                )
                continue
            have = variables[name]["unit"]
            for u in units:
                if not have:
                    reasons.append(f"{name} has no units attribute; the mapping says {u}")
                elif not same_unit(have, u):
                    reasons.append(f"{name} is in {have}; the mapping says {u}")
        if not served:
            reasons.append(f"no numeric variable on {', '.join(sorted(dims))}")
        total = sum(a.size for a in served.values())
        if total > MAX_VALUES:
            reasons.append(
                f"{total} values is more than the {MAX_VALUES} allowed; use a coarser grid"
            )
        if reasons:
            raise InvalidClimatology(reasons)
    return GridField(version or file_version(path), x_sorted, y_sorted, served, variables, levels)


def expected_variables(mapping: Mapping[str, Any]) -> dict[str, list[str]]:
    """Climatology variables the mapping names, with the units of the parameters naming
    them (each value is a MappingEntry)."""
    out: dict[str, list[str]] = {}
    for e in mapping.values():
        if e.climatology_variable:
            out.setdefault(e.climatology_variable, [])
            if e.unit not in out[e.climatology_variable]:
                out[e.climatology_variable].append(e.unit)
    return out


def mapping_problems(mapping: Mapping[str, Any], text: str, f: Field) -> list[dict[str, object]]:
    """FR-17: each climatology variable the mapping names must be served by the installed
    climatology, in the parameter's unit. Errors carry the mapping line."""
    lines: dict[str, int] = {}
    for i, line in enumerate(text.replace("\r\n", "\n").split("\n"), start=1):
        name = line.split(",", 1)[0].strip()
        if name and i > 1:
            lines.setdefault(name, i)
    errors: list[dict[str, object]] = []
    for e in mapping.values():
        v = e.climatology_variable
        if not v:
            continue
        at = lines.get(e.parameter, 0)
        if v not in f.variables:
            errors.append(
                {
                    "line": at,
                    "reason": f"climatology variable {v} is not in the installed climatology "
                    f"({f.version})",
                }
            )
        elif not same_unit(f.variables[v]["unit"], e.unit):
            errors.append(
                {
                    "line": at,
                    "reason": f"{e.parameter} is in {e.unit} but climatology variable {v} is in "
                    f"{f.variables[v]['unit']}",
                }
            )
    return errors
