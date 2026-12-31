"""[FR-27] climatology for models through the EDR collection, read once per build."""

from __future__ import annotations

import socket
from typing import Any
from urllib.parse import parse_qs, urlsplit

import numpy as np
import pytest
from embarjo_helper import Chunk, Context, Descriptor, Result, run_models
from embarjo_helper.climatology import (
    BuildClimatology,
    ClimatologyError,
    EdrClimatology,
    fetch_climatology,
    http_get,
    months_of,
    nearest_level,
    track_bbox,
)
from embarjo_helper.loader import Model
from embarjo_helper.runner import Table

MARCH = 1_772_409_600.0  # 2026-03-02T00:00:00Z
JULY = 1_783_036_800.0  # 2026-07-03T00:00:00Z


def coverage(xs: list[float], ys: list[float], months: list[int]) -> dict[str, Any]:
    """A SYNTHETIC CoverageJSON grid: value = 100 * month + 10 * y-index + x-index."""
    values: list[float | None] = []
    for m in months:
        for j in range(len(ys)):
            for i in range(len(xs)):
                values.append(None if (m, j, i) == (3, 0, 0) else 100.0 * m + 10 * j + i)
    return {
        "type": "Coverage",
        "domain": {
            "type": "Domain",
            "domainType": "Grid",
            "axes": {
                "x": {"values": xs},
                "y": {"values": ys},
                "t": {"values": [f"2000-{m:02d}-15T00:00:00Z" for m in months]},
            },
        },
        "ranges": {
            "temperature": {
                "type": "NdArray",
                "axisNames": ["t", "y", "x"],
                "shape": [len(months), len(ys), len(xs)],
                "values": values,
            }
        },
    }


class FakeEdr:
    """Answers the two EDR requests and records every URL asked for."""

    def __init__(self, version: str = "clim-1") -> None:
        self.version = version
        self.urls: list[str] = []

    def __call__(self, url: str) -> Any:
        self.urls.append(url)
        if url.endswith("/collections/climatology"):
            return {
                "id": "climatology",
                "x-uuv-climatology-version": self.version,
                "extent": {
                    "temporal": {"values": [f"2000-{m:02d}-15T00:00:00Z" for m in range(1, 13)]}
                },
                "parameter_names": {"temperature": {}},
            }
        assert "/collections/climatology/cube?" in url
        month = int(parse_qs(urlsplit(url).query)["datetime"][0][5:7])
        return coverage([-16.5, -15.5], [48.5, 49.5], [month])


def test_lookup_takes_the_nearest_cell_for_the_utc_month() -> None:
    """[FR-27] nearest cell centre, edges go to the cell above, month from UTC time."""
    grid = EdrClimatology(coverage([-16.5, -15.5], [48.5, 49.5], [3, 7]))
    lat = np.array([48.9, 49.0, 49.2, 48.2, 48.9])
    lon = np.array([-16.2, -16.0, -15.9, -16.6, -16.2])
    time = np.array([MARCH, MARCH, JULY, JULY, JULY])
    got = grid("temperature", lat, lon, time)
    # (48.9, -16.2) March is cell (0, 0), which holds no value: NaN, never filled.
    assert np.isnan(got[0])
    np.testing.assert_array_equal(got[1:], [311.0, 711.0, 700.0, 700.0])


def test_outside_the_grid_or_unknown_is_nan() -> None:
    """[FR-27] positions, months or variables the collection does not cover answer NaN."""
    grid = EdrClimatology(coverage([-16.5, -15.5], [48.5, 49.5], [3]))
    lat = np.array([47.9, 48.9, 48.9, np.nan])
    lon = np.array([-16.2, -14.9, -16.2, -16.2])
    time = np.array([MARCH, MARCH, JULY, MARCH])
    assert np.isnan(grid("temperature", lat, lon, time)).all()
    assert np.isnan(grid("salinity", lat[:1], lon[:1], time[:1])).all()


def test_axes_in_another_order_are_read() -> None:
    """[FR-27] the NdArray's axisNames decide the layout, not a fixed order."""
    c = coverage([-16.5, -15.5], [48.5, 49.5], [3, 7])
    r = c["ranges"]["temperature"]
    arr = np.array([np.nan if v is None else v for v in r["values"]]).reshape(2, 2, 2)
    r["values"] = np.transpose(arr, (2, 0, 1)).ravel().tolist()  # x, t, y
    r["axisNames"], r["shape"] = ["x", "t", "y"], [2, 2, 2]
    grid = EdrClimatology(c)
    assert grid("temperature", np.array([49.5]), np.array([-15.5]), np.array([JULY]))[0] == 711


