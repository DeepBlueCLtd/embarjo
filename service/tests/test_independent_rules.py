"""More of the real service's answers against the second calculator (VV-15): models,
climatology, alignment, annotations, run variants, Arrow, arithmetic and spatial filters,
the preview, the dataset id and the 31-day limit.

As in ``test_independent_answers.py``, no expected value comes from the service:
``oracle.py`` works each out the long way from the trip's files, the specification and the
model documents. Every trip is SYNTHETIC: invented positions, times and values.
"""

from __future__ import annotations

import io
import json
import math
import random
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pyarrow as pa
import pytest
from embarjo_service.app import create_app
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from . import oracle
from .conftest import ORIGIN
from .test_behaviour import core_of, rebuild
from .test_independent_answers import (
    HEADER,
    MAPPING,
    Subject,
    close,
    import_folder,
    key,
    stamp,
    time_ms,
    write_awkward_trip,
)
from .test_service import add_model, execute, wait


@dataclass
class Modelled(Subject):
    preview: dict[str, Any] = field(default_factory=dict)
    folder: Path = Path()

    def annotations(
        self, body: dict[str, Any] | None = None, **params: Any
    ) -> list[dict[str, Any]]:
        params = {"dataset": self.id, "limit": 10000, **params}
        path = "/collections/annotations/items"
        if body is None:
            r = self.client.get(path, params=params)
        else:
            r = self.client.post(path, params={**params, "filter-lang": "cql2-json"}, json=body)
        assert r.status_code == 200, r.text
        found: list[dict[str, Any]] = r.json()["features"]
        return found


def service(root: Path, edr_url: str, *, seed_models: bool) -> Settings:
    return Settings(
        user_data=root / "user",
        data_roots=[root / "trips"],
        hang_seconds=30,
        seed_models=seed_models,
        edr_url=edr_url,
    )


@pytest.fixture(scope="module", params=[None, "613"], ids=["whole", "sliced"])
def modelled(
    request: pytest.FixtureRequest, tmp_path_factory: pytest.TempPathFactory, edr_url: str
) -> Iterator[Modelled]:
    """The awkward trip built with the two example models that ship registered, in one
    piece and 613 rows at a time. The preview is taken before the import."""
    with pytest.MonkeyPatch.context() as patch:
        if request.param:
            patch.setenv("EMBARJO_SLICE_ROWS", request.param)
        else:
            patch.delenv("EMBARJO_SLICE_ROWS", raising=False)
        root = tmp_path_factory.mktemp("modelled")
        folder = root / "trips" / "awkward"
        write_awkward_trip(folder)
        kinds = oracle.read_mapping(MAPPING)
        trip = oracle.read_trip(folder, kinds)
        with TestClient(create_app(service(root, edr_url, seed_models=True)), base_url=ORIGIN) as c:
            preview = execute(c, "trip-preview", {"folder": str(folder)})
            assert preview.status_code == 200, preview.text
            dataset = import_folder(c, folder)
            assert {m["name"]: m["outcome"] for m in dataset["models"]} == {
                "surface_temp": "ok",
                "front_detector": "ok",
            }
            s = Modelled(c, dataset, trip, kinds, [], preview.json(), folder)
            s.raw, _ = s.items("observations")
            yield s


def by_pack(rows: list[oracle.Row]) -> dict[str, list[oracle.Row]]:
    out: dict[str, list[oracle.Row]] = {}
    for r in rows:
        out.setdefault(r.pack, []).append(r)
    return out


def expected_models(rows: list[oracle.Row]) -> tuple[dict[tuple[str, int], Any], list[Any]]:
    """Surface-equivalent temperature and gradient per row, and the fronts, from the model
    documents, pack by pack."""
    values: dict[tuple[str, int], Any] = {}
    fronts = []
    for pack, mine in by_pack(rows).items():
        surface = [oracle.surface_temp(r.values["temperature"], r.values["pressure"]) for r in mine]
        gradients, found = oracle.front_detector(
            [(r.time, s, r.lat, r.lon) for r, s in zip(mine, surface, strict=True)]
        )
        for r, s, g in zip(mine, surface, gradients, strict=True):
            values[pack, r.time] = (s, g)
        fronts += [(pack, f) for f in found]
    return values, fronts


# --- identity and preview -----------------------------------------------------------------


def test_the_dataset_id_comes_from_the_file_hashes_alone(modelled: Modelled) -> None:
    """[FR-03] [FR-14] the id is worked out again from the sorted SHA-256 of the files, and
    every annotation is linked to the trip by those hashes."""
    assert modelled.id == oracle.dataset_id(modelled.folder)
    hashes = oracle.file_hashes(modelled.folder)
    assert len(hashes) == 6
    found = modelled.annotations()
    assert found and all(a["properties"]["dataset_key"] == hashes for a in found)


