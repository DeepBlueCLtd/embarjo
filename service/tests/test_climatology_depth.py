"""[FR-12] [FR-16] [FR-27] [FR-67] a climatology with depth levels: installing it, asking
the EDR collection for levels with ``z``, and comparing each reading with the level
nearest its own depth. Every file here is SYNTHETIC, written by the test, and every
expected value comes from the test's own formula, not from the service."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest
import xarray as xr
from embarjo_service.climatology import InvalidClimatology, read_netcdf

from .conftest import START
from .test_climatology_install import Live, live  # noqa: F401  (the fixture)

LAT = [47.5, 48.5, 49.5]
LON = [-17.5, -16.5, -15.5]
LEVELS = [0.0, 10.0, 30.0, 100.0]
MARCH = "2026-03-02T00:00:00Z"


def expected(month: float, depth: float, lat: float, lon: float) -> float:
    """The SYNTHETIC value written to the file: every axis shows in its own digits."""
    return 10 + month + lat / 100 - depth / 10 + (lon + 17.5) / 1000


def write_deep(
    path: Path,
    *,
    levels: list[float] = LEVELS,
    order: tuple[str, ...] = ("time", "depth", "lat", "lon"),
    depth_attrs: dict[str, str] | None = None,
    name: str = "depth",
) -> Path:
    """A SYNTHETIC monthly climatology with depth levels around the test trip. The cell at
    47.5 N, 17.5 W holds no value at any level, and nothing is given at 100 m at 49.5 N."""
    months = np.arange(1, 13, dtype=float)
    mm, zz, yy, xx = np.meshgrid(months, np.array(levels), LAT, LON, indexing="ij")
    v = 10 + mm + yy / 100 - zz / 10 + (xx + 17.5) / 1000
    v[:, :, 0, 0] = np.nan
    v[(zz == 100.0) & (yy == 49.5)] = np.nan
    da = xr.DataArray(
        v,
        dims=("time", name, "lat", "lon"),
        coords={
            "time": pd.to_datetime([f"2001-{int(m):02d}-15" for m in months]),
            name: levels,
            "lat": LAT,
            "lon": LON,
        },
        attrs={"units": "degC", "long_name": "SYNTHETIC test temperature at depth"},
    ).transpose(*[name if d == "depth" else d for d in order])
    ds = xr.Dataset({"temperature": da})
    ds.lat.attrs["units"] = "degrees_north"
    ds.lon.attrs["units"] = "degrees_east"
    ds[name].attrs.update(depth_attrs if depth_attrs is not None else {"units": "m"})
    ds.attrs["comment"] = "SYNTHETIC test climatology; not real data"
    ds.to_netcdf(path, engine="netcdf4")
    return path


def install(live: Live, path: Path) -> dict[str, Any]:  # noqa: F811
    body: dict[str, Any] = live.execute("climatology-install", {"path": str(path)}).json()
    assert body["ok"] is True, body
    return body


def get(live: Live, query: str, **params: str) -> Any:  # noqa: F811
    return live.http.get(f"/collections/climatology/{query}", params=params)


def test_the_collection_describes_its_depth_levels(live: Live, tmp_path: Path) -> None:  # noqa: F811
    """[FR-16] an installed file with depth levels is served, and the collection lists them."""
    before = live.http.get("/collections/climatology").json()
    assert len(before["extent"]["vertical"]["values"]) == 12  # the synthetic field's own
    install(live, write_deep(tmp_path / "deep.nc"))
    vertical = live.http.get("/collections/climatology").json()["extent"]["vertical"]
    assert vertical["interval"] == [[0.0, 100.0]]
    assert vertical["values"] == LEVELS
    assert "positive down" in vertical["vrs"]


def test_cube_and_area_answer_the_levels_asked_for(live: Live, tmp_path: Path) -> None:  # noqa: F811
    """[FR-12] without z every level; one depth or a list take the nearest levels; a range
    the levels within it. Values run by month, level, south to north, west to east."""
    install(live, write_deep(tmp_path / "deep.nc"))
    box = {"bbox": "-17.9,47.2,-16.2,48.6", "datetime": MARCH}
    every = get(live, "cube", **box).json()
    axes = every["domain"]["axes"]
    assert axes["z"]["values"] == LEVELS
    assert (axes["x"]["values"], axes["y"]["values"]) == ([-17.5, -16.5], [47.5, 48.5])
    r = every["ranges"]["temperature"]
    assert (r["axisNames"], r["shape"]) == (["t", "z", "y", "x"], [1, 4, 2, 2])
    want: list[float | None] = []
    for z in LEVELS:
        for y in (47.5, 48.5):
            for x in (-17.5, -16.5):
                want.append(None if (y, x) == (47.5, -17.5) else expected(3, z, y, x))
    assert r["values"][0] is None
    np.testing.assert_allclose(
        [np.nan if v is None else v for v in r["values"]],
        [np.nan if v is None else v for v in want],
        atol=1e-9,
    )

    def levels(z: str, query: str = "cube", **more: str) -> list[float]:
        got = get(live, query, **{**box, **more, "z": z}).json()
        return list(got["domain"]["axes"]["z"]["values"])

    assert levels("12") == [10.0]
    assert levels("20") == [30.0]  # exactly between two levels: the deeper
    assert levels("-5") == [0.0]  # above the shallowest level: the shallowest
    assert levels("100,0,9") == [0.0, 10.0, 100.0]
    assert levels("5/30") == [10.0, 30.0]
    assert levels("10/10") == [10.0]
    polygon = "POLYGON((-17.9 47.2,-16.2 47.2,-16.2 48.6,-17.9 48.6,-17.9 47.2))"
    area = get(live, "area", coords=polygon, datetime=MARCH, z="30").json()
    assert area["domain"]["axes"]["z"]["values"] == [30.0]
    np.testing.assert_allclose(
        area["ranges"]["temperature"]["values"][1:],
        [expected(3, 30, 47.5, -16.5), expected(3, 30, 48.5, -17.5), expected(3, 30, 48.5, -16.5)],
    )
    # No value where the file has none at that level, though the level above has one.
    deep = get(live, "cube", bbox="-16.9,49.2,-16.1,49.8", datetime=MARCH, z="30/100").json()
    assert deep["ranges"]["temperature"]["values"] == [
        pytest.approx(expected(3, 30, 49.5, -16.5)),
        None,
    ]


def test_position_radius_and_trajectory_take_one_level(live: Live, tmp_path: Path) -> None:  # noqa: F811
    """[FR-12] these answer one level: the shallowest unless z names another, and the
    answer says which."""
    install(live, write_deep(tmp_path / "deep.nc"))
    top = get(live, "position", coords="POINT(-16.4 48.6)", datetime=MARCH).json()
    assert top["domain"]["domainType"] == "PointSeries"
    assert top["domain"]["axes"]["z"]["values"] == [0.0]
    assert top["ranges"]["temperature"]["values"] == [pytest.approx(expected(3, 0, 48.5, -16.5))]
    at = get(live, "position", coords="POINT(-16.4 48.6)", datetime=MARCH, z="65").json()
    assert at["domain"]["axes"]["z"]["values"] == [100.0]
    assert at["ranges"]["temperature"]["values"] == [pytest.approx(expected(3, 100, 48.5, -16.5))]

    radius = get(
        live,
        "radius",
        **{"coords": "POINT(-16.5 48.5)", "within": "80", "within-units": "km"},
        datetime=MARCH,
        z="28",
    ).json()
    composite = radius["domain"]["axes"]["composite"]
    assert composite["coordinates"] == ["x", "y", "z"]
    assert composite["values"] == [[-17.5, 48.5, 30.0], [-16.5, 48.5, 30.0], [-15.5, 48.5, 30.0]]
    np.testing.assert_allclose(
        radius["ranges"]["temperature"]["values"],
        [expected(3, 30, 48.5, x) for x in LON],
    )

    path = get(
        live,
        "trajectory",
        coords="LINESTRINGM(-16.4 48.6 1772409600,-16.4 49.6 1772409600,0 0 1772409600)",
        z="100",
    ).json()
    composite = path["domain"]["axes"]["composite"]
    assert composite["coordinates"] == ["t", "x", "y", "z"]
    assert [p[3] for p in composite["values"]] == [100.0, 100.0, 100.0]
    assert path["ranges"]["temperature"]["values"] == [
        pytest.approx(expected(3, 100, 48.5, -16.5)),
        None,
        None,
    ]


def test_depths_the_collection_cannot_answer_are_refused(live: Live, tmp_path: Path) -> None:  # noqa: F811
    """[FR-12] a depth below the deepest level, an empty range, a malformed z, or several
    levels for a query that takes one: 400, never another level's values."""
    install(live, write_deep(tmp_path / "deep.nc"))
    box = {"bbox": "-17.9,47.2,-16.2,48.6"}
    point = {"coords": "POINT(-16.4 48.6)"}
    for query, params in [
        ("cube", {**box, "z": "100.5"}),
        ("cube", {**box, "z": "0,500"}),
        ("cube", {**box, "z": "40/90"}),
        ("cube", {**box, "z": "30/10"}),
        ("cube", {**box, "z": ""}),
        ("cube", {**box, "z": "deep"}),
        ("cube", {**box, "z": "R3/0/10"}),
        ("cube", {**box, "z": "0/10/30"}),
        ("cube", {"bbox": "-17.9,47.2,0,-16.2,48.6,100"}),
        ("position", {**point, "z": "0,30"}),
        ("position", {**point, "z": "0/30"}),
        (
            "trajectory",
            {"coords": "LINESTRING(-16.4 48.6,-16.4 49.6)", "datetime": MARCH, "z": "0/100"},
        ),
    ]:
        r = get(live, query, **params)
        assert r.status_code == 400, (query, params, r.text)
        assert r.json()["code"] == "InvalidParameter"
    # The levels are named, so the caller can ask again.
    assert "0, 10, 30, 100" in get(live, "cube", **box, z="250").json()["description"]