def test_one_read_per_build_and_none_when_unused() -> None:
    """[FR-27] fetched once per build, cached, and not at all if nothing asks."""
    lat = np.array([48.6, 49.4])
    lon = np.array([-16.4, -15.6])
    edr = FakeEdr()
    time = np.array([MARCH, JULY])
    unused = BuildClimatology("http://127.0.0.1:1", lat, lon, time, get=edr)
    assert unused.fetches == 0 and edr.urls == []
    clim = BuildClimatology("http://127.0.0.1:1/", lat, lon, time, get=edr, expect_version="clim-1")
    for _ in range(3):
        got = clim("temperature", lat, lon, time)
    np.testing.assert_array_equal(got, [np.nan, 711.0])  # March (0, 0) holds no value
    assert clim.fetches == 1
    # The description, then one cube for each month the trip covers: March and July.
    assert len(edr.urls) == 3
    for cube, month in zip(edr.urls[1:], ("03", "07"), strict=True):
        q = parse_qs(urlsplit(cube).query)
        assert cube.startswith("http://127.0.0.1:1/collections/climatology/cube?")
        assert q["bbox"] == ["-16.4,48.6,-15.6,49.4"]
        assert q["datetime"] == [f"2000-{month}-15T00:00:00Z"]
        assert q["parameter-name"] == ["temperature"]


def test_a_changed_version_fails_the_read() -> None:
    """[FR-27] [FR-16] a climatology replaced under a running build is an error, not used."""
    with pytest.raises(ClimatologyError, match="clim-2"):
        fetch_climatology(
            "http://x", [0, 0, 1, 1], [3], get=FakeEdr("clim-2"), expect_version="clim-1"
        )


def test_no_positions_needs_no_cube() -> None:
    """[FR-27] a table with no positions asks only for the description."""
    edr = FakeEdr()
    nan = np.array([np.nan])
    assert track_bbox(nan, nan) is None
    grid = fetch_climatology("http://x", None, [3], get=edr)
    assert len(edr.urls) == 1
    assert np.isnan(grid("temperature", nan, nan, np.array([MARCH]))).all()