def test_the_preview_is_the_first_and_last_timed_line_of_each_file(modelled: Modelled) -> None:
    """[FR-02] [FR-68] spans, estimated rows, and the gaps and overlaps between files, from
    a reading of every line; the estimate differs from the import's count as stated."""
    packs, boundaries = oracle.quick_look(modelled.folder)
    got = modelled.preview
    assert [
        {**p, "time_start": time_ms(p["time_start"]), "time_end": time_ms(p["time_end"])}
        for p in got["packs"]
    ] == packs
    assert got["boundaries"] == boundaries
    assert [(b["kind"], b["seconds"]) for b in boundaries] == [
        ("gap", 40.0),
        ("overlap", 3.0),
        ("overlap", 10.0),
    ]
    counted = {p["id"]: p["rows"] for p in modelled.dataset["packs"]}
    assert {p["id"]: p["estimated_rows"] - counted[p["id"]] for p in packs} == {
        "a1": 3,
        "b2": 10,
        "pack10": 0,
    }


# --- climatology --------------------------------------------------------------------------


def test_climatology_is_the_nearest_cell_of_the_month(modelled: Modelled) -> None:
    """[FR-67] [FR-12] on every row the climatology value is the synthetic field at the
    nearest cell centre for the row's UTC month, at the level nearest the row's own depth;
    a row with no depth has none. Provisional: FR-67 is still proposed."""
    levels = set()
    for f, row in zip(modelled.raw, modelled.trip.rows, strict=True):
        depth = row.values.get("depth")
        want = oracle.synthetic_climatology("temperature", row.lat, row.lon, row.time, depth)
        assert close(f["properties"]["climatology__temperature"], want), f["id"]
        levels.add(oracle.level_for(oracle.SYNTHETIC_LEVELS, depth))
    assert len(levels) > 1, "the trip must reach more than one level"
    assert {math.floor(r.lon) for r in modelled.trip.rows} == {179, 180, -180}


EDGES = [
    # time, lat, lon: a month end, the equator, cell edges, the 180° meridian and a pole
    ("2026-02-28T23:59:58Z", -0.4, 9.2),
    ("2026-02-28T23:59:59Z", 0.0, 10.0),
    ("2026-03-01T00:00:00Z", -0.0001, 9.9999),
    ("2026-03-01T00:00:01Z", -33.0, -70.0),
    ("2026-03-01T00:00:02Z", 59.9999, 180.0),
    ("2026-03-01T00:00:03Z", 60.0, -180.0),
    ("2026-03-01T00:00:04Z", 90.0, 0.0),
    ("2026-03-01T00:00:05Z", -90.0, 179.9999),
    ("2026-03-01T00:00:06Z", 45.5, -0.5),
    ("2026-03-01T00:00:07Z", -77.0, 33.0),
]


def test_climatology_at_cell_edges_a_month_end_and_the_equator(
    tmp_path: Path, edr_url: str
) -> None:
    """[FR-67] [FR-12] positions exactly on a cell edge take the larger cell, the season
    turns over at the equator, the month is the UTC month of each row, and the anomaly
    follows. Provisional: FR-67 is still proposed."""
    folder = tmp_path / "trips" / "edges"
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    lines = [
        f"{t},{lat},{lon},{12 + i / 8},41,20,90,1.5,20,survey,1"
        for i, (t, lat, lon) in enumerate(EDGES)
    ]
    (folder / "P1_1.csv").write_text("\n".join([HEADER, *lines]) + "\n", encoding="utf-8")
    with TestClient(
        create_app(service(tmp_path, edr_url, seed_models=False)), base_url=ORIGIN
    ) as c:
        d = import_folder(c, folder)
        assert d["quarantined"] == []
        r = c.get("/collections/observations/items", params={"dataset": d["id"]})
        got = [f["properties"] for f in r.json()["features"]]
    want = [
        oracle.synthetic_climatology("temperature", lat, lon, time_ms(t), 20)  # every row at 20 m
        for t, lat, lon in EDGES
    ]
    assert [p["climatology__temperature"] for p in got] == pytest.approx(want, abs=1e-9)
    assert len(set(want)) == len(want)
    for i, p in enumerate(got):
        value = want[i]
        assert value is not None and close(
            p["climatology__temperature_anomaly"], 12 + i / 8 - value
        )


# --- the example models -------------------------------------------------------------------


def test_the_example_models_give_what_their_documents_define(modelled: Modelled) -> None:
    """[FR-22] [FR-72] [NFR-07] [V-14] every row's surface-equivalent temperature and
    gradient are those the model documents define, per pack, whether the trip is built in
    one piece or in slices. Provisional: FR-72 is still proposed."""
    values, _ = expected_models(modelled.trip.rows)
    seen = 0
    for f in modelled.raw:
        p = f["properties"]
        surface, gradient = values[key(f)]
        assert close(p["surface_temp__temperature"], surface), f["id"]
        assert close(p["front_detector__gradient"], gradient, tol=1e-7), f["id"]
        seen += gradient is not None
    assert seen > 20000