def write_deep_trip(folder: Path) -> tuple[Path, list[float | None]]:
    """A SYNTHETIC trip whose depth steps through the cases: above the top level, on a
    level, between levels, exactly half-way, at the deepest level, below it, and missing."""
    depths: list[float | None] = [-0.5, 0.0, 4.0, 5.0, 12.0, 20.0, 64.9, 65.0, 100.0, 100.5, None]
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    lines = ["Time,Latitude,Longitude,Temperature,Conductivity,Pressure,Heading,Speed,Depth,Mode"]
    for i, d in enumerate(depths * 3):
        t = (START + timedelta(seconds=i)).strftime("%Y-%m-%dT%H:%M:%SZ")
        depth = "" if d is None else f"{d:.1f}"
        lines.append(f"{t},48.6,-16.4,12.5,41.4,10.1,90.00,1.5,{depth},survey")
    (folder / "PACK1_0001.csv").write_text("\n".join(lines) + "\n")
    return folder, depths * 3


def test_each_reading_is_compared_with_the_level_nearest_its_depth(
    live: Live,  # noqa: F811
    trips: Path,
    tmp_path: Path,
) -> None:
    """[FR-67] [FR-12] with depth levels installed, a build takes for each reading the
    level nearest its depth (a tie goes deeper; above the top level, the top); a reading
    below the deepest level or without a depth has no climatology value and no anomaly."""
    install(live, write_deep(tmp_path / "deep.nc"))
    folder, depths = write_deep_trip(trips / "synthetic-deep")
    r = live.execute("trip-import", {"folder": str(folder), "label": "Deep"})
    job = live.wait(r.headers["location"])
    assert job["status"] == "successful", job["message"]
    did = job["dataset"]

    def level(d: float | None) -> float | None:
        if d is None or d > 100.0:
            return None
        # Brute force: the least distance, the deeper level on a tie.
        return min(LEVELS, key=lambda z: (abs(z - d), -z))

    want = [np.nan if (z := level(d)) is None else expected(3, z, 48.5, -16.5) for d in depths]
    clim = live.column(did, "climatology__temperature")
    np.testing.assert_allclose(clim, want, atol=1e-9, equal_nan=True)
    assert int(np.isnan(clim).sum()) == 6
    np.testing.assert_allclose(
        live.column(did, "climatology__temperature_anomaly"),
        12.5 - np.array(want),
        atol=1e-9,
        equal_nan=True,
    )


