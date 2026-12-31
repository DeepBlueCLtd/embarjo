"""Basemap collections (contract §2.7) and the climatology EDR collection (§2.8).

Five EDR query types are answered: ``position``, ``radius``, ``area``, ``cube`` and
``trajectory``.

The climatology is served by our own code (ADR 0006: the ADR 0001 fallback after Spike 8)
over the current field: the synthetic one until a NetCDF is installed, then the installed
file held in memory. Installing swaps ``core.field``, so the collection reloads without a
restart (FR-16). Responses match the mock's (mock/src/routes/reference.ts).
"""

from __future__ import annotations

import json
import math
import re
from functools import cache
from typing import Any

import numpy as np
from embarjo_helper.climatology import nearest_level
from starlette.requests import Request
from starlette.responses import Response

from ..climatology import Field, GridField
from ..core import Core, resource_root
from ..errors import ApiError
from ..timeutil import to_iso
from ..web import Routes, json_response

BASEMAPS = ("ne-coastline", "ne-land")
_POINT = re.compile(r"^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$", re.I)
_POLYGON = re.compile(r"^POLYGON\s*\(\((.+)\)\)$", re.I)
_LINE = re.compile(r"^LINESTRING\s*(M?)\s*\((.+)\)$", re.I)
_NUMBER = re.compile(r"^-?\d+(\.\d+)?$")

#: Mean radius of the Earth, in metres: distances are great circles on this sphere.
EARTH_RADIUS_M = 6_371_008.8
#: ``within-units`` a radius query accepts, in metres.
UNITS = {"km": 1000.0, "m": 1.0, "nmi": 1852.0}
#: Latest time a path's point may carry (2100-01-01), in epoch seconds.
MAX_PATH_TIME = 4_102_444_800


@cache
def basemap(cid: str) -> list[Any]:
    path = resource_root() / "contracts" / "reference" / f"{cid}.geojson"
    return list(json.loads(path.read_text(encoding="utf-8"))["features"])


def month_time(m: int) -> str:
    return f"2000-{m:02d}-15T00:00:00Z"


def _month(s: str) -> int:
    from ..timeutil import from_iso

    try:
        t = from_iso(s)
    except ValueError as e:
        raise ApiError(400, "InvalidParameter", "datetime must be an ISO time or interval") from e
    return int(np.datetime64(int(t), "s").astype("datetime64[M]").astype(np.int64) % 12 + 1)


def months(datetime: str | None) -> list[int]:
    if not datetime:
        return list(range(1, 13))
    parts = datetime.split("/")
    if len(parts) == 1:
        return [_month(parts[0])]
    a = 1 if parts[0] in ("", "..") else _month(parts[0])
    b = 12 if parts[1] in ("", "..") else _month(parts[1])
    out: list[int] = []
    m = a
    while True:
        out.append(m)
        if m == b or len(out) == 12:
            return out
        m = m % 12 + 1


#: A climatology without depth levels (REF-20): a query that names a depth is refused.
SURFACE_ONLY = "z is not accepted: the climatology is surface only and has no depth levels"


def depths(req: Request, f: Field, *, one: bool = False) -> list[float] | None:
    """The depth levels a query asks for with ``z``, ascending; None where the
    climatology has none (and there a ``z`` is refused, never answered with surface
    values). ``z`` is one depth, a list ``a,b,c`` (each takes the nearest level, as a
    lookup does) or a range ``min/max`` (the levels within it, ends included). Without
    ``z``: every level, or for a query that takes ``one`` level, the shallowest."""
    z = req.query_params.get("z")
    if f.levels is None:
        if z is not None:
            raise ApiError(400, "InvalidParameter", SURFACE_ONLY)
        return None
    levels = f.levels
    if z is None:
        return [float(levels[0])] if one else [float(v) for v in levels]
    listed = ", ".join(f"{v:g}" for v in levels)
    parts = z.split("/")
    if len(parts) > 2 or not all(_NUMBER.match(w) for p in parts for w in p.split(",")):
        raise ApiError(
            400,
            "InvalidParameter",
            "z must be one depth in metres, a list (a,b,c) or a range (min/max)",
        )
    if len(parts) == 2:
        lo, hi = float(parts[0]), float(parts[1])
        if "," in z or lo > hi:
            raise ApiError(400, "InvalidParameter", "a z range must be min/max")
        found = levels[(levels >= lo) & (levels <= hi)]
        if not found.size:
            raise ApiError(
                400, "InvalidParameter", f"no depth level lies in {z}; the levels are {listed}"
            )
    else:
        asked = np.array([float(w) for w in z.split(",")])
        idx, ok = nearest_level(levels, asked)
        if not ok.all():
            raise ApiError(
                400,
                "InvalidParameter",
                f"z {asked[~ok][0]:g} is below the deepest level; the levels are {listed}",
            )
        found = levels[np.unique(idx)]
    if one and found.size != 1:
        raise ApiError(400, "InvalidParameter", "this query type takes one depth level")
    return [float(v) for v in found]