def test_model_annotations_are_the_fronts_the_document_defines(modelled: Modelled) -> None:
    """[FR-47] [FR-77] [FR-22] each front's pack, start, end, note and rectangle."""
    _, fronts = expected_models(modelled.trip.rows)
    got = [a for a in modelled.annotations() if a["properties"]["source"] == "model"]
    assert len(got) == len(fronts) >= 3
    want = sorted(fronts, key=lambda pf: (pf[1].start, pf[0]))
    got.sort(key=lambda a: (time_ms(a["properties"]["time_start"]), a["properties"]["pack"]))
    for a, (pack, front) in zip(got, want, strict=True):
        p = a["properties"]
        assert (p["pack"], p["model"], p["model_version"], p["tags"], p["variant"]) == (
            pack,
            "front_detector",
            "1.0.0",
            [],
            None,
        )
        assert (time_ms(p["time_start"]), time_ms(p["time_end"])) == (front.start, front.end)
        assert p["note"] == (
            f"Front: surface-equivalent temperature changed by {front.peak:.2f} °C over 300 s"
        )
        lats = [lat for lat, _ in front.positions]
        lons = [lon for _, lon in front.positions]
        ring = a["geometry"]["coordinates"][0]
        assert ring[0] == ring[-1] and len(ring) == 5
        assert (min(x for x, _ in ring), max(x for x, _ in ring)) == (min(lons), max(lons))
        assert (min(y for _, y in ring), max(y for _, y in ring)) == (min(lats), max(lats))


# --- Arrow --------------------------------------------------------------------------------


def arrow_rows(r: Any) -> list[dict[str, Any]]:
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/vnd.apache.arrow.stream")
    table = pa.ipc.open_stream(io.BytesIO(r.content)).read_all()
    rows: list[dict[str, Any]] = table.to_pylist()
    return rows


def same(a: Any, b: Any) -> bool:
    if isinstance(a, float) and isinstance(b, float):
        return a == b or (math.isnan(a) and math.isnan(b))
    return bool(a == b)


@pytest.mark.parametrize("collection", ["observations", "observations-1m"])
def test_arrow_answers_are_the_json_answers_value_for_value(
    modelled: Modelled, collection: str
) -> None:
    """[FR-05] [AR-05] the client's default format carries the same items, in the same
    order, with the same values, missing where JSON is null, for a window, a filter and a
    choice of parameters."""
    f = {"op": ">", "args": [{"property": "depth"}, 18]}
    cases: list[dict[str, Any]] = [
        {},
        {"datetime": "2026-03-02T07:00:00.500Z/2026-03-02T07:40:00Z"},
        {"properties": "mode,temperature,front_detector__gradient", "offset": 5, "limit": 7000},
    ]
    for params in cases:
        for body in (None, f):
            features, r = modelled.items(collection, body, **params)
            query = {"dataset": modelled.id, "limit": 200000, **params, "f": "arrow"}
            path = f"/collections/{collection}/items"
            if body is None:
                a = modelled.client.get(path, params=query)
            else:
                query["filter-lang"] = "cql2-json"
                a = modelled.client.post(path, params=query, json=body)
            rows = arrow_rows(a)
            assert a.headers["x-uuv-number-matched"] == r.headers["x-uuv-number-matched"]
            assert len(rows) == len(features) > 0
            for row, feature in zip(rows, features, strict=True):
                p = feature["properties"]
                when = row.pop("time", None) or row.pop("bucket_start")
                assert int(when.timestamp() * 1000 + 0.5) == key(feature)[1]
                lon, lat = feature["geometry"]["coordinates"]
                assert (row.pop("lon"), row.pop("lat")) == (lon, lat)
                names = [n for n in p if n not in ("dataset", "time", "bucket_start")]
                assert list(row) == ["pack", *[n for n in names if n != "pack"]] or set(row) == set(
                    names
                )
                for name in names:
                    got, want = row[name], p[name]
                    if name.endswith("_counts"):
                        got = json.loads(got)
                    assert same(got, want), (feature["id"], name, got, want)


# --- arithmetic and spatial filters -------------------------------------------------------

MEASURED = ["temperature", "depth", "pressure", "turbidity_ntu", "conductivity"]


def expression(rnd: random.Random, depth: int) -> Any:
    if depth == 0 or rnd.random() < 0.35:
        if rnd.random() < 0.7:
            return {"property": rnd.choice(MEASURED)}
        return round(rnd.uniform(-5, 30), 2)
    op = rnd.choice(["+", "-", "*", "/"])
    left = expression(rnd, depth - 1)
    right = expression(rnd, depth - 1)
    if op == "/":  # division by zero has its own test
        right = rnd.choice([{"property": "speed"}, 4, -2.5])
    return {"op": op, "args": [left, right]}


def arithmetic_filter(rnd: random.Random) -> dict[str, Any]:
    op = rnd.choice(["+", "-", "*", "/"])
    left = {"op": op, "args": [expression(rnd, 2), {"property": "speed"} if op == "/" else 1.0]}
    if rnd.random() < 0.25:
        lo, hi = sorted([round(rnd.uniform(0, 40), 2), round(rnd.uniform(0, 40), 2)])
        return {"op": "between", "args": [left, lo, hi]}
    right = expression(rnd, 1) if rnd.random() < 0.5 else round(rnd.uniform(0, 40), 2)
    return {"op": rnd.choice(["<", "<=", ">", ">="]), "args": [left, right]}