def test_a_trip_without_depth_has_no_comparison_against_depth_levels(
    live: Live,  # noqa: F811
    trips: Path,
    tmp_path: Path,
) -> None:
    """[FR-67] nothing is assumed to be at the surface: with depth levels installed, a trip
    that records no depth gets no climatology values."""
    install(live, write_deep(tmp_path / "deep.nc"))
    folder = trips / "synthetic-shallow"
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    lines = ["Time,Latitude,Longitude,Temperature"]
    for i in range(5):
        t = (START + timedelta(seconds=i)).strftime("%Y-%m-%dT%H:%M:%SZ")
        lines.append(f"{t},48.6,-16.4,12.5")
    (folder / "PACK1_0001.csv").write_text("\n".join(lines) + "\n")
    r = live.execute("trip-import", {"folder": str(folder), "label": "Shallow"})
    job = live.wait(r.headers["location"])
    assert job["status"] == "successful", job["message"]
    assert np.isnan(live.column(job["dataset"], "climatology__temperature")).all()


def test_a_surface_climatology_still_refuses_a_depth(live: Live, tmp_path: Path) -> None:  # noqa: F811
    """[FR-12] installing a file without depth levels after one with them: the collection
    is surface only again, and z is refused."""
    install(live, write_deep(tmp_path / "deep.nc"))
    from .test_climatology_install import write_nc

    install(live, write_nc(tmp_path / "surface.nc"))
    assert "vertical" not in live.http.get("/collections/climatology").json()["extent"]
    r = get(live, "cube", bbox="-17.9,47.2,-16.2,48.6", z="0")
    assert r.status_code == 400 and "surface only" in r.json()["description"]