def params(req: Request, f: Field) -> list[str]:
    p = req.query_params.get("parameter-name")
    names = p.split(",") if p else list(f.variables)
    for n in names:
        if n not in f.variables:
            raise ApiError(400, "InvalidParameter", f"unknown parameter {n}")
    return names


def parameter_defs(f: Field, names: list[str]) -> dict[str, Any]:
    return {
        n: {
            "type": "Parameter",
            "description": {"en": f.variables[n]["title"]},
            "unit": {"symbol": f.variables[n]["unit"]},
            "observedProperty": {"label": {"en": n}},
        }
        for n in names
    }


#: How the collection's depths are to be read (its vertical reference).
VERTICAL = "Depth below the sea surface in metres, positive down"

#: FR-73 [proposed]: the most cells one climatology query returns.
MAX_CELLS = 500_000


def parse_point(coords: str | None) -> tuple[float, float]:
    m = _POINT.match(coords or "")
    if not m:
        raise ApiError(400, "InvalidParameter", "coords must be POINT(lon lat)")
    return float(m.group(1)), float(m.group(2))


def parse_polygon_bbox(coords: str | None) -> list[float]:
    m = _POLYGON.match(coords or "")
    if not m:
        raise ApiError(400, "InvalidParameter", "coords must be POLYGON((lon lat, ...))")
    pts = [[float(v) for v in p.split()] for p in m.group(1).split(",")]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [min(xs), min(ys), max(xs), max(ys)]


def parse_within(within: str | None, units: str | None) -> float:
    """The distance of a radius query, in metres."""
    if not within or not _NUMBER.match(within) or float(within) <= 0:
        raise ApiError(400, "InvalidParameter", "within must be a number above zero")
    if units not in UNITS:
        raise ApiError(400, "InvalidParameter", "within-units must be km, m or nmi")
    return float(within) * UNITS[units]


def parse_line(coords: str | None) -> tuple[bool, list[list[float]]]:
    """A path's points, and whether each carries a time: ``LINESTRING(lon lat, ...)`` or
    ``LINESTRINGM(lon lat seconds, ...)``."""
    m = _LINE.match(coords or "")
    bad = ApiError(
        400,
        "InvalidParameter",
        "coords must be LINESTRING(lon lat, ...) or LINESTRINGM(lon lat seconds, ...), "
        "two points or more",
    )
    if not m:
        raise bad
    timed = bool(m.group(1))
    points: list[list[float]] = []
    for part in m.group(2).split(","):
        words = part.split()
        if len(words) != (3 if timed else 2) or not all(_NUMBER.match(w) for w in words):
            raise bad
        points.append([float(w) for w in words])
    if len(points) < 2:
        raise bad
    if timed and any(not 0 <= p[2] <= MAX_PATH_TIME for p in points):
        raise ApiError(400, "InvalidParameter", "a point's time must lie between 1970 and 2100")
    return timed, points


def cells_within(f: Field, x: float, y: float, metres: float) -> tuple[Any, Any]:
    """Centres (x then y, south to north then west to east) of the cells whose centre is
    at most ``metres`` from the place, along a great circle."""
    angle = metres / EARTH_RADIUS_M
    reach = math.degrees(angle)
    west, east = -180.0, 180.0
    if abs(y) + reach < 90:  # the circle holds neither pole
        turn = math.degrees(math.asin(min(1.0, math.sin(angle) / math.cos(math.radians(y)))))
        if x - turn >= -180 and x + turn <= 180:
            west, east = x - turn, x + turn
    xs, ys = f.cells([west, max(-90.0, y - reach), east, min(90.0, y + reach)])
    xs = xs[(xs >= -180) & (xs < 180)]
    ys = ys[(ys >= -90) & (ys <= 90)]
    yy, xx = np.meshgrid(ys, xs, indexing="ij")
    lat1, lat2 = np.radians(y), np.radians(yy)
    a = (
        np.sin((lat2 - lat1) / 2) ** 2
        + np.cos(lat1) * np.cos(lat2) * np.sin(np.radians(xx - x) / 2) ** 2
    )
    keep = 2 * EARTH_RADIUS_M * np.arcsin(np.sqrt(np.minimum(1.0, a))) <= metres
    return xx[keep], yy[keep]