def test_arithmetic_in_a_filter_is_worked_out_row_by_row(modelled: Modelled) -> None:
    """[FR-32] sums, differences, products and quotients of parameters and numbers, and one
    parameter compared with another, keep the rows a row-by-row calculation keeps; a row
    with a missing operand is dropped."""
    rnd = random.Random(8)
    rows = modelled.trip.rows
    some = 0
    for _ in range(80):
        f = arithmetic_filter(rnd)
        got, _ = modelled.items("observations", f, properties="mode")
        want = [(r.pack, r.time) for r in rows if oracle.matches(r, f) is True]
        assert [key(x) for x in got] == want, f
        some += bool(want) and len(want) < len(rows)
    assert some > 25
    prop = {"property": "temperature"}
    f = {"op": ">", "args": [prop, {"property": "depth"}]}
    less = {"op": "<=", "args": [prop, {"property": "depth"}]}
    more = int(modelled.items("observations", f, limit=1)[1].headers["x-uuv-number-matched"])
    rest = int(modelled.items("observations", less, limit=1)[1].headers["x-uuv-number-matched"])
    missing = sum(r.values["temperature"] is None for r in rows)
    assert missing > 300 and more + rest + missing == len(rows)


def test_dividing_by_zero_gives_no_value(modelled: Modelled) -> None:
    """[FR-32] [FR-66] a row whose divisor is zero is dropped, as for a missing value, by a
    comparison, by its opposite and under not; a divisor that is zero on some rows drops
    those rows only; and on a level no bucket with a matching row is lost."""
    rows = modelled.trip.rows
    buckets = oracle.build_level(rows, 600, modelled.kinds)
    by_zero = {"op": "/", "args": [{"property": "temperature"}, 0]}
    depth = sorted(r.values["depth"] for r in rows if isinstance(r.values["depth"], float))
    common = max(set(depth), key=depth.count)
    assert depth.count(common) > 5
    sometimes = {
        "op": "/",
        "args": [
            {"property": "temperature"},
            {"op": "-", "args": [{"property": "depth"}, common]},
        ],
    }
    filters: list[dict[str, Any]] = [
        {"op": ">", "args": [by_zero, 1]},
        {"op": "<=", "args": [by_zero, 1]},
        {"op": "not", "args": [{"op": ">", "args": [by_zero, 1]}]},
        {"op": ">", "args": [sometimes, 0]},
        {"op": "<=", "args": [sometimes, 0]},
        {"op": "between", "args": [sometimes, -3, 3]},
    ]
    kept = []
    for f in filters:
        got, _ = modelled.items("observations", f, properties="mode")
        want = [(r.pack, r.time) for r in rows if oracle.matches(r, f) is True]
        assert [key(x) for x in got] == want, f
        kept.append(len(want))
        level, _ = modelled.items("observations-10m", f)
        must = {(b.pack, b.start) for b in buckets if any(oracle.matches(x, f) for x in b.rows)}
        assert must <= {key(x) for x in level}, f
    assert kept[:3] == [0, 0, 0] and all(n > 1000 for n in kept[3:])
    with_both = sum(
        isinstance(r.values["temperature"], float) and isinstance(r.values["depth"], float)
        for r in rows
    )
    zero = sum(
        isinstance(r.values["temperature"], float) and r.values["depth"] == common for r in rows
    )
    assert kept[3] + kept[4] == with_both - zero


def shapes(rnd: random.Random) -> Iterator[dict[str, Any]]:
    """Boxes and polygons over the track, which runs from 179.96°E across the 180° meridian
    to 179.96°W between 10.0°N and 10.08°N."""
    for _ in range(40):
        side = rnd.choice([(179.95, 180.0), (-180.0, -179.95)])
        x = sorted(rnd.uniform(*side) for _ in range(2))
        y = sorted(rnd.uniform(9.99, 10.09) for _ in range(2))
        roll = rnd.randrange(4)
        if roll == 0:
            yield {"bbox": [x[0], y[0], x[1], y[1]]}
        elif roll == 1:  # a triangle
            pts = [[rnd.uniform(*side), rnd.uniform(9.99, 10.09)] for _ in range(3)]
            yield {"type": "Polygon", "coordinates": [[*pts, pts[0]]]}
        elif roll == 2:  # an L shape
            mx, my = (x[0] + x[1]) / 2, (y[0] + y[1]) / 2
            ring = [[x[0], y[0]], [x[1], y[0]], [x[1], my], [mx, my], [mx, y[1]], [x[0], y[1]]]
            yield {"type": "Polygon", "coordinates": [[*ring, ring[0]]]}
        else:  # a rectangle with a hole
            qx, qy = (x[1] - x[0]) / 4, (y[1] - y[0]) / 4
            outer = [[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]], [x[0], y[0]]]
            hole = [
                [x[0] + qx, y[0] + qy],
                [x[0] + qx, y[1] - qy],
                [x[1] - qx, y[1] - qy],
                [x[1] - qx, y[0] + qy],
                [x[0] + qx, y[0] + qy],
            ]
            yield {"type": "Polygon", "coordinates": [outer, hole]}