def test_other_layouts_of_depth_levels_are_read(tmp_path: Path) -> None:
    """[FR-16] levels in any order, the depth dimension in any place and under another
    name describe the same field."""
    plain = read_netcdf(write_deep(tmp_path / "a.nc"))
    assert plain.levels is not None and plain.levels.tolist() == LEVELS
    other = read_netcdf(
        write_deep(
            tmp_path / "b.nc",
            levels=[100.0, 0.0, 30.0, 10.0],
            order=("lat", "time", "lon", "depth"),
            name="lev",
            depth_attrs={"units": "meters", "positive": "down"},
        )
    )
    assert other.levels is not None and other.levels.tolist() == LEVELS
    np.testing.assert_array_equal(other.values["temperature"], plain.values["temperature"])
    at = plain.value(
        "temperature", np.array([48.6]), np.array([-16.4]), np.array([3.0]), np.array([29.0])
    )
    np.testing.assert_allclose(at, [expected(3, 30, 48.5, -16.5)])


def test_depth_levels_that_cannot_be_trusted_are_refused(tmp_path: Path) -> None:
    """[FR-16] depths must be metres below the surface, positive down, each level once;
    nothing is converted or turned over."""
    cases: dict[str, dict[str, Any]] = {
        "must be in metres": {"depth_attrs": {}},
        "metres (units m); found dbar": {"depth_attrs": {"units": "dbar"}},
        "positive down": {"depth_attrs": {"units": "m", "positive": "up"}},
        "below the surface": {"levels": [-100.0, -30.0, -10.0, 0.0]},
    }
    for reason, how in cases.items():
        with pytest.raises(InvalidClimatology) as e:
            read_netcdf(write_deep(tmp_path / f"{len(reason)}.nc", **how))
        assert any(reason in r for r in e.value.reasons), (reason, e.value.reasons)
