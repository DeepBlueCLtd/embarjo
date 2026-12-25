"""datasets, annotations, tags and models collections (contract §2.1, §2.4 to §2.6)."""

from __future__ import annotations

import csv
import io
from decimal import Decimal
from typing import Any

import numpy as np
from starlette.requests import Request
from starlette.responses import Response

from ..core import Core, dataset_hashes
from ..cql2 import Env, Evaluator, NullEnv, NumEnv, SetEnv, validate
from ..errors import ApiError
from ..jobs import BUILD_PROCESSES, JobEngine
from ..timeutil import from_iso, now_iso
from ..web import Routes, json_response, read_json

Doc = dict[str, Any]

ANNOTATION_QUERYABLES = {"time_start", "time_end", "note", "tags", "source", "model", "geometry"}
CSV_HEADER = [
    "id", "source", "model", "model_version", "pack", "time_start", "time_end",
    "bbox_west", "bbox_south", "bbox_east", "bbox_north", "geometry_wkt",
    "tags", "note", "dataset_key", "created", "modified",
]  # fmt: skip
HIDDEN = {"bbox", "parameters", "built_with", "created"}


def dataset_feature(core: Core, jobs: JobEngine, d: Doc) -> Doc:
    job = jobs.job_for(d["id"])
    b = d.get("bbox")
    geometry = (
        {
            "type": "Polygon",
            "coordinates": [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]],
        }
        if b
        else None
    )
    props = {k: v for k, v in d.items() if k not in HIDDEN}
    props["stale"] = core.is_stale(d)
    props["job"] = job["jobID"] if job else None
    props["build_kind"] = BUILD_PROCESSES[job["processID"]] if job else None
    return {"type": "Feature", "id": d["id"], "geometry": geometry, "properties": props}


def page(features: list[Any], req: Request) -> Doc:
    limit = int(req.query_params.get("limit", 1000))
    offset = int(req.query_params.get("offset", 0))
    chunk = features[offset : offset + limit]
    return {
        "type": "FeatureCollection",
        "features": chunk,
        "numberMatched": len(features),
        "numberReturned": len(chunk),
        "links": [],
    }


def annotation_feature(core: Core, a: Doc) -> Doc:
    props = {k: v for k, v in a.items() if k != "geometry"}
    props["orphaned"] = core.is_orphaned(a)
    return {"type": "Feature", "id": a["id"], "geometry": a.get("geometry"), "properties": props}


def _points(g: Doc | None) -> list[list[float]]:
    if not g:
        return []
    if g["type"] == "Point":
        return [g["coordinates"]]
    if g["type"] == "Polygon":
        return list(g["coordinates"][0])
    return list(g["coordinates"])


def centroid(g: Doc | None) -> tuple[float, float]:
    pts = _points(g)
    if not pts:
        return np.nan, np.nan
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)


def bbox(g: Doc | None) -> list[float | None]:
    pts = _points(g)
    if not pts:
        return [None, None, None, None]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [min(xs), min(ys), max(xs), max(ys)]


