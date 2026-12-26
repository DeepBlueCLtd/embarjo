"""observations and the overview-level collections (contract §2.2, §2.3)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlencode

import numpy as np
from starlette.requests import Request
from starlette.responses import Response

from ..arrow import Column, arrow_response
from ..core import Core
from ..cql2 import Env, Evaluator, NullEnv, NumEnv, SetEnv, validate
from ..datafile import Reader, Rows, build_level_from, concat_rows
from ..errors import ApiError
from ..levels import (
    LEVELS,
    RAW_FILTER_MAX_SECONDS,
    ROW_LIMIT,
    Level,
    concat_levels,
    take_level,
)
from ..timeutil import to_iso
from ..web import Routes, json_response, read_json

Doc = dict[str, Any]


def _instant(s: str, whole: str) -> float:
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError as e:
        raise ApiError(
            400, "InvalidParameter", f'datetime "{whole}" is not an ISO 8601 instant or interval'
        ) from e
    if d.tzinfo is None:
        d = d.replace(tzinfo=UTC)
    return d.timestamp()


def parse_datetime(value: str | None) -> tuple[float, float]:
    if not value:
        return -np.inf, np.inf
    parts = value.split("/")
    if len(parts) == 1:
        x = _instant(parts[0], value)
        return x, x
    lo = -np.inf if parts[0] in ("", "..") else _instant(parts[0], value)
    hi = np.inf if parts[1] in ("", "..") else _instant(parts[1], value)
    return lo, hi


@dataclass
class Query:
    dataset: str
    variant: str | None
    datetime: tuple[float, float]
    properties: list[str] | None
    limit: int
    offset: int
    format: str
    raw_filter: bool
    filter: Doc | None


async def parse_query(core: Core, collection: str, req: Request) -> Query:
    p = req.query_params
    dataset = p.get("dataset")
    if not dataset:
        raise ApiError(400, "MissingParameter", "dataset is required")
    try:
        limit = int(p.get("limit", "10000"))
    except ValueError:
        limit = 0
    if limit < 1 or limit > ROW_LIMIT:
        raise ApiError(400, "InvalidParameter", f"limit must be an integer from 1 to {ROW_LIMIT}")
    offset = int(p.get("offset", "0"))
    f = p.get("f", "json")
    if f not in ("json", "arrow"):
        raise ApiError(400, "InvalidParameter", f"f={f} is not supported; use json or arrow")
    sortby = p.get("sortby")
    if sortby and sortby not in ("time", "+time", "time,pack", "+time,+pack"):
        raise ApiError(400, "InvalidParameter", "only sortby=time (then pack) is supported")
    raw: Any = None
    if req.method == "POST":
        lang = p.get("filter-lang")
        if lang and lang != "cql2-json":
            raise ApiError(400, "InvalidParameter", "POST bodies must be CQL2-JSON")
        raw = await read_json(req)
    elif p.get("filter"):
        raise ApiError(
            400, "UnsupportedFilterLanguage", "send filters as CQL2-JSON by POST (contract §5)"
        )
    raw_filter = p.get("raw-filter") == "true"
    if raw_filter and collection == "observations":
        raise ApiError(400, "InvalidParameter", "raw-filter applies to overview levels only")
    with core.lock:
        record = core.datasets.get(dataset)
        if record is None or record["status"] == "deleted_annotations_retained":
            raise ApiError(404, "NotFound", f"dataset {dataset} not found")
        known = {"time", "geometry", "pack", *record["parameters"]}
        text = {"pack"} | {
            k for k, v in record["parameters"].items() if v["kind"] in ("categorical", "text")
        }
    props = [x for x in p["properties"].split(",") if x] if p.get("properties") else None
    for prop in props or []:
        if prop not in known:
            raise ApiError(400, "UnknownProperty", f'property "{prop}" is not in dataset {dataset}')
    return Query(
        dataset,
        p.get("variant"),
        parse_datetime(p.get("datetime")),
        props,
        limit,
        offset,
        f,
        raw_filter,
        None if raw is None else validate(raw, temporal=False, known=known, text=text),
    )


def load_data(core: Core, q: Query) -> tuple[Reader, list[str]]:
    """The dataset file, open for reading (the caller closes it), and its parameters."""
    with core.lock:
        record = core.datasets[q.dataset]
        if q.variant and not any(v["id"] == q.variant for v in record["variants"]):
            raise ApiError(404, "NotFound", f"variant {q.variant} not found in dataset {q.dataset}")
        params = list(record["parameters"])
        reader = core.reader(q.dataset, q.variant)
    if reader is None:
        raise ApiError(409, "NotBuilt", f"dataset {q.dataset} has no built version yet")
    return reader, params


def filter_properties(expr: Any) -> set[str]:
    """Every property a filter names."""
    if isinstance(expr, dict):
        if len(expr) == 1 and isinstance(expr.get("property"), str):
            return {expr["property"]}
        return set().union(*(filter_properties(v) for v in expr.values()))
    if isinstance(expr, list):
        return set().union(*(filter_properties(v) for v in expr))
    return set()


def page_of(matched: int, found: int, q: Query) -> tuple[int, int]:
    """Which of a batch's ``found`` matches fall on the page asked for, given the
    ``matched`` before the batch: a half-open range into the batch's matches."""
    return max(q.offset - matched, 0), min(q.offset + q.limit - matched, found)