def test_an_area_filter_keeps_the_rows_inside_the_area(modelled: Modelled) -> None:
    """[FR-32] boxes, triangles, L shapes and rectangles with holes keep the rows whose
    position a point-by-point test puts inside, alone and under and, or, not."""
    rnd = random.Random(9)
    rows = modelled.trip.rows
    some = 0
    for shape in shapes(rnd):
        f: dict[str, Any] = {"op": "s_intersects", "args": [{"property": "geometry"}, shape]}
        if rnd.random() < 0.4:
            other = {"op": ">", "args": [{"property": "temperature"}, 13.0]}
            f = {"op": rnd.choice(["and", "or"]), "args": [f, {"op": "not", "args": [other]}]}
        got, _ = modelled.items("observations", f, properties="mode")
        want = [(r.pack, r.time) for r in rows if oracle.matches(r, f) is True]
        assert [key(x) for x in got] == want, f
        some += bool(want) and len(want) < len(rows)
    assert some > 15


def test_filters_with_arithmetic_or_an_area_never_lose_a_bucket(modelled: Modelled) -> None:
    """[FR-66] [FR-32] on a level, every bucket holding a row such a filter is true for is
    returned."""
    rnd = random.Random(10)
    buckets = oracle.build_level(modelled.trip.rows, 600, modelled.kinds)
    area = [{"op": "s_intersects", "args": [{"property": "geometry"}, s]} for s in shapes(rnd)]
    for f in [*[arithmetic_filter(rnd) for _ in range(40)], *area]:
        got, r = modelled.items("observations-10m", f)
        assert r.headers["x-uuv-filter-mode"] == "bucket"
        must = {(b.pack, b.start) for b in buckets if any(oracle.matches(x, f) for x in b.rows)}
        assert must <= {key(x) for x in got}, f