def csv_number(v: float | None) -> str:
    """A number as the contract writes it in CSV: the shortest text that reads back as the
    same number, a whole number without a decimal point, never an exponent."""
    if v is None:
        return ""
    d = Decimal(repr(float(v)))
    text = format(d, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def wkt(g: Doc | None) -> str:
    """The geometry as well-known text (contract §2.4), every ring and point kept."""
    if not g:
        return ""

    def point(p: list[float]) -> str:
        return f"{csv_number(p[0])} {csv_number(p[1])}"

    def line(pts: list[list[float]]) -> str:
        return "(" + ", ".join(point(p) for p in pts) + ")"

    kind, c = g["type"], g["coordinates"]
    if kind == "Point":
        return f"POINT ({point(c)})"
    if kind == "LineString":
        return f"LINESTRING {line(c)}"
    if kind == "Polygon":
        return "POLYGON (" + ", ".join(line(ring) for ring in c) + ")"
    return ""


def annotations_csv(rows: list[Doc]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(CSV_HEADER)
    for a in rows:
        w.writerow(
            [
                "" if v is None else v
                for v in [
                    a["id"], a["source"], a["model"], a["model_version"], a.get("pack"),
                    a["time_start"], a["time_end"],
                    *(csv_number(v) for v in bbox(a.get("geometry"))),
                    wkt(a.get("geometry")),
                    ";".join(a["tags"]), a["note"], ";".join(a["dataset_key"]),
                    a["created"], a["modified"],
                ]
            ]
        )  # fmt: skip
    return buf.getvalue()


def _annotation_lookup(rows: list[Doc]) -> Any:
    def t(name: str) -> NumEnv:
        v = np.array([from_iso(a[name]) if a[name] else np.nan for a in rows], dtype=np.float64)
        return NumEnv(v, v)

    def s(values: list[frozenset[str]]) -> SetEnv:
        return SetEnv(values)

    cent = np.array([centroid(a.get("geometry")) for a in rows], dtype=np.float64).reshape(-1, 2)

    def lookup(name: str) -> Env | None:
        if name in ("time_start", "time_end"):
            return t(name)
        if name == "note":
            return s([frozenset([a["note"]]) for a in rows])
        if name == "tags":
            return s([frozenset(x.lower() for x in a["tags"]) for a in rows])
        if name == "source":
            return s([frozenset([a["source"]]) for a in rows])
        if name == "model":
            return s([frozenset([a["model"]]) if a["model"] else frozenset() for a in rows])
        if name == "__lon":
            return NumEnv(cent[:, 0], cent[:, 0])
        if name == "__lat":
            return NumEnv(cent[:, 1], cent[:, 1])
        if name == "geometry":
            return NullEnv()
        return None

    return lookup


def validate_annotation(core: Core, body: Any) -> Doc:
    p = body.get("properties") if isinstance(body, dict) else None
    if (
        not isinstance(p, dict)
        or not isinstance(p.get("dataset_key"), list)
        or not p["dataset_key"]
    ):
        raise ApiError(
            400, "InvalidAnnotation", "properties.dataset_key must list the source file hashes"
        )
    if not p.get("time_start") and not body.get("geometry"):
        raise ApiError(
            400, "InvalidAnnotation", "an annotation needs a time range, an area, or both"
        )
    if (p.get("time_start") is None) != (p.get("time_end") is None):
        raise ApiError(400, "InvalidAnnotation", "time_start and time_end go together")
    try:
        if p.get("time_start") and from_iso(p["time_end"]) < from_iso(p["time_start"]):
            raise ApiError(400, "InvalidAnnotation", "time_end is before time_start")
    except ValueError as e:
        raise ApiError(400, "InvalidAnnotation", str(e)) from e
    tags = p.get("tags")
    if not isinstance(tags, list) or any(not isinstance(t, str) or not t.strip() for t in tags):
        raise ApiError(400, "InvalidAnnotation", "tags must be non-empty strings")
    if core.dataset_for_key(p["dataset_key"]) is None:
        raise ApiError(400, "InvalidAnnotation", "no dataset holds the given dataset_key")
    return p


def canonical_tags(core: Core, tags: list[str]) -> list[str]:
    """Tag matching is case-insensitive (FR-46): reuse the existing spelling."""
    existing: dict[str, str] = {}
    for a in core.annotations.values():
        for t in a["tags"]:
            existing[t.lower()] = t
    out: list[str] = []
    for t in (x.strip() for x in tags):
        c = existing.get(t.lower(), t)
        if not any(o.lower() == c.lower() for o in out):
            out.append(c)
    return out


def register(r: Routes, core: Core, jobs: JobEngine) -> None:
    @r.get("/collections/datasets/items")
    async def datasets(req: Request) -> Response:
        with core.lock:
            rows = sorted(core.datasets.values(), key=lambda d: d["created"])
            return json_response(page([dataset_feature(core, jobs, d) for d in rows], req))

    @r.get("/collections/datasets/items/{id}")
    async def dataset(req: Request) -> Response:
        did = req.path_params["id"]
        with core.lock:
            d = core.datasets.get(did)
            if d is None:
                raise ApiError(404, "NotFound", f"dataset {did} not found")
            return json_response(dataset_feature(core, jobs, d))

    async def list_annotations(req: Request) -> Response:
        q = req.query_params
        flt = None
        if req.method == "POST":
            flt = validate(
                await read_json(req),
                temporal=True,
                known=ANNOTATION_QUERYABLES,
                text={"note", "tags", "source", "model"},
            )
        with core.lock:
            rows = list(core.annotations.values())
            ds = q.get("dataset")
            if ds:
                d = core.datasets.get(ds)
                if d is None:
                    raise ApiError(404, "NotFound", f"dataset {ds} not found")
                hashes = dataset_hashes(d)
                rows = [a for a in rows if set(a["dataset_key"]) <= hashes]
            variant = q.get("variant") or None
            rows = [
                a
                for a in rows
                if a["variant"] == variant or (a["source"] == "manual" and a["variant"] is None)
            ]
            if q.get("orphaned") == "true":
                rows = [a for a in rows if core.is_orphaned(a)]
            if flt is not None and rows:
                keep = Evaluator(len(rows), _annotation_lookup(rows)).evaluate(flt).could
                rows = [a for a, k in zip(rows, keep, strict=True) if k]
            rows.sort(key=lambda a: (a["time_start"] or "", a["id"]))
            f = q.get("f", "json")
            if f == "csv":
                return Response(annotations_csv(rows), media_type="text/csv; charset=utf-8")
            if f != "json":
                raise ApiError(400, "InvalidParameter", f"f={f} is not supported; use json or csv")
            return json_response(page([annotation_feature(core, a) for a in rows], req))

    r.add("GET", "/collections/annotations/items", list_annotations)

    @r.route("POST", "/collections/annotations/items")
    async def create_annotation(req: Request) -> Response:
        if req.query_params.get("filter-lang") == "cql2-json":
            return await list_annotations(req)
        body = await read_json(req)
        with core.lock:
            p = validate_annotation(core, body)
            now = now_iso()
            aid = core.next_id("ann")
            rec = {
                "id": aid,
                "dataset_key": sorted(p["dataset_key"]),
                "variant": None,
                "time_start": p.get("time_start"),
                "time_end": p.get("time_end"),
                "geometry": body.get("geometry"),
                "note": p.get("note") or "",
                "tags": canonical_tags(core, p["tags"]),
                "source": "manual",
                "model": None,
                "model_version": None,
                "pack": None,
                "created": now,
                "modified": now,
            }
            core.annotations[aid] = rec
            core.save()
            return json_response(
                annotation_feature(core, rec),
                201,
                {"location": f"/collections/annotations/items/{aid}"},
            )

    def get_annotation(aid: str) -> Doc:
        a = core.annotations.get(aid)
        if a is None:
            raise ApiError(404, "NotFound", f"annotation {aid} not found")
        return a

    @r.get("/collections/annotations/items/{id}")
    async def read_annotation(req: Request) -> Response:
        with core.lock:
            return json_response(annotation_feature(core, get_annotation(req.path_params["id"])))

    @r.route("PUT", "/collections/annotations/items/{id}")
    async def replace_annotation(req: Request) -> Response:
        body = await read_json(req)
        with core.lock:
            a = get_annotation(req.path_params["id"])
            if a["source"] == "model":
                raise ApiError(403, "ModelAnnotation", "model annotations cannot be edited (FR-47)")
            p = validate_annotation(core, body)
            a.update(
                {
                    "dataset_key": sorted(p["dataset_key"]),
                    "time_start": p.get("time_start"),
                    "time_end": p.get("time_end"),
                    "geometry": body.get("geometry"),
                    "note": p.get("note") or "",
                    "tags": canonical_tags(core, p["tags"]),
                    "modified": now_iso(),
                }
            )
            core.save()
            return json_response(annotation_feature(core, a))

    @r.route("DELETE", "/collections/annotations/items/{id}")
    async def delete_annotation(req: Request) -> Response:
        with core.lock:
            a = get_annotation(req.path_params["id"])
            if a["source"] == "model":
                raise ApiError(
                    403, "ModelAnnotation", "model annotations cannot be deleted (FR-47)"
                )
            del core.annotations[a["id"]]
            core.save()
        return Response(status_code=204)

    @r.get("/collections/tags/items")
    async def tags(req: Request) -> Response:
        with core.lock:
            counts: dict[str, int] = {}
            for a in core.annotations.values():
                for t in a["tags"]:
                    counts[t] = counts.get(t, 0) + 1
        features = [
            {
                "type": "Feature",
                "id": tag,
                "geometry": None,
                "properties": {"tag": tag, "usage_count": n},
            }
            for tag, n in sorted(counts.items(), key=lambda kv: kv[0].lower())
        ]
        return json_response(page(features, req))

    @r.get("/collections/models/items")
    async def models(req: Request) -> Response:
        with core.lock:
            features = [
                {
                    "type": "Feature",
                    "id": f"{m['name']}@{m['version']}",
                    "geometry": None,
                    "properties": m,
                }
                for m in core.registry_view()
            ]
        return json_response(page(features, req))
