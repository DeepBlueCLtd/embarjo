"""Basemap collections (contract §2.7) and the climatology EDR collection (§2.8).

The climatology is served by our own code over the synthetic field, the documented
fallback, until the scientists' NetCDF arrives; then pygeoapi serves it through public
configuration only (AGENTS.md). Responses match the mock's (mock/src/routes/reference.ts).
"""

from __future__ import annotations

import json
import re
from functools import cache
from typing import Any

import numpy as np
from starlette.requests import Request
from starlette.responses import Response

from .. import climatology
from ..core import Core, resource_root
from ..errors import ApiError
from ..web import Routes, json_response

BASEMAPS = ("ne-coastline", "ne-land")
_POINT = re.compile(r"^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$", re.I)
_POLYGON = re.compile(r"^POLYGON\s*\(\((.+)\)\)$", re.I)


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


def params(req: Request) -> list[str]:
    p = req.query_params.get("parameter-name")
    names = p.split(",") if p else list(climatology.VARIABLES)
    for n in names:
        if n not in climatology.VARIABLES:
            raise ApiError(400, "InvalidParameter", f"unknown parameter {n}")
    return names


def parameter_defs(names: list[str]) -> dict[str, Any]:
    return {
        n: {
            "type": "Parameter",
            "description": {"en": climatology.VARIABLES[n]["title"]},
            "unit": {"symbol": climatology.VARIABLES[n]["unit"]},
            "observedProperty": {"label": {"en": n}},
        }
        for n in names
    }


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


def grid(bbox: list[float], names: list[str], ms: list[int]) -> dict[str, Any]:
    xs = np.arange(np.floor(bbox[0]) + 0.5, bbox[2] + 0.5 + 1e-9, 1.0)
    ys = np.arange(np.floor(bbox[1]) + 0.5, bbox[3] + 0.5 + 1e-9, 1.0)
    if len(xs) * len(ys) * len(ms) > 500_000:
        raise ApiError(400, "TooLarge", "request covers too many cells")
    mm, yy, xx = np.meshgrid(np.array(ms, dtype=np.float64), ys, xs, indexing="ij")
    ranges = {
        n: {
            "type": "NdArray",
            "dataType": "float",
            "axisNames": ["t", "y", "x"],
            "shape": [len(ms), len(ys), len(xs)],
            "values": climatology.value(n, yy.ravel(), xx.ravel(), mm.ravel()).tolist(),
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
                "t": {"values": [month_time(m) for m in ms]},
            },
            "referencing": [],
        },
        "parameters": parameter_defs(names),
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

    @r.get("/collections/climatology")
    async def meta(_req: Request) -> Response:
        return json_response(
            {
                "id": "climatology",
                "title": "Climatology (synthetic until the scientists' NetCDF is installed)",
                "extent": {
                    "spatial": {"bbox": [[-180, -90, 180, 90]]},
                    "temporal": {
                        "interval": [["2000-01-15T00:00:00Z", "2000-12-15T00:00:00Z"]],
                        "values": [month_time(m) for m in range(1, 13)],
                    },
                },
                "x-uuv-climatology-version": core.climatology["version"],
                "data_queries": {"position": {}, "area": {}, "cube": {}},
                "parameter_names": parameter_defs(list(climatology.VARIABLES)),
                "output_formats": ["CoverageJSON"],
                "links": [{"href": "/collections/climatology", "rel": "self"}],
            }
        )

    @r.get("/collections/climatology/position")
    async def position(req: Request) -> Response:
        x, y = parse_point(req.query_params.get("coords"))
        names = params(req)
        ms = months(req.query_params.get("datetime"))
        m = np.array(ms, dtype=np.float64)
        return json_response(
            {
                "type": "Coverage",
                "domain": {
                    "type": "Domain",
                    "domainType": "PointSeries",
                    "axes": {
                        "x": {"values": [x]},
                        "y": {"values": [y]},
                        "t": {"values": [month_time(v) for v in ms]},
                    },
                    "referencing": [],
                },
                "parameters": parameter_defs(names),
                "ranges": {
                    n: {
                        "type": "NdArray",
                        "dataType": "float",
                        "axisNames": ["t"],
                        "shape": [len(ms)],
                        "values": climatology.value(
                            n, np.full(len(ms), y), np.full(len(ms), x), m
                        ).tolist(),
                    }
                    for n in names
                },
            }
        )

    @r.get("/collections/climatology/area")
    async def area(req: Request) -> Response:
        q = req.query_params
        return json_response(
            grid(parse_polygon_bbox(q.get("coords")), params(req), months(q.get("datetime")))
        )

    @r.get("/collections/climatology/cube")
    async def cube(req: Request) -> Response:
        try:
            bbox = [float(v) for v in (req.query_params.get("bbox") or "").split(",")]
        except ValueError:
            bbox = []
        if len(bbox) != 4:
            raise ApiError(400, "InvalidParameter", "bbox must be west,south,east,north")
        return json_response(grid(bbox, params(req), months(req.query_params.get("datetime"))))