def grid(
    f: Field, bbox: list[float], names: list[str], ms: list[int], zs: list[float] | None
) -> dict[str, Any]:
    """The cells of a box for the months and, where the climatology has them, the depth
    levels asked for: values by month, then level, then south to north, then west to east."""
    xs, ys = f.cells(bbox)
    if len(xs) * len(ys) * len(ms) * len(zs or [0]) > MAX_CELLS:
        raise ApiError(400, "TooLarge", "request covers too many cells")
    months_axis = np.array(ms, dtype=np.float64)
    if zs is None:
        mm, yy, xx = np.meshgrid(months_axis, ys, xs, indexing="ij")
        zz = None
        axis_names, shape = ["t", "y", "x"], [len(ms), len(ys), len(xs)]
    else:
        mm, zz, yy, xx = np.meshgrid(months_axis, np.array(zs), ys, xs, indexing="ij")
        zz = zz.ravel()
        axis_names, shape = ["t", "z", "y", "x"], [len(ms), len(zs), len(ys), len(xs)]
    ranges = {
        n: {
            "type": "NdArray",
            "dataType": "float",
            "axisNames": axis_names,
            "shape": shape,
            "values": f.value(n, yy.ravel(), xx.ravel(), mm.ravel(), zz).tolist(),
        }
        for n in names
    }
    return {
        "type": "Coverage",
        "domain": {
            "type": "Domain",
            "domainType": "Grid",
            "axes": {
                "x": {"values": xs.tolist()},
                "y": {"values": ys.tolist()},
                **({} if zs is None else {"z": {"values": zs}}),
                "t": {"values": [month_time(m) for m in ms]},
            },
            "referencing": [],
        },
        "parameters": parameter_defs(f, names),
        "ranges": ranges,
    }