def _sets(arr: np.ndarray) -> list[frozenset[str]]:
    return [frozenset() if v is None else frozenset([str(v)]) for v in arr]


def row_lookup(rows: Rows) -> Any:
    def lookup(name: str) -> Env | None:
        if name == "time":
            return NumEnv(rows.time, rows.time)
        if name == "pack":
            return SetEnv(_sets(rows.pack))
        if name == "__lon":
            return NumEnv(rows.lon, rows.lon)
        if name == "__lat":
            return NumEnv(rows.lat, rows.lat)
        if name in rows.numeric:
            v = rows.numeric[name]
            return NumEnv(v, v)
        if name in rows.text:
            return SetEnv(_sets(rows.text[name]))
        if name == "geometry":
            return NullEnv()
        return None

    return lookup


def bucket_lookup(level: Level) -> Any:
    def lookup(name: str) -> Env | None:
        if name == "time":
            return NumEnv(level.start, level.start + level.seconds - 1)
        if name == "pack":
            return SetEnv(_sets(level.pack))
        if name in ("__lon", "__lat"):
            # Only the mean position is stored: the bucket's rows may lie anywhere.
            anywhere = np.full(level.lon.shape, np.inf)
            return NumEnv(-anywhere, anywhere)
        c = level.columns.get(name)
        if c is None:
            return NullEnv() if name == "geometry" else None
        if c["kind"] == "continuous":
            return NumEnv(c["min"], c["max"], c["values"] < level.n)
        if c["kind"] == "circular":
            missing = np.isnan(c["cmean"])
            return NumEnv(
                np.where(missing, np.nan, 0.0),
                np.where(missing, np.nan, 360.0),
                c["values"] < level.n,
            )
        counted = np.array([sum(x.values()) for x in c["counts"]], dtype=np.int64)
        return SetEnv([frozenset(x.keys()) for x in c["counts"]], counted < level.n)

    return lookup


def next_link(req: Request, q: Query, matched: int) -> list[Doc]:
    if q.offset + q.limit >= matched:
        return []
    params = dict(req.query_params)
    params["offset"] = str(q.offset + q.limit)
    return [{"href": f"{req.url.path}?{urlencode(params)}", "rel": "next"}]


def _null(x: float) -> float | None:
    return None if np.isnan(x) else float(x)


def _matching_rows(q: Query, reader: Reader, names: list[str]) -> tuple[Rows, int]:
    """The page of rows that satisfy the filter and how many rows do, reading the window a
    batch at a time. Once the page is full only the filter's own columns are read."""
    assert q.filter is not None
    lo, hi = q.datetime
    needs = sorted(filter_properties(q.filter))
    parts: list[Rows] = []
    matched = 0
    skip = 0  # rows at the time `lo` that an earlier scan has already counted
    wanted: list[str] | None = [*names, *needs]
    while True:
        full = False
        last = lo
        for rows in reader.rows(lo, hi, wanted if wanted is not None else needs):
            fresh = rows.slice(skip, len(rows)) if skip else rows
            skip = 0
            if not len(fresh):
                continue
            idx = np.flatnonzero(Evaluator(len(fresh), row_lookup(fresh)).evaluate(q.filter).could)
            a, b = page_of(matched, len(idx), q)
            if wanted is not None and b > a:
                parts.append(_only(fresh.take(idx[a:b]), names))
            matched += len(idx)
            last = float(rows.time[-1])
            if wanted is not None and matched >= q.offset + q.limit:
                full, skip = True, int(np.count_nonzero(rows.time == last))
                break
        if not full:
            break
        lo, wanted = last, None
    return (concat_rows(parts) if parts else reader.empty_rows(names)), matched