def test_unreachable_service_is_a_clear_error() -> None:
    """[FR-27] nothing listening: ClimatologyError naming the address."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with pytest.raises(ClimatologyError, match=f"127.0.0.1:{port}"):
        http_get(f"http://127.0.0.1:{port}/collections/climatology", timeout=2)


def test_months_merge_into_one_grid() -> None:
    """[FR-27] per-month answers combine; a month the trip lacks is not read."""
    edr = FakeEdr()
    grid = fetch_climatology("http://x", [-16.4, 48.6, -15.6, 49.4], [7, 3, 3], get=edr)
    assert len(edr.urls) == 3
    lat, lon = np.array([49.4, 49.4, 49.4]), np.array([-15.6, -15.6, -15.6])
    got = grid.at_months("temperature", lat, lon, np.array([3.0, 7.0, 8.0]))
    np.testing.assert_array_equal(got[:2], [311.0, 711.0])
    assert np.isnan(got[2])


def test_months_of_is_utc() -> None:
    """[FR-27] calendar month in UTC; NaN stays NaN."""
    t = np.array([MARCH - 1, MARCH, np.nan])  # 2026-03-01T23:59:59Z is still March
    np.testing.assert_array_equal(months_of(t)[:2], [3.0, 3.0])
    assert np.isnan(months_of(t)[2])


def test_models_see_climatology_through_the_runner() -> None:
    """[FR-27] [FR-23] ctx.climatology answers from the EDR read, chunk by chunk."""
    d = Descriptor.from_dict(
        {
            "name": "clim_echo",
            "version": "1.0.0",
            "inputs": [],
            "outputs": [{"name": "clim", "unit": "°C", "kind": "continuous"}],
            "annotations": [],
            "seed": 0,
        }
    )

    def process(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        assert ctx.climatology is not None
        return Result({"clim": ctx.climatology("temperature", chunk.lat, chunk.lon, chunk.time)})

    n = 30
    lat = np.linspace(48.6, 49.4, n)
    lon = np.linspace(-16.4, -15.6, n)
    table = Table(MARCH + np.arange(n, dtype=np.float64), lat, lon, {})
    edr = FakeEdr()
    clim = BuildClimatology("http://x", lat, lon, table.time, get=edr)
    res = run_models(table, [Model(d, process)], chunk_rows=7, climatology=clim)
    assert [o.outcome for o in res.outcomes] == ["ok"]
    want = EdrClimatology(edr(edr.urls[1]))("temperature", lat, lon, table.time)
    assert np.isfinite(want).any()
    np.testing.assert_array_equal(res.outputs["clim_echo__clim"], want)
    assert clim.fetches == 1


def test_a_failed_read_is_not_retried() -> None:
    """[FR-27] one read per build, even when it fails; every later call re-raises."""
    calls: list[str] = []

    def down(url: str) -> Any:
        calls.append(url)
        raise ClimatologyError("cannot reach the service")

    one = np.array([50.0])
    clim = BuildClimatology("http://x", one, one, np.array([MARCH]), get=down)
    for _ in range(3):
        with pytest.raises(ClimatologyError):
            clim("temperature", one, one, np.array([MARCH]))
    assert len(calls) == 1 and clim.fetches == 1 and clim.loaded is None


# Depth levels ---------------------------------------------------------------------------

LEVELS = [0.0, 10.0, 30.0, 100.0]


def deep_coverage(months: list[int]) -> dict[str, Any]:
    """A SYNTHETIC grid with depth levels: value = 1000 * month + level + 0.1 * x-index."""
    xs, ys = [0.5, 1.5], [10.5]
    values = [
        1000.0 * m + z + 0.1 * i for m in months for z in LEVELS for _ in ys for i in range(len(xs))
    ]
    return {
        "type": "Coverage",
        "domain": {
            "type": "Domain",
            "domainType": "Grid",
            "axes": {
                "x": {"values": xs},
                "y": {"values": ys},
                "z": {"values": LEVELS},
                "t": {"values": [f"2000-{m:02d}-15T00:00:00Z" for m in months]},
            },
        },
        "ranges": {
            "temperature": {
                "type": "NdArray",
                "axisNames": ["t", "z", "y", "x"],
                "shape": [len(months), len(LEVELS), len(ys), len(xs)],
                "values": values,
            }
        },
    }


def test_nearest_level_rule() -> None:
    """[FR-67] nearest level; a tie goes deeper; above the top, the top; below the bottom, none."""
    levels = np.array(LEVELS)
    depth = np.array([-2.0, 0.0, 4.9, 5.0, 20.0, 64.9, 65.0, 100.0, 100.1, np.nan])
    idx, ok = nearest_level(levels, depth)
    assert idx[:8].tolist() == [0, 0, 0, 1, 2, 2, 3, 3]
    assert ok.tolist() == [True] * 8 + [False, False]
    one, ok1 = nearest_level(np.array([5.0]), np.array([0.0, 5.0, 6.0]))
    assert one.tolist() == [0, 0, 0] and ok1.tolist() == [True, True, False]


def test_lookup_takes_the_level_nearest_each_depth() -> None:
    """[FR-67] [FR-27] a climatology with depth levels answers by the depth given."""
    grid = EdrClimatology(deep_coverage([3]))
    assert grid.levels is not None and grid.levels.tolist() == LEVELS
    lat, lon, t = np.full(5, 10.5), np.full(5, 1.5), np.full(5, MARCH)
    depth = np.array([0.0, 12.0, 65.0, 250.0, np.nan])
    got = grid("temperature", lat, lon, t, depth)
    np.testing.assert_allclose(got[:3], [3000.1, 3010.1, 3100.1])
    assert np.isnan(got[3]) and np.isnan(got[4])
    # No depth given: the shallowest level.
    np.testing.assert_allclose(grid("temperature", lat, lon, t), 3000.1)


def test_surface_climatology_takes_no_notice_of_depth() -> None:
    """[FR-67] a climatology without depth levels answers the same whatever the depth."""
    grid = EdrClimatology(coverage([0.5, 1.5], [10.5], [7]))
    assert grid.levels is None
    lat, lon, t = np.array([10.5]), np.array([1.5]), np.array([JULY])
    with_depth = grid("temperature", lat, lon, t, np.array([np.nan]))
    np.testing.assert_allclose(with_depth, grid("temperature", lat, lon, t))


def test_months_with_depth_levels_merge_and_must_share_levels() -> None:
    """[FR-27] per-month answers join into one grid; differing levels are refused."""
    merged = EdrClimatology.merge(
        [EdrClimatology(deep_coverage([3])), EdrClimatology(deep_coverage([7]))]
    )
    got = merged(
        "temperature", np.array([10.5]), np.array([0.5]), np.array([JULY]), np.array([29.0])
    )
    np.testing.assert_allclose(got, [7030.0])
    other = deep_coverage([7])
    other["domain"]["axes"]["z"]["values"] = [0.0, 10.0, 30.0, 200.0]
    with pytest.raises(ClimatologyError):
        EdrClimatology.merge([EdrClimatology(deep_coverage([3])), EdrClimatology(other)])
    with pytest.raises(ClimatologyError):
        EdrClimatology.merge(
            [EdrClimatology(deep_coverage([3])), EdrClimatology(coverage([0.5, 1.5], [10.5], [7]))]
        )
