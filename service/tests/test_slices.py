"""A build and its answers handle a trip a slice at a time (decision record 0011): the
slices must not show. Every trip is SYNTHETIC."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from embarjo_service import datafile
from embarjo_service.app import create_app
from embarjo_service.datafile import LevelStream, Reader, Rows, Writer
from embarjo_service.ingest import ParsedTrip, combine_packs, parse_trip, read_trip
from embarjo_service.levels import LEVELS, build_pack_level, concat_levels
from embarjo_service.mapping import parse_mapping
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from .conftest import ORIGIN, write_trip
from .test_service import execute, wait

MAPPING = Path(__file__).parents[2] / "contracts" / "reference" / "mapping.csv"
COLLECTIONS = ["observations", *(name for _, name in LEVELS)]
T0 = 1_772_431_807.0  # no bucket boundary at the first row


def some_rows(n: int, packs: tuple[str, ...] = ("a", "b")) -> Rows:
    """Rows for ``packs`` at 1 Hz, the second pack half a second behind, with gaps in the
    values and a gap of two hours in time."""
    rng = np.random.default_rng(7)
    times, ids = [], []
    for k, p in enumerate(packs):
        t = T0 + np.arange(n, dtype=np.float64) + 0.5 * k
        t[n // 2 :] += 7200
        times.append(t)
        ids.append(np.full(n, p, dtype=object))
    time, pack = np.concatenate(times), np.concatenate(ids)
    order = np.lexsort((pack.astype(str), time))
    m = len(time)
    temp = rng.normal(10, 2, m)
    temp[rng.random(m) < 0.1] = np.nan
    mode = rng.choice(np.array(["x", "y", None], dtype=object), m)
    return Rows(
        time[order], rng.uniform(-5, 5, m), rng.uniform(175, 180, m),
        {"temp": temp, "heading": rng.uniform(0, 360, m)}, {"mode": mode}, pack[order],
    )  # fmt: skip


KINDS = {"temp": "continuous", "heading": "circular", "mode": "categorical"}


def same_level(got: Any, want: Any) -> None:
    np.testing.assert_array_equal(got.start, want.start)
    np.testing.assert_array_equal(got.pack, want.pack)
    np.testing.assert_array_equal(got.n, want.n)
    np.testing.assert_array_equal(got.lat, want.lat)
    np.testing.assert_array_equal(got.lon, want.lon)
    assert list(got.columns) == list(want.columns)
    for name, c in want.columns.items():
        for key, value in c.items():
            if isinstance(value, np.ndarray):
                np.testing.assert_array_equal(got.columns[name][key], value)
            else:
                assert got.columns[name][key] == value


@pytest.mark.parametrize("size", [1, 97, 3600, 5000])
def test_levels_from_slices_are_the_levels_of_the_whole(size: int) -> None:
    """[AR-05] [NFR-03] every bucket is built from all its rows, wherever the slices fall."""
    rows = some_rows(6000)
    seconds = [s for s, _ in LEVELS]
    stream = LevelStream(KINDS, seconds, hold=4 * size)
    parts: dict[int, list[Any]] = {s: [] for s in seconds}
    for a in range(0, len(rows), size):
        for lv in stream.feed(rows.slice(a, min(a + size, len(rows)))):
            parts[lv.seconds].append(lv)
    for lv in stream.flush():
        parts[lv.seconds].append(lv)
    for s in seconds:
        want = build_pack_level(
            rows.time, rows.pack, rows.lat, rows.lon, rows.numeric, rows.text, KINDS, s
        )
        got = concat_levels([p for p in parts[s] if len(p.start)])
        same_level(got, want)


def test_a_file_written_in_slices_reads_back_by_window(tmp_path: Path) -> None:
    """[AR-03] [NFR-02] rows and buckets of a window come back in order, a failed model's
    column is gone, and rows are counted without reading them."""
    rows = some_rows(9000)
    path = tmp_path / "d.sqlite"
    w = Writer(path, ["temp", "heading", "lost"], ["mode"], KINDS)
    for a in range(0, len(rows), 1234):
        part = rows.slice(a, min(a + 1234, len(rows)))
        part.numeric["lost"] = np.zeros(len(part))
        w.add(part)
    w.finish(KINDS)
    assert not path.with_suffix(".part").exists()
    with Reader(path) as r:
        assert r.numeric == ["temp", "heading"] and r.text == ["mode"]
        assert r.span() == (float(rows.time[0]), float(rows.time[-1]))
        got = datafile.concat_rows(list(r.rows(-np.inf, np.inf, batch=1000)))
        np.testing.assert_array_equal(got.time, rows.time)
        np.testing.assert_array_equal(got.pack, rows.pack)
        np.testing.assert_array_equal(got.numeric["temp"], rows.numeric["temp"])
        np.testing.assert_array_equal(got.text["mode"], rows.text["mode"])
        for lo, hi in [(-np.inf, np.inf), (T0 + 10.5, T0 + 4000), (T0 + 3600, T0 + 20000),
                       (T0 + 5000, T0 + 6000), (T0 - 9, T0 - 1), (T0 + 7, T0 + 7)]:  # fmt: skip
            want = int(np.count_nonzero((rows.time >= lo) & (rows.time <= hi)))
            assert r.count_rows(lo, hi) == want
            assert sum(len(x) for x in r.rows(lo, hi, ["temp"])) == want
        page = datafile.concat_rows(list(r.rows(T0 + 100, np.inf, [], limit=50, offset=20)))
        first = int(np.searchsorted(rows.time, T0 + 100)) + 20
        np.testing.assert_array_equal(page.time, rows.time[first : first + 50])
        for s, _ in LEVELS:
            want_level = build_pack_level(
                rows.time, rows.pack, rows.lat, rows.lon, rows.numeric, rows.text, KINDS, s
            )
            got_level = concat_levels(list(r.level(s, -np.inf, np.inf, batch=500)))
            same_level(got_level, want_level)
            assert r.count_buckets(s, -np.inf, np.inf) == len(want_level.start)
        assert r.packs(-np.inf, np.inf) == ["a", "b"]


def test_a_trip_read_in_slices_is_the_trip_read_whole(tmp_path: Path) -> None:
    """[FR-04] [FR-05] [FR-06] reading a few rows at a time gives the same rows in the
    same order, and the same quarantine, repeats and file records."""
    folder = write_trip(tmp_path / "t", rows=900)
    lines = (folder / "PACK1_0002.csv").read_text().split("\n")
    first = (folder / "PACK1_0001.csv").read_text().rstrip("\n").split("\n")
    lines[1:1] = [first[-1], "garbage"]  # an exact repeat and an unreadable line
    del lines[40:60]
    (folder / "PACK1_0002.csv").write_text("\n".join(lines))
    mapping, _ = parse_mapping(MAPPING.read_text(encoding="utf-8"))
    whole_trip = parse_trip(folder, mapping)
    whole = combine_packs(whole_trip.packs)
    for size in (1, 7, 450, 10_000):
        trip = ParsedTrip()
        parts = list(read_trip(folder, mapping, trip, size))
        assert all(len(p.time) <= 2 * size for p in parts)
        np.testing.assert_array_equal(np.concatenate([p.time for p in parts]), whole.time)
        np.testing.assert_array_equal(np.concatenate([p.pack for p in parts]), whole.pack)
        for k, v in whole.numeric.items():
            np.testing.assert_array_equal(np.concatenate([p.numeric[k] for p in parts]), v)
        for k, v in whole.text.items():
            np.testing.assert_array_equal(np.concatenate([p.text[k] for p in parts]), v)
        assert trip.quarantined == whole_trip.quarantined
        assert trip.dropped == whole_trip.dropped and len(trip.dropped) == 1
        assert trip.boundaries == whole_trip.boundaries
        assert trip.total_rows == whole_trip.total_rows
        assert [p.files for p in trip.packs] == [p.files for p in whole_trip.packs]


def answers(tmp_path: Path, trip: Path, edr_url: str, name: str) -> dict[str, Any]:
    settings = Settings(
        user_data=tmp_path / name, data_roots=[trip.parent], hang_seconds=30, edr_url=edr_url
    )
    out: dict[str, Any] = {}
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        r = execute(c, "trip-import", {"folder": str(trip), "label": "t"})
        assert r.status_code == 201, r.text
        job = wait(c, r.headers["location"])
        assert job["status"] == "successful", job["message"]
        d = c.get(f"/collections/datasets/items/{job['dataset']}").json()["properties"]
        keys = ("packs", "time_start", "time_end", "models", "size_bytes", "quarantined_rows")
        out["record"] = {k: d.get(k) for k in keys}
        out["queryables"] = c.get(f"/collections/observations/queryables?dataset={d['id']}").json()
        for collection in COLLECTIONS:
            base = f"/collections/{collection}/items?dataset={d['id']}&limit=200000"
            out[collection] = c.get(base).json()
            window = "&datetime=2026-03-02T07:00:00Z/2026-03-02T09:30:00Z"
            body = {"op": ">", "args": [{"property": "temperature"}, 13.2]}
            out[collection + " filtered"] = c.post(base + window, json=body).json()
            out[collection + " page"] = c.post(
                base.replace("200000", "37") + "&offset=501", json=body
            ).json()
            if collection != "observations":
                out[collection + " exact"] = c.post(base + "&raw-filter=true", json=body).json()
        ann = c.get(f"/collections/annotations/items?dataset={d['id']}&limit=1000").json()
        out["annotations"] = [
            {
                k: v
                for k, v in f["properties"].items()
                if k not in ("created", "modified", "updated", "id")
            }
            for f in ann["features"]
        ]
    return out


def test_slices_do_not_show_in_a_build_or_its_answers(
    tmp_path: Path, edr_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[NFR-02] [NFR-03] [FR-22] a trip built and queried a few hundred rows at a time
    gives the records, rows, buckets, filtered answers, pages and model annotations of
    the same trip handled in one piece. The trip spans several model chunks."""
    trip = write_trip(tmp_path / "trips" / "long", rows=12_500)
    monkeypatch.delenv("EMBARJO_SLICE_ROWS", raising=False)
    whole = answers(tmp_path, trip, edr_url, "whole")
    assert whole["observations"]["numberMatched"] == 25_000
    assert whole["observations-10s filtered"]["numberReturned"] > 0
    assert whole["observations page"]["numberReturned"] == 37
    monkeypatch.setenv("EMBARJO_SLICE_ROWS", "331")
    assert os.environ["EMBARJO_SLICE_ROWS"] == "331"
    sliced = answers(tmp_path, trip, edr_url, "sliced")
    for key, want in whole.items():
        assert sliced[key] == want, key