def _only(rows: Rows, names: list[str]) -> Rows:
    keep = set(names)
    return Rows(
        rows.time, rows.lat, rows.lon,
        {k: v for k, v in rows.numeric.items() if k in keep},
        {k: v for k, v in rows.text.items() if k in keep},
        rows.pack,
    )  # fmt: skip


def raw_response(q: Query, reader: Reader, params: list[str], req: Request) -> Response:
    names = [
        n
        for n in (q.properties or params)
        if n not in ("time", "geometry", "pack") and (n in reader.numeric or n in reader.text)
    ]
    if q.filter is None:
        matched = reader.count_rows(*q.datetime)
        parts = list(reader.rows(*q.datetime, names, limit=q.limit, offset=q.offset))
        r = concat_rows(parts) if parts else reader.empty_rows(names)
    else:
        r, matched = _matching_rows(q, reader, names)
    idx = np.arange(len(r))
    headers = {"x-uuv-number-matched": str(matched)}
    if q.format == "arrow":
        cols: list[Column] = [
            ("time", "time", r.time[idx]),
            ("pack", "text", r.pack[idx]),
            ("lon", "number", r.lon[idx]),
            ("lat", "number", r.lat[idx]),
        ]
        for n in names:
            if n in r.numeric:
                cols.append((n, "number", r.numeric[n][idx]))
            else:
                cols.append((n, "text", r.text[n][idx]))
        return arrow_response(cols, headers)
    features = []
    for i in idx.tolist():
        props: Doc = {
            "dataset": q.dataset,
            "pack": str(r.pack[i]),
            "time": to_iso(float(r.time[i])),
        }
        for n in names:
            props[n] = _null(r.numeric[n][i]) if n in r.numeric else r.text[n][i]
        features.append(
            {
                "type": "Feature",
                "id": f"{q.dataset}:{r.pack[i]}:{_js_number(r.time[i])}",
                "geometry": {"type": "Point", "coordinates": [float(r.lon[i]), float(r.lat[i])]},
                "properties": props,
            }
        )
    return json_response(
        {
            "type": "FeatureCollection",
            "features": features,
            "numberMatched": matched,
            "numberReturned": len(features),
            "links": next_link(req, q, matched),
        },
        200,
        headers,
    )


def _js_number(x: float) -> str:
    f = float(x)
    return str(int(f)) if f.is_integer() else repr(f)


def _exact_level(q: Query, reader: Reader, seconds: int, names: list[str]) -> Level:
    """contract §2.3: filter raw rows first, then aggregate; only for short windows. The
    rows are read and filtered a batch at a time, and only what the level keeps is held."""
    assert q.filter is not None
    span = reader.span()
    # An open end is the trip's own end, so the window is never longer than the trip.
    lo = max(q.datetime[0], span[0]) if span else 0.0
    hi = min(q.datetime[1], span[1]) if span else 0.0
    if not hi - lo <= RAW_FILTER_MAX_SECONDS:
        raise ApiError(
            400,
            "WindowTooLong",
            f"raw-filter is only offered for windows up to {RAW_FILTER_MAX_SECONDS // 86400} days",
        )
    expr = q.filter
    wanted = [*names, *sorted(filter_properties(expr))]

    def kept() -> Any:
        for rows in reader.rows(*q.datetime, wanted):
            keep = Evaluator(len(rows), row_lookup(rows)).evaluate(expr).could
            yield _only(rows.take(keep), names)

    kinds = {k: reader.kinds[k] for k in names}
    return build_level_from(kept(), kinds, seconds, reader.empty_rows(names))


