"""Landing page, conformance, OpenAPI, collections and queryables (contract §1, §3)."""

from __future__ import annotations

from typing import Any

from starlette.requests import Request
from starlette.responses import Response

from .. import API_VERSION
from ..core import Core
from ..errors import ApiError
from ..levels import LEVELS
from ..web import Routes, json_response

CONFORMANCE = [
    "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
    "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
    "http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/queryables",
    "http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/filter",
    "http://www.opengis.net/spec/ogcapi-features-4/1.0/conf/create-replace-delete",
    "http://www.opengis.net/spec/cql2/1.0/conf/basic-cql2",
    "http://www.opengis.net/spec/cql2/1.0/conf/advanced-comparison-operators",
    "http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions",
    "http://www.opengis.net/spec/cql2/1.0/conf/basic-spatial-functions-plus",
    "http://www.opengis.net/spec/cql2/1.0/conf/property-property",
    "http://www.opengis.net/spec/cql2/1.0/conf/arithmetic",
    "http://www.opengis.net/spec/cql2/1.0/conf/temporal-functions",
    "http://www.opengis.net/spec/cql2/1.0/conf/cql2-json",
    "http://www.opengis.net/spec/cql2/1.0/conf/cql2-text",
    "http://www.opengis.net/spec/ogcapi-edr-1/1.0/conf/core",
    "http://www.opengis.net/spec/ogcapi-edr-1/1.0/conf/covjson",
    "http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/core",
    "http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/json",
    "http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/job-list",
    "http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/dismiss",
    "http://www.opengis.net/spec/ogcapi-processes-1/1.0/conf/async-execute",
]


def link(href: str, rel: str, title: str | None = None) -> dict[str, str]:
    out = {"href": href, "rel": rel, "type": "application/json"}
    if title:
        out["title"] = title
    return out


def _collections() -> list[dict[str, Any]]:
    base: list[dict[str, Any]] = [
        {
            "id": "datasets",
            "title": "Dataset catalogue",
            "description": "One feature per imported trip",
            "itemType": "feature",
        },
        {
            "id": "observations",
            "title": "Observations (one row per sensor pack reading)",
            "itemType": "feature",
        },
        *[
            {"id": name, "title": f"Observations, {s} s overview level", "itemType": "feature"}
            for s, name in LEVELS
        ],
        {"id": "annotations", "title": "Annotations", "itemType": "feature"},
        {"id": "tags", "title": "Tag vocabulary", "itemType": "feature"},
        {"id": "models", "title": "Model registry", "itemType": "feature"},
        {
            "id": "ne-coastline",
            "title": "Natural Earth coastline (low detail)",
            "itemType": "feature",
        },
        {"id": "ne-land", "title": "Natural Earth land (low detail)", "itemType": "feature"},
        {
            "id": "climatology",
            "title": "Climatology (EDR)",
            "description": "Monthly means; synthetic until the scientists' NetCDF is installed",
        },
    ]
    for c in base:
        c["links"] = [link(f"/collections/{c['id']}", "self")]
        if c["id"] != "climatology":
            c["links"].append(link(f"/collections/{c['id']}/items", "items"))
    return base


COLLECTIONS = _collections()
OBSERVATION_IDS = {"observations", *(name for _, name in LEVELS)}

OPENAPI_PATHS = [
    "/",
    "/conformance",
    "/collections",
    "/collections/{collectionId}",
    "/collections/{collectionId}/items",
    "/collections/{collectionId}/queryables",
    "/processes",
    "/processes/{processId}/execution",
    "/jobs",
    "/jobs/{jobId}",
]


def register(r: Routes, core: Core) -> None:
    @r.get("/")
    async def landing(_req: Request) -> Response:
        return json_response(
            {
                "title": "UUV Display Retrofit",
                "description": "Local analysis service for recorded trip data",
                "x-uuv-api-version": API_VERSION,
                "x-uuv-verification": core.settings.verification,
                "links": [
                    link("/", "self"),
                    link("/conformance", "conformance"),
                    link("/collections", "data"),
                    link("/openapi", "service-desc"),
                    link("/processes", "http://www.opengis.net/def/rel/ogc/1.0/processes"),
                ],
            }
        )

    @r.get("/conformance")
    async def conformance(_req: Request) -> Response:
        return json_response({"conformsTo": CONFORMANCE})

    @r.get("/openapi")
    async def openapi(_req: Request) -> Response:
        return json_response(
            {
                "openapi": "3.0.3",
                "info": {"title": "UUV Display Retrofit API", "version": API_VERSION},
                "paths": {p: {} for p in OPENAPI_PATHS},
            }
        )

    @r.get("/collections")
    async def collections(_req: Request) -> Response:
        return json_response({"collections": COLLECTIONS, "links": [link("/collections", "self")]})

    @r.get("/collections/{id}")
    async def collection(req: Request) -> Response:
        cid = req.path_params["id"]
        c = next((x for x in COLLECTIONS if x["id"] == cid), None)
        if c is None:
            raise ApiError(404, "NotFound", f"collection {cid} not found")
        return json_response(c)

    @r.get("/collections/{id}/queryables")
    async def queryables(req: Request) -> Response:
        with core.lock:
            return json_response(
                _queryables(core, req.path_params["id"], req.query_params.get("dataset"))
            )


def _queryables(core: Core, cid: str, dataset: str | None) -> dict[str, Any]:
    props: dict[str, Any] = {}
    if cid in OBSERVATION_IDS:
        props["time"] = {"type": "string", "format": "date-time", "title": "Time (UTC)"}
        props["geometry"] = {"type": "string", "format": "geometry-point", "title": "Position"}
        records = [
            d
            for d in core.datasets.values()
            if d["status"] != "deleted_annotations_retained" and (not dataset or d["id"] == dataset)
        ]
        if dataset and not records:
            raise ApiError(404, "NotFound", f"dataset {dataset} not found")
        packs = sorted({p["id"] for d in records for p in d.get("packs", [])})
        props["pack"] = {"type": "string", "title": "Sensor pack", "enum": packs}
        for d in records:
            for name, p in d["parameters"].items():
                q: dict[str, Any] = {
                    "type": "string" if p["kind"] in ("categorical", "text") else "number",
                    "title": p["title"],
                    "x-uuv-unit": p["unit"],
                    "x-uuv-kind": p["kind"],
                    "x-uuv-group": p["group"],
                }
                if p.get("model"):
                    q["x-uuv-model"] = p["model"]
                    q["x-uuv-model-version"] = p["model_version"]
                props[name] = q
    elif cid == "annotations":
        props = {
            "time_start": {"type": "string", "format": "date-time", "title": "Start (UTC)"},
            "time_end": {"type": "string", "format": "date-time", "title": "End (UTC)"},
            "note": {"type": "string", "title": "Note"},
            "tags": {"type": "string", "title": "Tags"},
            "source": {"type": "string", "title": "Source"},
            "model": {"type": "string", "title": "Model"},
            "geometry": {"type": "string", "format": "geometry-any", "title": "Extent"},
        }
    elif not any(c["id"] == cid for c in COLLECTIONS):
        raise ApiError(404, "NotFound", f"collection {cid} not found")
    return {
        "$schema": "https://json-schema.org/draft/2019-09/schema",
        "$id": f"/collections/{cid}/queryables",
        "type": "object",
        "title": cid,
        "properties": props,
    }