def register(r: Routes, core: Core) -> None:
    for cid in BASEMAPS:

        async def items(_req: Request, cid: str = cid) -> Response:
            features = basemap(cid)
            return json_response(
                {
                    "type": "FeatureCollection",
                    "features": features,
                    "numberMatched": len(features),
                    "numberReturned": len(features),
                    "links": [],
                }
            )

        r.add("GET", f"/collections/{cid}/items", items)

    def current() -> Field:
        f = core.field
        if f is None:
            raise ApiError(503, "ClimatologyUnavailable", core.field_error or "no climatology")
        return f

    @r.get("/collections/climatology")
    async def meta(_req: Request) -> Response:
        f = current()
        if isinstance(f, GridField):
            title = f"Climatology {f.version}"
            hx, hy = f.half_x, f.half_y
            bbox: list[float] = [
                float(v) for v in (f.x[0] - hx, f.y[0] - hy, f.x[-1] + hx, f.y[-1] + hy)
            ]
        else:
            title = "Climatology (synthetic until the scientists' NetCDF is installed)"
            bbox = [-180, -90, 180, 90]  # written as integers, as the mock does
        return json_response(
            {
                "id": "climatology",
                "title": title,
                "extent": {
                    "spatial": {"bbox": [bbox]},
                    **(
                        {}
                        if f.levels is None
                        else {
                            "vertical": {
                                "interval": [[float(f.levels[0]), float(f.levels[-1])]],
                                "values": [float(v) for v in f.levels],
                                "vrs": VERTICAL,
                            }
                        }
                    ),
                    "temporal": {
                        "interval": [["2000-01-15T00:00:00Z", "2000-12-15T00:00:00Z"]],
                        "values": [month_time(m) for m in range(1, 13)],
                    },
                },
                "x-uuv-climatology-version": core.climatology["version"],
                "data_queries": {
                    "position": {},
                    "radius": {},
                    "area": {},
                    "cube": {},
                    "trajectory": {},
                },
                "parameter_names": parameter_defs(f, list(f.variables)),
                "output_formats": ["CoverageJSON"],
                "links": [{"href": "/collections/climatology", "rel": "self"}],
            }
        )

    @r.get("/collections/climatology/position")
    async def position(req: Request) -> Response:
        f = current()
        x, y = parse_point(req.query_params.get("coords"))
        names = params(req, f)
        zs = depths(req, f, one=True)
        ms = months(req.query_params.get("datetime"))
        m = np.array(ms, dtype=np.float64)
        level = None if zs is None else np.full(len(ms), zs[0])
        return json_response(
            {
                "type": "Coverage",
                "domain": {
                    "type": "Domain",
                    "domainType": "PointSeries",
                    "axes": {
                        "x": {"values": [x]},
                        "y": {"values": [y]},
                        **({} if zs is None else {"z": {"values": zs}}),
                        "t": {"values": [month_time(v) for v in ms]},
                    },
                    "referencing": [],
                },
                "parameters": parameter_defs(f, names),
                "ranges": {
                    n: {
                        "type": "NdArray",
                        "dataType": "float",
                        "axisNames": ["t"],
                        "shape": [len(ms)],
                        "values": f.value(
                            n, np.full(len(ms), y), np.full(len(ms), x), m, level
                        ).tolist(),
                    }
                    for n in names
                },
            }
        )

    @r.get("/collections/climatology/area")
    async def area(req: Request) -> Response:
        f = current()
        q = req.query_params
        return json_response(
            grid(
                f,
                parse_polygon_bbox(q.get("coords")),
                params(req, f),
                months(q.get("datetime")),
                depths(req, f),
            )
        )

    @r.get("/collections/climatology/cube")
    async def cube(req: Request) -> Response:
        try:
            bbox = [float(v) for v in (req.query_params.get("bbox") or "").split(",")]
        except ValueError:
            bbox = []
        if len(bbox) != 4:
            raise ApiError(
                400,
                "InvalidParameter",
                "bbox must be west,south,east,north: four numbers, no depths",
            )
        f = current()
        return json_response(
            grid(
                f,
                bbox,
                params(req, f),
                months(req.query_params.get("datetime")),
                depths(req, f),
            )
        )

    @r.get("/collections/climatology/radius")
    async def radius(req: Request) -> Response:
        f = current()
        q = req.query_params
        x, y = parse_point(q.get("coords"))
        metres = parse_within(q.get("within"), q.get("within-units"))
        names = params(req, f)
        zs = depths(req, f, one=True)
        ms = months(q.get("datetime"))
        xs, ys = cells_within(f, x, y, metres)
        if xs.size * len(ms) > MAX_CELLS:
            raise ApiError(400, "TooLarge", "request covers too many cells")
        mm = np.repeat(np.array(ms, dtype=np.float64), xs.size)
        level = None if zs is None else np.full(mm.size, zs[0])
        places = np.column_stack([xs, ys] if zs is None else [xs, ys, np.full(xs.size, zs[0])])
        return json_response(
            {
                "type": "Coverage",
                "domain": {
                    "type": "Domain",
                    "domainType": "MultiPointSeries",
                    "axes": {
                        "t": {"values": [month_time(m) for m in ms]},
                        "composite": {
                            "dataType": "tuple",
                            "coordinates": ["x", "y"] if zs is None else ["x", "y", "z"],
                            "values": places.tolist(),
                        },
                    },
                    "referencing": [],
                },
                "parameters": parameter_defs(f, names),
                "ranges": {
                    n: {
                        "type": "NdArray",
                        "dataType": "float",
                        "axisNames": ["t", "composite"],
                        "shape": [len(ms), int(xs.size)],
                        "values": f.value(
                            n, np.tile(ys, len(ms)), np.tile(xs, len(ms)), mm, level
                        ).tolist(),
                    }
                    for n in names
                },
            }
        )

    @r.get("/collections/climatology/trajectory")
    async def trajectory(req: Request) -> Response:
        f = current()
        q = req.query_params
        timed, points = parse_line(q.get("coords"))
        when = q.get("datetime")
        if timed:
            if when:
                raise ApiError(
                    400, "InvalidParameter", "datetime is not used when each point has a time"
                )
            times = [to_iso(p[2]) for p in points]
            ms = [
                int(np.datetime64(math.floor(p[2]), "s").astype("datetime64[M]").astype(np.int64))
                % 12
                + 1
                for p in points
            ]
        else:
            if not when or "/" in when:
                raise ApiError(
                    400, "InvalidParameter", "a path without times needs datetime as one time"
                )
            ms = [_month(when)] * len(points)
            times = [month_time(m) for m in ms]
        names = params(req, f)
        zs = depths(req, f, one=True)
        if len(points) > MAX_CELLS:
            raise ApiError(400, "TooLarge", "request covers too many cells")
        xs = np.array([p[0] for p in points])
        ys = np.array([p[1] for p in points])
        level = None if zs is None else np.full(len(points), zs[0])
        deep = [] if zs is None else [zs[0]]
        return json_response(
            {
                "type": "Coverage",
                "domain": {
                    "type": "Domain",
                    "domainType": "Trajectory",
                    "axes": {
                        "composite": {
                            "dataType": "tuple",
                            "coordinates": ["t", "x", "y"] if zs is None else ["t", "x", "y", "z"],
                            "values": [
                                [t, p[0], p[1], *deep] for t, p in zip(times, points, strict=True)
                            ],
                        },
                    },
                    "referencing": [],
                },
                "parameters": parameter_defs(f, names),
                "ranges": {
                    n: {
                        "type": "NdArray",
                        "dataType": "float",
                        "axisNames": ["composite"],
                        "shape": [len(points)],
                        "values": f.value(
                            n, ys, xs, np.array(ms, dtype=np.float64), level
                        ).tolist(),
                    }
                    for n in names
                },
            }
        )
