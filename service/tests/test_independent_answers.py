"""The real service's answers against a second calculator and against invariants.

Expected values here never come from the service: ``oracle.py`` works them out from the
trip's CSV files by brute force, from the specification alone, and the invariants need no
expected value at all. A disagreement means the service, the oracle or the specification
is wrong; none of them is trusted over the others until someone has looked.

Every trip is SYNTHETIC: invented positions, times and values.
"""

from __future__ import annotations

import math
import random
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from embarjo_service.app import create_app
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from . import oracle
from .conftest import ORIGIN
from .test_service import execute, wait

MAPPING = Path(__file__).parents[2] / "contracts" / "reference" / "mapping.csv"
HEADER = (
    "Time,Latitude,Longitude,Température,Conductivity,Pressure,Heading,Speed,Depth,Mode,"
    "Turbidity (NTU)"
)
START_MS = 1772431807000  # 2026-03-02T06:10:07Z: no bucket boundary at the first row
SECONDS = 7900
MODES = ("survey", "transit", "loiter")


def stamp(ms: int) -> str:
    text = datetime.fromtimestamp(ms // 1000, UTC).strftime("%Y-%m-%dT%H:%M:%S")
    return f"{text}.{ms % 1000:03d}Z" if ms % 1000 else f"{text}Z"


def line(rnd: random.Random, i: int, offset_ms: int, *, awkward: bool) -> str:
    """One recorder line for second ``i``. The track crosses the 180° meridian and the
    heading swings through north, so plain averages of either would be wrong."""
    lon = 179.96 + i * 1e-5
    lon = lon - 360 if lon > 180 else lon
    temp = f"{13 + 2 * math.sin(i / 200) + rnd.gauss(0, 0.05):.4f}"
    mode = MODES[(i // 7 + rnd.randrange(2)) % 3]
    turbidity = f"{rnd.uniform(0, 5):.3f}"
    if awkward:
        roll = rnd.random()
        if roll < 0.02 or 5000 <= i < 5130:
            temp = ""
        elif roll < 0.03:
            temp = f"  {temp} "
        elif roll < 0.05:
            mode = ""
        elif roll < 0.06:
            mode = '"loiter, deep"'
        elif roll < 0.07:
            mode = '"survey"'
        elif roll < 0.12:
            turbidity = ""
    return ",".join(
        [
            stamp(START_MS + i * 1000 + offset_ms),
            f"{10 + i * 1e-5:.6f}",
            f"{lon:.6f}",
            temp,
            f"{41 + rnd.gauss(0, 0.2):.3f}",
            f"{20 + 15 * math.sin(i / 500):.2f}",
            f"{(355 + i * 0.01 + rnd.gauss(0, 20)) % 360:.2f}",
            f"{1.5 + rnd.gauss(0, 0.1):.3f}",
            f"{20 + 15 * math.sin(i / 500) + rnd.gauss(0, 0.3):.2f}",
            mode,
            turbidity,
        ]
    )


def write_awkward_trip(folder: Path) -> None:
    """Three packs with every awkward case the import rules name: a pack starting late and
    0.4 s behind, a gap, exact repeats, unreadable lines, missing values, quoted fields,
    blank lines, CRLF line ends, mixed-case names and numbers that sort wrongly as text."""
    rnd = random.Random(20261224)
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")

    a = [line(rnd, i, 0, awkward=True) for i in range(SECONDS)]
    first = a[:3000]
    first[100:100] = ["garbage", "   ", "yesterday" + a[110][20:]]
    first[400:400] = [a[50].replace(",survey", ",transit").replace(",loiter", ",survey")]
    for at, column, bad in ((900, 1, "91.0"), (1200, 2, ""), (1500, 3, "abc"), (1800, 10, "nan")):
        cells = a[at + 5].split(",")
        cells[column] = bad
        first[at:at] = [",".join(cells)]
    (folder / "A1_2.csv").write_text("\n".join([HEADER, *first]) + "\n", encoding="utf-8")
    second = a[3040:5500]  # 40 s missing after the first file
    (folder / "A1_10.csv").write_bytes(("\r\n".join([HEADER, *second]) + "\r\n").encode())
    third = [*second[-3:], *a[5500:]]  # the recorder repeats its last three lines
    (folder / "A1_11.csv").write_text("\n".join([HEADER, *third]) + "\n", encoding="utf-8")

    b = [line(rnd, i, 400, awkward=True) for i in range(95, SECONDS)]
    part = b[:4000]
    part[2000:2000] = [part[1990]]  # a repeat inside a file is not an exact repeat
    (folder / "b2_0001.csv").write_text("\n".join([HEADER, *part]) + "\n", encoding="utf-8")
    cells = b[3990].split(",")
    cells[4] = "40.000"
    rest = [",".join(cells), *b[4000:]]  # goes back in time and matches no earlier line
    (folder / "B2_0002.CSV").write_text("\n".join([HEADER, *rest]) + "\n", encoding="utf-8")

    c = [line(rnd, i, 0, awkward=True) for i in range(SECONDS)]
    (folder / "PACK10_1.csv").write_text("\n".join([HEADER, *c]) + "\n", encoding="utf-8")


@dataclass
class Subject:
    client: TestClient
    dataset: dict[str, Any]
    trip: oracle.Trip
    kinds: dict[str, str]
    raw: list[dict[str, Any]]

    @property
    def id(self) -> str:
        return str(self.dataset["id"])

    def items(
        self, collection: str, body: dict[str, Any] | None = None, **params: Any
    ) -> tuple[list[dict[str, Any]], Any]:
        params = {"dataset": self.id, "limit": 200000, **params}
        path = f"/collections/{collection}/items"
        if body is None:
            r = self.client.get(path, params=params)
        else:
            r = self.client.post(path, params={**params, "filter-lang": "cql2-json"}, json=body)
        assert r.status_code == 200, r.text
        data = r.json()
        assert int(r.headers["x-uuv-number-matched"]) == data["numberMatched"]
        return data["features"], r


def import_folder(c: TestClient, folder: Path) -> dict[str, Any]:
    r = execute(c, "trip-import", {"folder": str(folder), "label": "Synthetic"})
    assert r.status_code == 201, r.text
    job = wait(c, r.headers["location"])
    assert job["status"] == "successful", job["message"]
    props: dict[str, Any] = c.get(f"/collections/datasets/items/{job['dataset']}").json()[
        "properties"
    ]
    return props


@pytest.fixture(scope="module", params=[None, "613"], ids=["whole", "sliced"])
def subject(
    request: pytest.FixtureRequest, tmp_path_factory: pytest.TempPathFactory, edr_url: str
) -> Iterator[Subject]:
    """The awkward trip imported twice: in one piece, and 613 rows at a time, so that the
    build and every answer cross many slices (decision record 0011)."""
    with pytest.MonkeyPatch.context() as patch:
        if request.param:
            patch.setenv("EMBARJO_SLICE_ROWS", request.param)
        else:
            patch.delenv("EMBARJO_SLICE_ROWS", raising=False)
        yield from _subject(tmp_path_factory, edr_url)


def _subject(tmp_path_factory: pytest.TempPathFactory, edr_url: str) -> Iterator[Subject]:
    root = tmp_path_factory.mktemp("independent")
    write_awkward_trip(root / "trips" / "awkward")
    settings = Settings(
        user_data=root / "user",
        data_roots=[root / "trips"],
        hang_seconds=3,
        seed_models=False,
        edr_url=edr_url,
    )
    kinds = oracle.read_mapping(MAPPING)
    trip = oracle.read_trip(root / "trips" / "awkward", kinds)
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        dataset = import_folder(c, root / "trips" / "awkward")
        s = Subject(c, dataset, trip, kinds, [])
        s.raw, _ = s.items("observations")
        yield s


def time_ms(text: str) -> int:
    ms = oracle.parse_time(text)
    assert ms is not None, text
    return ms


def key(feature: dict[str, Any]) -> tuple[str, int]:
    p = feature["properties"]
    return p["pack"], time_ms(p.get("time") or p["bucket_start"])


def close(got: Any, want: Any, *, circle: bool = False, tol: float = 1e-9) -> bool:
    if want is None or got is None or isinstance(want, str | dict):
        return bool(got == want)
    diff = abs(float(got) - float(want))
    if circle:
        diff = min(diff, 360 - diff)
    return diff <= tol * max(1.0, abs(float(want)))


def with_derived(s: Subject) -> list[oracle.Row]:
    """The oracle's rows, each carrying the service's own derived values, so that levels
    and filters over derived parameters can be worked out the long way too."""
    rows = []
    for row, f in zip(s.trip.rows, s.raw, strict=True):
        extra = {
            k: (float(v) if isinstance(v, int | float) else v)
            for k, v in f["properties"].items()
            if k not in ("dataset", "pack", "time") and k not in row.values
        }
        rows.append(oracle.Row(row.pack, row.time, row.lat, row.lon, {**row.values, **extra}))
    return rows


# --- import -------------------------------------------------------------------------------


def test_import_keeps_and_sets_aside_the_same_lines(subject: Subject) -> None:
    """[FR-04] [FR-05] [FR-06] [CON-03] accepted rows per file and pack, quarantined lines
    and dropped exact repeats are those a line-by-line reading of the files gives."""
    d, trip = subject.dataset, subject.trip
    assert [g["pack"] for g in d["files"]] == trip.packs == ["a1", "b2", "pack10"]
    got_files = {f["name"]: f["rows"] for g in d["files"] for f in g["files"]}
    assert got_files == trip.file_rows
    assert [f["name"] for f in d["files"][0]["files"]] == ["A1_2.csv", "A1_10.csv", "A1_11.csv"]
    assert {(q["file"], q["line"]) for q in d["quarantined"]} == trip.quarantined
    assert len(d["quarantined"]) == len(trip.quarantined) == 9
    assert {(q["file"], q["line"]) for q in d["dropped_repeats"]} == trip.dropped
    assert len(trip.dropped) == 3
    for p in d["packs"]:
        mine = [r.time for r in trip.rows if r.pack == p["id"]]
        assert (p["rows"], time_ms(p["time_start"]), time_ms(p["time_end"])) == (
            len(mine),
            mine[0],
            mine[-1],
        )


def test_every_stored_row_is_the_line_in_the_file(subject: Subject) -> None:
    """[FR-05] [AR-05] the whole trip, read back, is every accepted line once, in time then
    pack order, with each value as written and each missing value missing."""
    trip = subject.trip
    assert len(subject.raw) == len(trip.rows)
    for f, row in zip(subject.raw, trip.rows, strict=True):
        p = f["properties"]
        assert key(f) == (row.pack, row.time)
        assert f["geometry"]["coordinates"] == [row.lon, row.lat]
        assert {n: p[n] for n in trip.parameters} == row.values, f["id"]
    assert trip.parameters[0] == "temperature" and trip.parameters[-1] == "turbidity_ntu"


def test_anomaly_is_measured_minus_climatology(subject: Subject) -> None:
    """[FR-67] [FR-12] on every row, and missing exactly where the measurement is missing."""
    seen = 0
    for f in subject.raw:
        p = f["properties"]
        t, c, a = (
            p["temperature"],
            p["climatology__temperature"],
            p["climatology__temperature_anomaly"],
        )
        if t is None:
            assert a is None
        else:
            assert c is not None and close(a, t - c)
            seen += 1
    assert seen > 20000


# --- overview levels ----------------------------------------------------------------------


def check_buckets(
    got: list[dict[str, Any]], want: list[oracle.Bucket], kinds: dict[str, str]
) -> None:
    assert [key(f) for f in got] == [(b.pack, b.start) for b in want]
    for f, b in zip(got, want, strict=True):
        p = f["properties"]
        assert (p["n"], p["bucket_seconds"]) == (b.n, b.seconds), f["id"]
        lon, lat = f["geometry"]["coordinates"]
        assert close(lat, b.lat) and close(lon, b.lon, circle=True), f["id"]
        for name, value in b.stats.items():
            circle = name.endswith(("_cmean", "_cspread"))
            exact = name.endswith(("_min", "_max", "_mode", "_counts"))
            tol = 0.0 if exact else 2e-6 if circle else 1e-9
            assert close(p[name], value, circle=name.endswith("_cmean"), tol=tol), (
                f["id"],
                name,
                p[name],
                value,
            )
        assert {
            k for k in p if k not in ("dataset", "pack", "bucket_start", "bucket_seconds", "n")
        } == set(b.stats)


@pytest.mark.parametrize("collection", list(oracle.LEVELS))
def test_levels_are_the_summaries_of_the_rows(subject: Subject, collection: str) -> None:
    """[FR-63] [FR-64] [FR-65] [AR-05] every bucket of every level, per pack: count,
    mean position across the 180° meridian, min/max/mean, circular mean and spread,
    mode and counts."""
    got, _ = subject.items(collection)
    want = oracle.build_level(with_derived(subject), oracle.LEVELS[collection], subject.kinds)
    check_buckets(got, want, subject.kinds)
    assert sum(f["properties"]["n"] for f in got) == len(subject.raw)
    assert any(f["properties"]["temperature_mean"] is None for f in got) == (
        oracle.LEVELS[collection] <= 60
    )


# --- time windows -------------------------------------------------------------------------


def windows(rnd: random.Random, trip: oracle.Trip) -> Iterator[tuple[str, int | None, int | None]]:
    first, last = trip.rows[0].time, trip.rows[-1].time
    for _ in range(30):
        a = rnd.choice([rnd.choice(trip.rows).time, rnd.randrange(first - 5000, last + 5000)])
        b = rnd.choice([rnd.choice(trip.rows).time, a + rnd.randrange(0, 4_000_000), a + 400])
        a, b = min(a, b), max(a, b)
        shape = rnd.randrange(6)
        if shape == 0:
            yield stamp(a), a, a
        elif shape == 1:
            yield f"../{stamp(b)}", None, b
        elif shape == 2:
            yield f"{stamp(a)}/", a, None
        else:
            yield f"{stamp(a)}/{stamp(b)}", a, b


def test_a_window_returns_the_rows_inside_it_ends_included(subject: Subject) -> None:
    """[FR-62] [FR-05] [AR-05] rows with start ≤ time ≤ end, for closed, open and one-instant
    windows that start and end on and between readings."""
    for text, a, b in windows(random.Random(1), subject.trip):
        got, _ = subject.items("observations", datetime=text, properties="mode")
        want = [
            (r.pack, r.time)
            for r in subject.trip.rows
            if (a is None or r.time >= a) and (b is None or r.time <= b)
        ]
        assert [key(f) for f in got] == want, text


@pytest.mark.parametrize("collection", ["observations-10s", "observations-10m"])
def test_a_window_returns_the_buckets_that_overlap_it(subject: Subject, collection: str) -> None:
    """[FR-62] [AR-05] buckets with start - s < bucket start <= end, whole, never cut down."""
    s_ms = oracle.LEVELS[collection] * 1000
    buckets = oracle.build_level(with_derived(subject), s_ms // 1000, subject.kinds)
    for text, a, b in windows(random.Random(2), subject.trip):
        got, _ = subject.items(collection, datetime=text)
        want = [
            x for x in buckets if (a is None or x.start > a - s_ms) and (b is None or x.start <= b)
        ]
        check_buckets(got, want, subject.kinds)


def test_pages_join_up_to_the_whole_answer(subject: Subject) -> None:
    """[AR-05] paging neither loses nor repeats a row, and reports the full count."""
    seen: list[str] = []
    for offset in range(0, len(subject.raw) + 7001, 7001):
        page, r = subject.items("observations", limit=7001, offset=offset, properties="mode")
        assert int(r.headers["x-uuv-number-matched"]) == len(subject.raw)
        seen += [f["id"] for f in page]
    assert seen == [f["id"] for f in subject.raw]


# --- filters ------------------------------------------------------------------------------

NUMERIC = ["temperature", "depth", "heading", "turbidity_ntu", "climatology__temperature_anomaly"]


def leaf(rnd: random.Random, rows: list[oracle.Row]) -> dict[str, Any]:
    def number(name: str) -> float:
        v = rnd.choice(rows).values.get(name)
        v = v if isinstance(v, float) else 10.0
        return v if rnd.random() < 0.5 else round(v + rnd.uniform(-1, 1), 2)

    shape = rnd.randrange(9)
    name = rnd.choice(NUMERIC)
    prop = {"property": name}
    if shape <= 2:
        return {"op": rnd.choice(["=", "<>", "<", "<=", ">", ">="]), "args": [prop, number(name)]}
    if shape == 3:
        lo, hi = sorted([number(name), number(name)])
        return {"op": "between", "args": [prop, lo, hi]}
    if shape == 4:
        return {"op": "in", "args": [prop, [number(name), number(name), "survey"]]}
    if shape == 5:
        return {"op": "isNull", "args": [{"property": rnd.choice([*NUMERIC, "mode"])}]}
    if shape == 6:
        pattern = rnd.choice(["s%", "%it", "l_iter", "%, %", "%", "survey", "_____", "S%"])
        return {"op": "like", "args": [{"property": "mode"}, pattern]}
    if shape == 7:
        value = rnd.choice([*MODES, "loiter, deep", "", "Survey"])
        return {"op": rnd.choice(["=", "<>"]), "args": [{"property": "mode"}, value]}
    packs = rnd.sample(["a1", "b2", "pack10", "pack1"], 2)
    return {"op": "in", "args": [{"property": rnd.choice(["pack", "mode"])}, [*packs, "transit"]]}


def tree(rnd: random.Random, rows: list[oracle.Row], depth: int) -> dict[str, Any]:
    roll = rnd.random()
    if depth == 0 or roll < 0.3:
        return leaf(rnd, rows)
    if roll < 0.5:
        return {"op": "not", "args": [tree(rnd, rows, depth - 1)]}
    n = rnd.choice([2, 2, 3])
    return {"op": rnd.choice(["and", "or"]), "args": [tree(rnd, rows, depth - 1) for _ in range(n)]}


def test_a_filter_keeps_the_rows_it_is_true_for(subject: Subject) -> None:
    """[FR-32] 120 generated filters (comparisons, between, in, like, isNull under and, or,
    not, to three levels) keep exactly the rows a row-by-row reading keeps; a row the
    filter cannot decide, because a value is missing, is dropped."""
    rnd = random.Random(3)
    rows = with_derived(subject)
    some = none = 0
    for _ in range(120):
        f = tree(rnd, rows, 3)
        got, _ = subject.items("observations", f, properties="mode")
        want = [(r.pack, r.time) for r in rows if oracle.matches(r, f) is True]
        assert [key(x) for x in got] == want, f
        some += bool(want) and len(want) < len(rows)
        none += not want
    assert some > 60, (some, none)


def test_exact_filtering_on_a_level_summarises_the_kept_rows(subject: Subject) -> None:
    """[FR-34] [FR-74] raw-filter=true gives the buckets of the rows the filter keeps."""
    rnd = random.Random(4)
    rows = with_derived(subject)
    for _ in range(12):
        f = tree(rnd, rows, 2)
        got, r = subject.items("observations-1m", f, **{"raw-filter": "true"})
        assert r.headers["x-uuv-filter-mode"] == "exact"
        kept = [x for x in rows if oracle.matches(x, f) is True]
        check_buckets(got, oracle.build_level(kept, 60, subject.kinds), subject.kinds)


def test_bucket_filtering_never_loses_a_bucket_with_a_matching_row(subject: Subject) -> None:
    """[FR-66] [FR-32] [FR-34] a filter on a level may keep too much but never too little: every
    bucket holding a row the filter is true for is returned, "value is missing" included,
    and a plain comparison on a
    continuous parameter keeps exactly the buckets whose min-max range could satisfy it."""
    rnd = random.Random(5)
    rows = with_derived(subject)
    buckets = oracle.build_level(rows, 600, subject.kinds)
    for _ in range(150):
        f = tree(rnd, rows, 2)
        got, r = subject.items("observations-10m", f)
        assert r.headers["x-uuv-filter-mode"] == "bucket"
        kept = {key(x) for x in got}
        must = {(b.pack, b.start) for b in buckets if any(oracle.matches(x, f) for x in b.rows)}
        assert must <= kept <= {(b.pack, b.start) for b in buckets}, f
    for name in ("temperature", "depth", "turbidity_ntu"):
        for op in ("<", "<=", ">", ">=", "="):
            x = rnd.choice(buckets).stats[f"{name}_max"]
            f = {"op": op, "args": [{"property": name}, x]}
            got, _ = subject.items("observations-10m", f)
            want = []
            for b in buckets:
                lo, hi = b.stats[f"{name}_min"], b.stats[f"{name}_max"]
                if (
                    lo is not None
                    and {
                        "<": lo < x,
                        "<=": lo <= x,
                        ">": hi > x,
                        ">=": hi >= x,
                        "=": lo <= x <= hi,
                    }[op]
                ):
                    want.append((b.pack, b.start))
            assert [key(g) for g in got] == want, f


def test_true_false_and_undecided_rows_add_up(subject: Subject) -> None:
    """[FR-32] for any comparison, the rows it keeps, the rows its opposite keeps and the
    rows with no value are all the rows, with none counted twice."""
    total = len(subject.raw)
    for name, x in (("temperature", 13.2), ("depth", 20), ("turbidity_ntu", 2.5)):
        prop = {"property": name}
        counts = [
            subject.items("observations", f, limit=1)[1].headers["x-uuv-number-matched"]
            for f in (
                {"op": ">", "args": [prop, x]},
                {"op": "<=", "args": [prop, x]},
                {"op": "isNull", "args": [prop]},
                {"op": "not", "args": [{"op": ">", "args": [prop, x]}]},
            )
        ]
        more, rest, missing, negated = map(int, counts)
        assert more + rest + missing == total and negated == rest, name


# --- the same readings, filed differently -------------------------------------------------


def test_how_the_recorder_splits_files_does_not_change_the_rows(
    tmp_path: Path, edr_url: str
) -> None:
    """[FR-04] [CON-03] the same lines in two, or in seven, files per pack are the same
    rows and the same levels."""
    rnd = random.Random(6)
    packs = {
        p: [line(rnd, i, off, awkward=False) for i in range(900)]
        for p, off in (("P1", 0), ("P2", 400))
    }
    answers = []
    for name, size in (("two", 450), ("seven", 137)):
        folder = tmp_path / name / "trip"
        folder.mkdir(parents=True)
        for pack, lines in packs.items():
            for k in range(0, len(lines), size):
                body = "\n".join([HEADER, *lines[k : k + size]]) + "\n"
                (folder / f"{pack}_{k // size + 1}.csv").write_text(body, encoding="utf-8")
        settings = Settings(
            user_data=tmp_path / name / "user",
            data_roots=[folder.parent],
            hang_seconds=3,
            seed_models=False,
            edr_url=edr_url,
        )
        with TestClient(create_app(settings), base_url=ORIGIN) as c:
            d = import_folder(c, folder)
            assert d["quarantined"] == [] and d["dropped_repeats"] == []
            out = []
            for collection in ("observations", "observations-1m"):
                r = c.get(
                    f"/collections/{collection}/items", params={"dataset": d["id"], "limit": 5000}
                )
                out.append(
                    [
                        (
                            f["geometry"],
                            {k: v for k, v in f["properties"].items() if k != "dataset"},
                        )
                        for f in r.json()["features"]
                    ]
                )
            answers.append(out)
    assert len(answers[0][0]) == 1800
    assert answers[0] == answers[1]


@pytest.mark.parametrize(
    "written",
    [
        "2026-03-02 06:10:17Z",
        "2026-03-02T06:10:17",
        "2026-03-02T06:10:17+00:00",
        "2026-03-02T06:10:17z",
        "2026-03-02t06:10:17Z",
        "2026-03-02T06:10Z",
        "20260302T061017Z",
        "2026-03-02T06:10:17,5Z",
        "2026-03-02T07:10:17+01:00",
        "2026-02-30T06:10:17Z",
        "2026-03-02T24:00:00Z",
    ],
)
def test_only_the_stated_time_format_is_read(
    client: TestClient, tmp_path: Path, written: str
) -> None:
    """[FR-69] [FR-06] [CON-03] a time not written as YYYY-MM-DDTHH:MM:SS[.fff]Z is set aside, and
    the readings around it are kept. A loosely read time would also push the good lines
    after it into quarantine as out of order."""
    rnd = random.Random(7)
    lines = [line(rnd, i, 0, awkward=False) for i in range(20)]
    odd = written + lines[10][20:]
    assert odd.count(",") == lines[10].count(",") or "," in written
    lines[5:5] = [odd]
    folder = tmp_path / "times"
    folder.mkdir()
    (folder / "P1_1.csv").write_text("\n".join([HEADER, *lines]) + "\n", encoding="utf-8")
    d = import_folder(client, folder)
    assert [(q["file"], q["line"]) for q in d["quarantined"]] == [("P1_1.csv", 7)]
    assert d["packs"][0]["rows"] == 20


def _stored(c: TestClient, d: dict[str, Any]) -> list[dict[str, Any]]:
    r = c.get("/collections/observations/items", params={"dataset": d["id"], "limit": 1000})
    assert r.status_code == 200, r.text
    features: list[dict[str, Any]] = r.json()["features"]
    return features


def test_a_trip_file_reads_the_same_with_either_line_end(
    client: TestClient, tmp_path: Path
) -> None:
    """[FR-69] the same readings written with LF and with CRLF line ends, the last line
    with or without its line end, are stored as the same rows; no value keeps a stray
    carriage return."""
    rnd = random.Random(69)
    lines = [line(rnd, i, 0, awkward=False) for i in range(30)]
    stored = []
    for name, end, last in (("lf", "\n", "\n"), ("crlf", "\r\n", "\r\n"), ("open", "\r\n", "")):
        folder = tmp_path / name
        folder.mkdir()
        text = end.join([HEADER, *lines]) + last
        (folder / "P1_1.csv").write_bytes(text.encode("utf-8"))
        d = import_folder(client, folder)
        assert d["quarantined"] == [] and d["packs"][0]["rows"] == 30, name
        rows = [(f["geometry"], f["properties"]) for f in _stored(client, d)]
        assert all(p["mode"] in MODES for _g, p in rows), name
        assert all(isinstance(p["turbidity_ntu"], float) for _g, p in rows), name
        stored.append([(g, {k: v for k, v in p.items() if k != "dataset"}) for g, p in rows])
    assert stored[0] == stored[1] == stored[2]


def test_columns_are_taken_by_position_under_one_header_line(
    client: TestClient, tmp_path: Path
) -> None:
    """[FR-69] [FR-06] the first three columns are time, latitude and longitude whatever
    the header calls them, each further column is a parameter named by its header, and
    only line 1 is a header: a second header line is a line that cannot be read."""
    rnd = random.Random(690)
    lines = [line(rnd, i, 0, awkward=False) for i in range(12)]
    header = "Longitude,Time,Latitude," + ",".join(HEADER.split(",")[3:])
    folder = tmp_path / "position"
    folder.mkdir()
    text = "\n".join([header, *lines[:6], header, *lines[6:]]) + "\n"
    (folder / "P1_1.csv").write_bytes(text.encode("utf-8"))
    d = import_folder(client, folder)
    assert [(q["file"], q["line"]) for q in d["quarantined"]] == [("P1_1.csv", 8)]
    rows = _stored(client, d)
    assert len(rows) == 12
    for f, written in zip(rows, lines, strict=True):
        cells = written.split(",")
        assert time_ms(f["properties"]["time"]) == time_ms(cells[0])
        assert f["geometry"]["coordinates"] == [float(cells[2]), float(cells[1])]
        assert f["properties"]["temperature"] == float(cells[3])
        assert f["properties"]["turbidity_ntu"] == float(cells[10])


def test_an_empty_measurement_is_missing_and_a_written_zero_is_zero(
    client: TestClient, tmp_path: Path
) -> None:
    """[FR-69] [FR-05] an empty measurement is stored as missing, never as 0, in a number
    and in a text column alike; a 0 that was written stays 0; and the overview level
    averages only the values that were written."""
    rnd = random.Random(691)
    cells = [line(rnd, i, 0, awkward=False).split(",") for i in range(10)]
    for i, c in enumerate(cells):
        c[3] = {2: "", 3: "0", 4: "0.0", 5: "-0"}.get(i, "8")
        c[9] = "" if i == 6 else c[9]
    folder = tmp_path / "missing"
    folder.mkdir()
    text = "\n".join([HEADER, *(",".join(c) for c in cells)]) + "\n"
    (folder / "P1_1.csv").write_text(text, encoding="utf-8")
    d = import_folder(client, folder)
    assert d["quarantined"] == []
    rows = [f["properties"] for f in _stored(client, d)]
    assert [r["temperature"] for r in rows] == [8, 8, None, 0, 0, 0, 8, 8, 8, 8]
    assert [r["mode"] is None for r in rows] == [i == 6 for i in range(10)]

    top = max(oracle.LEVELS, key=lambda name: oracle.LEVELS[name])
    r = client.get(f"/collections/{top}/items", params={"dataset": d["id"], "limit": 100})
    assert r.status_code == 200, r.text
    (bucket,) = (f["properties"] for f in r.json()["features"])
    assert bucket["n"] == 10
    assert bucket["temperature_mean"] == pytest.approx(8 * 6 / 9)  # not 8 * 6 / 10
    assert bucket["temperature_min"] == 0