def test_the_edge_of_an_area_is_inside_it(modelled: Modelled) -> None:
    """[FR-32] a row exactly on the edge or corner of a box is kept, and the same rectangle
    written as a polygon keeps the same rows. The track reaches 179.97°E, 180° and
    10.01°N, 10.04°N exactly."""
    rows = modelled.trip.rows
    w, s, e, n = 179.97, 10.01, 180.0, 10.04
    box = {"bbox": [w, s, e, n]}
    polygon = {"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]}
    on_edge = [r for r in rows if (r.lon, r.lat) in ((w, s), (e, n))]
    assert len(on_edge) == 6
    answers = []
    for shape in (box, polygon):
        f = {"op": "s_intersects", "args": [{"property": "geometry"}, shape]}
        got, _ = modelled.items("observations", f, properties="mode")
        want = [(r.pack, r.time) for r in rows if oracle.matches(r, f) is True]
        assert [key(x) for x in got] == want
        answers.append(want)
    assert answers[0] == answers[1]
    assert {(r.pack, r.time) for r in on_edge} <= set(answers[0])


# --- alignment ----------------------------------------------------------------------------

PACK_MATCH = '''"""SYNTHETIC test model: reports which reading of packs p2 and p3 was matched."""

import numpy as np
from embarjo_helper import Chunk, Context, Result, align

DESCRIPTOR = {
    "name": "pack_match",
    "version": "1.0.0",
    "inputs": ["depth"],
    "outputs": [
        {"name": "second", "unit": "m", "kind": "continuous"},
        {"name": "third", "unit": "m", "kind": "continuous"},
    ],
    "annotations": [],
    "seed": 0,
    "scope": "multi",
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    al = align(chunk)
    missing = np.full(len(al), np.nan)
    return Result(
        outputs={
            "second": al["p2", "depth"] if "p2" in al.values else missing,
            "third": al["p3", "depth"] if "p3" in al.values else missing,
        }
    )
'''
#: Pack p3's clock against p1's, in ms, changing every 97 readings: both ends of the
#: tolerance, just inside, just outside, and well inside.
OFFSETS = (-500, -499, 499, 501, 600, 0, 250, -250)


def write_alignment_trip(folder: Path) -> dict[str, list[tuple[int, float]]]:
    """Three packs of 10 300 readings, so a 10 000-row chunk edge falls inside. Each
    reading's depth is a serial number, so an output names the reading that was matched.
    p2 runs half a second behind p1 (every p1 reading sits exactly between two of p2's)
    and has readings missing; p3 wanders across the tolerance."""
    rnd = random.Random(11)
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    base = time_ms("2026-03-02T06:00:00Z")
    packs: dict[str, list[tuple[int, float]]] = {"p1": [], "p2": [], "p3": []}
    for i in range(10_300):
        if not 3000 <= i < 3050:
            packs["p1"].append((base + i * 1000, float(i)))
        if rnd.random() > 0.2 and not 6000 <= i < 6003:
            packs["p2"].append((base + i * 1000 + 500, 100_000.0 + i))
        if rnd.random() > 0.05:
            packs["p3"].append((base + i * 1000 + OFFSETS[i // 97 % 8], 200_000.0 + i))
    for pack, readings in packs.items():
        lines = [f"{stamp(t)},10.0,20.0,13,41,20,90,1.5,{d:.0f},survey,1" for t, d in readings]
        text = "\n".join([HEADER, *lines]) + "\n"
        (folder / f"{pack}_1.csv").write_text(text, encoding="utf-8")
    return packs


def matched(t: int, readings: list[tuple[int, float]], near: dict[int, list[int]]) -> float | None:
    """The depth of the reading nearest ``t`` within half a second, trying every reading
    within a few seconds of it."""
    candidates = sorted({i for s in range(t // 1000 - 3, t // 1000 + 4) for i in near.get(s, [])})
    best = oracle.nearest_reading(t, [readings[i][0] for i in candidates], 500)
    return None if best is None else readings[candidates[best]][1]


@pytest.mark.parametrize("slice_rows", [None, "613"], ids=["whole", "sliced"])
def test_packs_are_matched_to_the_nearest_reading_within_half_a_second(
    tmp_path: Path, edr_url: str, monkeypatch: pytest.MonkeyPatch, slice_rows: str | None
) -> None:
    """[FR-23] [FR-71] [NFR-07] through a real build with a multi-pack model: the nearest
    reading within the tolerance, the earlier of two equally near, a reading exactly at
    the tolerance, none beyond it, one reading matched to two moments, across a chunk
    edge and whatever the slices. The 0.5 s tolerance itself is still proposed."""
    if slice_rows:
        monkeypatch.setenv("EMBARJO_SLICE_ROWS", slice_rows)
    else:
        monkeypatch.delenv("EMBARJO_SLICE_ROWS", raising=False)
    folder = tmp_path / "trips" / "packs"
    packs = write_alignment_trip(folder)
    settings = service(tmp_path, edr_url, seed_models=False)
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        (settings.user_data / "models").mkdir(exist_ok=True)
        add_model(core_of(c), settings, "pack_match", PACK_MATCH)
        d = import_folder(c, folder)
        assert d["models"][0]["outcome"] == "ok", d["models"]
        r = c.get(
            "/collections/observations/items",
            params={
                "dataset": d["id"],
                "limit": 200000,
                "properties": "pack_match__second,pack_match__third",
            },
        )
        got = r.json()["features"]
    assert len(got) == sum(len(v) for v in packs.values())
    near: dict[str, dict[int, list[int]]] = {}
    for pack, readings in packs.items():
        near[pack] = {}
        for i, (t, _) in enumerate(readings):
            near[pack].setdefault(t // 1000, []).append(i)
    kinds = {"tie": 0, "edge": 0, "none": 0, "twice": 0}
    last: dict[str, float | None] = {"p2": None, "p3": None}
    for f in got:
        p = f["properties"]
        if p["pack"] != "p1":
            assert p["pack_match__second"] is None and p["pack_match__third"] is None
            continue
        t = time_ms(p["time"])
        for name, pack in (("pack_match__second", "p2"), ("pack_match__third", "p3")):
            want = matched(t, packs[pack], near[pack])
            assert p[name] == want, (p["time"], pack)
            times = {x for x, _ in packs[pack]}
            kinds["tie"] += t - 500 in times and t + 500 in times
            kinds["edge"] += (t - 500 in times) != (t + 500 in times) and want is not None
            kinds["none"] += want is None
            kinds["twice"] += want is not None and want == last[pack]
            last[pack] = want
    assert all(n > 50 for n in kinds.values()), kinds


# --- annotations --------------------------------------------------------------------------


def some_annotations(rnd: random.Random, hashes: list[str]) -> list[dict[str, Any]]:
    out = []
    for i in range(45):
        props: dict[str, Any] = {"dataset_key": hashes, "note": f"SYNTHETIC {i}", "tags": []}
        shape = rnd.randrange(4)
        geometry: dict[str, Any] | None = None
        if shape >= 1:
            x, y = rnd.uniform(179.95, 180.0), rnd.uniform(9.99, 10.09)
            geometry = {"type": "Point", "coordinates": [x, y]}
            if shape == 2:
                ring = [[x, y], [x + 0.02, y], [x + 0.01, y + 0.03], [x, y]]
                geometry = {"type": "Polygon", "coordinates": [ring]}
            if shape == 3:
                geometry = {"type": "LineString", "coordinates": [[x, y], [x - 0.03, y + 0.02]]}
        if shape == 0 or rnd.random() < 0.7:
            a = 1772431807000 + rnd.randrange(-600_000, 8_500_000)
            b = a + rnd.choice([0, 500, rnd.randrange(0, 3_000_000)])
            props["time_start"], props["time_end"] = stamp(a), stamp(b)
        out.append({"type": "Feature", "geometry": geometry, "properties": props})
    return out


def annotation_filter(
    rnd: random.Random, known: list[dict[str, Any]], depth: int
) -> dict[str, Any]:
    roll = rnd.random()
    if depth and roll < 0.3:
        parts = [annotation_filter(rnd, known, depth - 1) for _ in range(2)]
        return {"op": rnd.choice(["and", "or"]), "args": parts}
    if depth and roll < 0.4:
        return {"op": "not", "args": [annotation_filter(rnd, known, depth - 1)]}
    timed = [a["properties"] for a in known if a["properties"].get("time_start")]
    at = time_ms(rnd.choice(timed)[rnd.choice(["time_start", "time_end"])])
    at += rnd.choice([0, 0, 250, -700_000, 900_000])
    shape = rnd.randrange(5)
    own = {"interval": [{"property": "time_start"}, {"property": "time_end"}]}
    if shape == 0:
        op = rnd.choice(["<", "<=", ">", ">=", "="])
        name = rnd.choice(["time_start", "time_end"])
        return {"op": op, "args": [{"property": name}, {"timestamp": stamp(at)}]}
    if shape == 1:
        other = {"interval": [stamp(at), stamp(at + rnd.choice([0, 1000, 2_000_000]))]}
        return {"op": "t_intersects", "args": [own, other]}
    if shape == 2:
        op = rnd.choice(["t_before", "t_after"])
        return {"op": op, "args": [own, {"timestamp": stamp(at)}]}
    if shape == 3:
        return {"op": "isNull", "args": [{"property": "time_start"}]}
    x = sorted(rnd.uniform(179.94, 180.03) for _ in range(2))
    y = sorted(rnd.uniform(9.98, 10.12) for _ in range(2))
    area: dict[str, Any] = {"bbox": [x[0], y[0], x[1], y[1]]}
    if rnd.random() < 0.5:
        ring = [[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[0]]]
        area = {"type": "Polygon", "coordinates": [ring]}
    return {"op": "s_intersects", "args": [{"property": "geometry"}, area]}


def test_annotation_queries_find_what_a_search_of_every_annotation_finds(
    modelled: Modelled,
) -> None:
    """[FR-45] [FR-46] [FR-77] manual annotations come back as given, listed in time
    order, and 80 generated queries on time and area (alone and combined) return the
    annotations found by testing each one in turn."""
    rnd = random.Random(12)
    c = modelled.client
    given = some_annotations(rnd, oracle.file_hashes(modelled.folder))
    made = []
    for body in given:
        r = c.post("/collections/annotations/items", json=body)
        assert r.status_code == 201, r.text
        made.append(r.json()["id"])
    try:
        listed = modelled.annotations()
        mine = {a["id"]: a for a in listed if a["properties"]["source"] == "manual"}
        assert len(listed) == len(given) + 3 and list(mine) != sorted(mine)
        for ident, body in zip(made, given, strict=True):
            a, want = mine[ident], body["properties"]
            assert a["geometry"] == body["geometry"]
            p = a["properties"]
            assert (p["note"], p["tags"], p["pack"], p["model"]) == (want["note"], [], None, None)
            for end in ("time_start", "time_end"):
                assert (p[end] and time_ms(p[end])) == (want.get(end) and time_ms(want[end]))
        order = [
            (-1 if p["time_start"] is None else time_ms(p["time_start"]), p["id"])
            for p in (a["properties"] for a in listed)
        ]
        assert order == sorted(order)
        some = 0
        for _ in range(80):
            f = annotation_filter(rnd, listed, 2)
            got = [a["id"] for a in modelled.annotations(f)]
            want_ids = [
                a["id"]
                for a in listed
                if oracle.annotation_matches(a["properties"], a["geometry"], f) is True
            ]
            assert got == want_ids, f
            some += 0 < len(want_ids) < len(listed)
        assert some > 50
    finally:
        for ident in made:
            assert c.delete(f"/collections/annotations/items/{ident}").status_code == 204
    assert len(modelled.annotations()) == 3


# --- the 31-day limit ---------------------------------------------------------------------

DAY = 86_400_000


def test_exact_filtering_is_refused_beyond_31_days_measured_within_the_trip(
    tmp_path: Path, edr_url: str
) -> None:
    """[FR-34] [FR-74] on a 40-day trip: a window of exactly 31 days is filtered exactly,
    a millisecond more is refused, and an open or over-long window counts only the part
    inside the trip. Provisional: FR-74 is still proposed and the 31 days are under
    review."""
    first = time_ms("2026-01-01T00:00:00Z")
    last = first + 40 * DAY
    folder = tmp_path / "trips" / "long"
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    times = range(first, last + 1, DAY // 48)
    lines = [
        f"{stamp(t)},10.0,20.0,{10 + i % 7},41,20,90,1.5,20,survey,1" for i, t in enumerate(times)
    ]
    (folder / "P1_1.csv").write_text("\n".join([HEADER, *lines]) + "\n", encoding="utf-8")
    windows: list[tuple[int | None, int | None]] = [
        (None, None),
        (first, first + 31 * DAY),
        (first, first + 31 * DAY + 1),
        (first + 5 * DAY, first + 36 * DAY),
        (first + 5 * DAY - 1, first + 36 * DAY),
        (first - 20 * DAY, first + 31 * DAY),
        (first - 20 * DAY, first + 31 * DAY + 1),
        (last - 31 * DAY, last + 300 * DAY),
        (last - 31 * DAY - 1, last + 300 * DAY),
        (None, first + 31 * DAY),
        (None, first + 31 * DAY + 1),
        (last - 31 * DAY, None),
        (last - 31 * DAY - 1, None),
        (last - 3 * DAY, None),
        (first - 90 * DAY, first - 50 * DAY),
    ]
    f = {"op": ">=", "args": [{"property": "temperature"}, 13]}
    with TestClient(
        create_app(service(tmp_path, edr_url, seed_models=False)), base_url=ORIGIN
    ) as c:
        d = import_folder(c, folder)
        refused = []
        for a, b in windows:
            text = f"{stamp(a) if a is not None else '..'}/{stamp(b) if b is not None else '..'}"
            params = {"dataset": d["id"], "raw-filter": "true", "filter-lang": "cql2-json"}
            if (a, b) != (None, None):
                params["datetime"] = text
            r = c.post("/collections/observations-1h/items", params=params, json=f)
            inside = min(last if b is None else b, last) - max(first if a is None else a, first)
            assert r.status_code == (400 if inside > 31 * DAY else 200), (text, r.text[:200])
            if r.status_code == 400:
                assert r.json()["code"] == "WindowTooLong"
                refused.append(text)
            else:
                kept = [
                    t
                    for i, t in enumerate(times)
                    if (a is None or t >= a) and (b is None or t <= b) and 10 + i % 7 >= 13
                ]
                assert r.headers["x-uuv-filter-mode"] == "exact"
                assert sum(x["properties"]["n"] for x in r.json()["features"]) == len(kept)
        assert len(refused) == 7


# --- run variants (last: it rebuilds the dataset) -----------------------------------------


def test_a_run_variant_is_a_fresh_run_from_its_start_time(modelled: Modelled) -> None:
    """[FR-28] the variant holds the rows from its start time to its window's end; the
    models' answers there are those of the documents applied from a reset state, with
    their own fronts; measured values and the climatology comparison are the full run's,
    the full run is untouched, and a rebuild removes the variant."""
    c = modelled.client
    start, end = "2026-03-02T07:00:00.300Z", "2026-03-02T07:30:00Z"
    r = execute(
        c,
        "cold-start-run",
        {
            "dataset": modelled.id,
            "start_time": start,
            "window": ["2026-03-02T07:10:00Z", end],
            "label": "Synthetic variant",
        },
    )
    assert wait(c, r.headers["location"])["status"] == "successful"
    variant = c.get(f"/collections/datasets/items/{modelled.id}").json()["properties"]["variants"]
    assert [v["label"] for v in variant] == ["Synthetic variant"]
    vid = variant[0]["id"]

    inside = [r for r in modelled.trip.rows if time_ms(start) <= r.time <= time_ms(end)]
    values, fronts = expected_models(inside)
    full = {key(f): f["properties"] for f in modelled.raw}
    got, _ = modelled.items("observations", variant=vid)
    assert [key(f) for f in got] == [(r.pack, r.time) for r in inside]
    differ = 0
    for f in got:
        p = f["properties"]
        surface, gradient = values[key(f)]
        assert close(p["surface_temp__temperature"], surface), f["id"]
        assert close(p["front_detector__gradient"], gradient, tol=1e-7), f["id"]
        whole = full[key(f)]
        assert {k: v for k, v in p.items() if "__" not in k or k.startswith("climatology__")} == {
            k: v for k, v in whole.items() if "__" not in k or k.startswith("climatology__")
        }
        differ += p["front_detector__gradient"] != whole["front_detector__gradient"]
    assert differ > 500  # for five minutes the fresh run's window is shorter than the full run's

    found = [a["properties"] for a in modelled.annotations(variant=vid) if a["properties"]["model"]]
    assert all(p["variant"] == vid for p in found)
    assert sorted((p["pack"], time_ms(p["time_start"]), time_ms(p["time_end"])) for p in found) == (
        sorted((pack, f.start, f.end) for pack, f in fronts)
    )
    again, _ = modelled.items("observations")
    assert again == modelled.raw
    assert all(a["properties"]["variant"] is None for a in modelled.annotations())

    assert rebuild(c, modelled.id)["status"] == "successful"
    props = c.get(f"/collections/datasets/items/{modelled.id}").json()["properties"]
    assert props["variants"] == []
    gone = c.get("/collections/observations/items", params={"dataset": modelled.id, "variant": vid})
    assert gone.status_code == 404
    assert not [a for a in modelled.annotations() if a["properties"]["variant"]]
    rebuilt, _ = modelled.items("observations")
    assert rebuilt == modelled.raw