def level_response(q: Query, reader: Reader, collection: str, req: Request) -> Response:
    seconds = next(s for s, n in LEVELS if n == collection)
    names = [n for n in (q.properties or list(reader.kinds)) if n in reader.kinds]
    # Buckets that overlap the window: start - s < bucket start <= end, whole seconds or not.
    after, hi = q.datetime[0] - seconds, q.datetime[1]
    mode = "bucket"
    if q.filter is not None and q.raw_filter:
        whole = _exact_level(q, reader, seconds, names)
        mode = "exact"
        a = int(np.searchsorted(whole.start, after, side="right"))
        b = int(np.searchsorted(whole.start, hi, side="right"))
        matched = b - a
        level = take_level(whole, np.arange(a, b)[q.offset : q.offset + q.limit])
    elif q.filter is not None:
        wanted = [*names, *sorted(filter_properties(q.filter))]
        parts: list[Level] = []
        matched = 0
        for batch in reader.level(seconds, after, hi, wanted):
            found = np.flatnonzero(
                Evaluator(len(batch.start), bucket_lookup(batch)).evaluate(q.filter).could
            )
            a, b = page_of(matched, len(found), q)
            if b > a:
                parts.append(take_level(batch, found[a:b]))
            matched += len(found)
        level = concat_levels(parts) if parts else reader.empty_level(seconds, wanted)
    else:
        matched = reader.count_buckets(seconds, after, hi)
        parts = list(reader.level(seconds, after, hi, names, limit=q.limit, offset=q.offset))
        level = concat_levels(parts) if parts else reader.empty_level(seconds, names)
    idx = np.arange(len(level.start))
    headers = {"x-uuv-filter-mode": mode, "x-uuv-number-matched": str(matched)}
    if q.format == "arrow":
        cols: list[Column] = [
            ("bucket_start", "time", level.start[idx]),
            ("pack", "text", level.pack[idx]),
            ("bucket_seconds", "int", np.full(len(idx), seconds)),
            ("n", "int", level.n[idx]),
            ("lon", "number", level.lon[idx]),
            ("lat", "number", level.lat[idx]),
        ]
        for n in names:
            c = level.columns[n]
            if c["kind"] == "continuous":
                cols += [(f"{n}_{k}", "number", c[k][idx]) for k in ("min", "max", "mean")]
            elif c["kind"] == "circular":
                cols += [(f"{n}_{k}", "number", c[k][idx]) for k in ("cmean", "cspread")]
            else:
                cols.append((f"{n}_mode", "text", [c["mode"][g] for g in idx]))
                cols.append((f"{n}_counts", "text", [_counts_json(c["counts"][g]) for g in idx]))
        return arrow_response(cols, headers)
    features = []
    for g in idx.tolist():
        props: Doc = {
            "dataset": q.dataset,
            "pack": str(level.pack[g]),
            "bucket_start": to_iso(float(level.start[g])),
            "bucket_seconds": seconds,
            "n": int(level.n[g]),
        }
        for n in names:
            c = level.columns[n]
            if c["kind"] == "continuous":
                for k in ("min", "max", "mean"):
                    props[f"{n}_{k}"] = _null(c[k][g])
            elif c["kind"] == "circular":
                for k in ("cmean", "cspread"):
                    props[f"{n}_{k}"] = _null(c[k][g])
            else:
                props[f"{n}_mode"] = c["mode"][g]
                props[f"{n}_counts"] = c["counts"][g]
        features.append(
            {
                "type": "Feature",
                "id": f"{q.dataset}:{level.pack[g]}:{seconds}:{_js_number(level.start[g])}",
                "geometry": {
                    "type": "Point",
                    "coordinates": [float(level.lon[g]), float(level.lat[g])],
                },
                "properties": props,
            }
        )
    return json_response(
        {
            "type": "FeatureCollection",
            "features": features,
            "numberMatched": matched,
            "numberReturned": len(features),
            "links": next_link(req, q, matched),
        },
        200,
        headers,
    )


def _counts_json(c: dict[str, int]) -> str:
    return json.dumps(c, separators=(",", ":"), ensure_ascii=False)


OBSERVATION_COLLECTIONS = ["observations", *(name for _, name in LEVELS)]


def register(r: Routes, core: Core) -> None:
    for collection in OBSERVATION_COLLECTIONS:

        async def handler(req: Request, collection: str = collection) -> Response:
            q = await parse_query(core, collection, req)
            reader, params = load_data(core, q)
            with reader:
                if collection == "observations":
                    return raw_response(q, reader, params, req)
                return level_response(q, reader, collection, req)

        r.add("GET", f"/collections/{collection}/items", handler)
        r.add("POST", f"/collections/{collection}/items", handler)
