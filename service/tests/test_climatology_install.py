"""[FR-16] [FR-17] installing a NetCDF climatology and an edited mapping from the command
line: validation with reasons, reload without restart, staleness, the upgrade-safe mapping
copy. Every NetCDF here is SYNTHETIC, written by the test."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import pandas as pd
import pyarrow as pa
import pytest
import xarray as xr
from embarjo_helper.cli import main as cli
from embarjo_service.climatology import read_netcdf, same_unit
from embarjo_service.core import MAPPING_COPY
from embarjo_service.settings import Settings

from .conftest import free_port, serve

MONTHS = list(range(1, 13))


def write_nc(
    path: Path,
    *,
    lat: list[float] | None = None,
    lon: list[float] | None = None,
    months: list[int] = MONTHS,
    unit: str = "degC",
    variable: str = "temperature",
    depth: bool = False,
    value: Callable[[Any, Any, Any], Any] | None = None,
) -> Path:
    """A SYNTHETIC monthly climatology: by default 10 + month + lat / 100 on a 1° grid
    around the test trip (48.5 N, 16.2 W), with one land cell (no value)."""
    la = np.array(lat if lat is not None else [47.5, 48.5, 49.5])
    lo = np.array(lon if lon is not None else [-17.5, -16.5, -15.5])
    t = pd.to_datetime([f"2001-{m:02d}-15" for m in months])
    mm, yy, _ = np.meshgrid(np.array(months, dtype=float), la, lo, indexing="ij")
    v = (value or (lambda m, y, x: 10 + m + y / 100))(mm, yy, _)
    v = np.asarray(v, dtype=np.float64)
    v[:, 0, 0] = np.nan
    dims: tuple[str, ...] = ("time", "lat", "lon")
    coords: dict[str, Any] = {"time": t, "lat": la, "lon": lo}
    if depth:
        v = v[:, None]
        dims = ("time", "depth", "lat", "lon")
        coords["depth"] = [0.0]
    ds = xr.Dataset(
        {variable: (dims, v, {"units": unit, "long_name": "SYNTHETIC test temperature"})},
        coords=coords,
    )
    ds.lat.attrs["units"] = "degrees_north"
    ds.lon.attrs["units"] = "degrees_east"
    ds.attrs["comment"] = "SYNTHETIC test climatology; not real data"
    ds.to_netcdf(path, engine="netcdf4")
    return path


class Live:
    """The service under test on a real loopback socket (its build worker reaches its own
    EDR collection, as in the app), driven over HTTP."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.url = settings.origin
        self.http = httpx.Client(base_url=self.url, timeout=60)

    def execute(self, process: str, inputs: dict[str, Any]) -> httpx.Response:
        return self.http.post(f"/processes/{process}/execution", json={"inputs": inputs})

    def wait(self, location: str) -> dict[str, Any]:
        for _ in range(600):
            job: dict[str, Any] = self.http.get(location).json()
            if job["status"] in ("successful", "failed", "dismissed"):
                return job
            time.sleep(0.05)
        raise AssertionError(f"{location} did not finish")

    def dataset(self, did: str) -> dict[str, Any]:
        props: dict[str, Any] = self.http.get(f"/collections/datasets/items/{did}").json()[
            "properties"
        ]
        return props

    def column(self, did: str, name: str) -> Any:
        r = self.http.get(
            "/collections/observations/items",
            params={"dataset": did, "f": "arrow", "limit": 10000},
        )
        return pa.ipc.open_stream(r.content).read_all().column(name).to_numpy()


@pytest.fixture
def live(tmp_path: Path, trips: Path) -> Iterator[Live]:
    s = Settings(
        user_data=tmp_path / "user",
        data_roots=[trips],
        hang_seconds=10,
        seed_models=False,
        port=free_port(),
    )
    with serve(s):
        yield Live(s)


def import_trip(live: Live, trips: Path) -> dict[str, Any]:
    r = live.execute("trip-import", {"folder": str(trips / "synthetic-a"), "label": "A"})
    job = live.wait(r.headers["location"])
    assert job["status"] == "successful", job["message"]
    return live.dataset(job["dataset"])


def test_install_reloads_the_collection_and_marks_datasets_stale(
    live: Live, trips: Path, tmp_path: Path
) -> None:
    """[FR-16] [FR-27] a valid NetCDF is installed without a restart: the EDR collection
    serves it, datasets built on the old one are stale, and a rebuild compares against it."""
    d = import_trip(live, trips)
    before = live.http.get("/collections/climatology").json()["x-uuv-climatology-version"]
    nc = write_nc(tmp_path / "Clim v2.nc")
    body = live.execute("climatology-install", {"path": str(nc)}).json()
    assert body["ok"] is True, body
    assert body["variables"] == ["temperature"]
    version = body["version"]
    assert version.startswith("clim-v2-") and version != before
    assert (live.settings.user_data / "climatology" / f"{version}.nc").is_file()

    meta = live.http.get("/collections/climatology").json()
    assert meta["x-uuv-climatology-version"] == version
    assert list(meta["parameter_names"]) == ["temperature"]
    assert meta["parameter_names"]["temperature"]["unit"]["symbol"] == "degC"
    assert meta["extent"]["spatial"]["bbox"] == [[-18.0, 47.0, -15.0, 50.0]]
    cube = live.http.get(
        "/collections/climatology/cube",
        params={"bbox": "-17.9,47.2,-16.2,48.6", "datetime": "2026-03-02T00:00:00Z"},
    ).json()
    assert cube["domain"]["axes"]["x"]["values"] == [-17.5, -16.5]
    assert cube["domain"]["axes"]["y"]["values"] == [47.5, 48.5]
    assert cube["ranges"]["temperature"]["values"] == [None, 13.475, 13.485, 13.485]

    assert live.dataset(d["id"])["stale"] is True
    job = live.wait(live.execute("dataset-rebuild", {"dataset": d["id"]}).headers["location"])
    assert job["status"] == "successful", job["message"]
    rebuilt = live.dataset(d["id"])
    assert rebuilt["stale"] is False
    clim = live.column(d["id"], "climatology__temperature")
    np.testing.assert_allclose(clim, 13.485, atol=1e-6)  # March, 48.5 N cell


def test_radius_and_trajectory_on_an_installed_grid(live: Live, tmp_path: Path) -> None:
    """[FR-12] [FR-16] on an installed grid a radius takes the grid's own cells and a path
    has no value where the grid has no cell or the file no value."""
    nc = write_nc(tmp_path / "clim.nc")
    assert live.execute("climatology-install", {"path": str(nc)}).json()["ok"] is True
    # At 48.5 N one degree of longitude is 73.7 km and one of latitude 111.2 km, so 120 km
    # reaches the four neighbours and not the corners (133 km).
    radius = live.http.get(
        "/collections/climatology/radius",
        params={
            "coords": "POINT(-16.5 48.5)",
            "within": "120",
            "within-units": "km",
            "datetime": "2026-03-02T00:00:00Z",
        },
    ).json()
    assert radius["domain"]["axes"]["composite"]["values"] == [
        [-16.5, 47.5],
        [-17.5, 48.5],
        [-16.5, 48.5],
        [-15.5, 48.5],
        [-16.5, 49.5],
    ]
    assert radius["ranges"]["temperature"]["values"] == [13.475, 13.485, 13.485, 13.485, 13.495]
    # A point in a cell, in the land cell, and outside the grid; March then December.
    path = live.http.get(
        "/collections/climatology/trajectory",
        params={
            "coords": "LINESTRINGM(-16.4 48.6 1772409600,-17.4 47.4 1772409600,0 0 1798761599)"
        },
    ).json()
    assert path["ranges"]["temperature"]["values"] == [13.485, None, None]
    far = live.http.get(
        "/collections/climatology/radius",
        params={"coords": "POINT(0 0)", "within": "50", "within-units": "km"},
    ).json()
    assert far["domain"]["axes"]["composite"]["values"] == []
    assert far["ranges"]["temperature"] == {
        "type": "NdArray",
        "dataType": "float",
        "axisNames": ["t", "composite"],
        "shape": [12, 0],
        "values": [],
    }


def test_rejected_files_change_nothing(live: Live, tmp_path: Path) -> None:
    """[FR-16] wrong variables, units or grid are rejected with reasons; the climatology in
    use stays."""
    garbage = tmp_path / "not-really.nc"
    garbage.write_text("SYNTHETIC: not a NetCDF", encoding="utf-8")
    cases = {
        "cannot read": garbage,
        "lacks": write_nc(tmp_path / "salt.nc", variable="salinity", unit="1"),
        "the mapping says °C": write_nc(tmp_path / "kelvin.nc", unit="K"),
        "monthly surface means": write_nc(tmp_path / "depth.nc", depth=True),
        "12 calendar months": write_nc(tmp_path / "eleven.nc", months=MONTHS[:11]),
        "regular": write_nc(tmp_path / "gappy.nc", lon=[-17.5, -16.5, -13.5]),
    }
    before = live.http.get("/collections/climatology").json()["x-uuv-climatology-version"]
    for reason, path in cases.items():
        body = live.execute("climatology-install", {"path": str(path)}).json()
        assert body["ok"] is False, (reason, body)
        assert any(reason in r for r in body["reasons"]), (reason, body["reasons"])
    after = live.http.get("/collections/climatology").json()["x-uuv-climatology-version"]
    assert after == before == "synthetic-clim-1"
    assert not (live.settings.user_data / "climatology").exists() or not any(
        (live.settings.user_data / "climatology").iterdir()
    )


def test_other_layouts_of_the_same_grid_are_read(tmp_path: Path) -> None:
    """[FR-16] 0-360 longitudes, descending latitudes and months out of order describe the
    same places and months; unit spellings such as degree_Celsius are the same unit."""
    plain = read_netcdf(write_nc(tmp_path / "a.nc", lon=[-1.5, -0.5, 0.5]), {"temperature": ["°C"]})
    other = read_netcdf(
        write_nc(
            tmp_path / "b.nc",
            lat=[49.5, 48.5, 47.5],
            lon=[358.5, 359.5, 0.5],
            months=[*MONTHS[6:], *MONTHS[:6]],
            unit="degree_Celsius",
        ),
        {"temperature": ["°C"]},
    )
    np.testing.assert_array_equal(other.x, [-1.5, -0.5, 0.5])
    np.testing.assert_array_equal(other.y, [47.5, 48.5, 49.5])
    lat = np.array([48.6, 49.9, 47.1, 48.0])
    lon = np.array([-1.2, 0.9, -0.5, 0.0])
    month = np.array([3.0, 12.0, 7.0, 1.0])
    a = plain.value("temperature", lat, lon, month)
    b = other.value("temperature", lat, lon, month)
    # The land cell differs between the files (each blanks its own first stored cell).
    np.testing.assert_array_equal(a[:2], b[:2])
    assert same_unit("PSU", "1") and not same_unit("K", "°C")


def test_installed_climatology_survives_a_restart_and_a_missing_file_is_reported(
    tmp_path: Path, trips: Path
) -> None:
    """[FR-16] [OPS-02] the installed file is served after a restart; if it disappears the
    collection says so (503) and system-status lists it; no other field is substituted."""
    s = Settings(user_data=tmp_path / "user", data_roots=[trips], port=free_port())
    with serve(s):
        live = Live(s)
        version = live.execute(
            "climatology-install", {"path": str(write_nc(tmp_path / "c.nc"))}
        ).json()["version"]
    with serve(s):
        meta = Live(s).http.get("/collections/climatology").json()
        assert meta["x-uuv-climatology-version"] == version
    (s.user_data / "climatology" / f"{version}.nc").unlink()
    with serve(s):
        live = Live(s)
        r = live.http.get("/collections/climatology/position", params={"coords": "POINT(0 0)"})
        assert r.status_code == 503
        assert r.json()["code"] == "ClimatologyUnavailable"
        status = live.execute("system-status", {}).json()
        assert {"kind": "climatology", "owner": version}.items() <= status["missing_paths"][
            0
        ].items()


def test_reinstalling_the_same_file_keeps_its_version(live: Live, tmp_path: Path) -> None:
    """[FR-16] the version is the file's content: the same file installs as the same
    version, from wherever it is dropped (a relative path is in the user data folder)."""
    nc = write_nc(live.settings.user_data / "drop.nc")
    first = live.execute("climatology-install", {"path": "drop.nc"}).json()
    copy = tmp_path / "drop.nc"
    copy.write_bytes(nc.read_bytes())
    second = live.execute("climatology-install", {"path": str(copy)}).json()
    assert first["ok"] and second["ok"]
    assert first["version"] == second["version"]
    assert len(list((live.settings.user_data / "climatology").iterdir())) == 1


def test_mapping_copy_is_written_once_and_never_overwritten(tmp_path: Path) -> None:
    """[FR-17] the user data folder gets an editable copy of the mapping in force; an
    edited copy survives restarts (and so upgrades, which only replace the app)."""
    s = Settings(user_data=tmp_path / "user", port=free_port(), seed_models=False)
    with serve(s, start_jobs=False):
        pass
    copy = s.user_data / MAPPING_COPY
    assert copy.read_text(encoding="utf-8").startswith("parameter,display_name,unit")
    copy.write_text("SYNTHETIC: the scientist's edits\n", encoding="utf-8")
    with serve(s, start_jobs=False):
        pass
    assert copy.read_text(encoding="utf-8") == "SYNTHETIC: the scientist's edits\n"


def test_mapping_install_from_the_command_line(
    live: Live, trips: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """[FR-17] the command-line tool installs the edited copy; a mapping naming a
    climatology variable the climatology lacks, or in another unit, is rejected with line
    and reason, and the previous mapping stays in force."""
    d = import_trip(live, trips)
    copy = live.settings.user_data / MAPPING_COPY
    text = copy.read_text(encoding="utf-8")
    args = ["--service", live.url, "mapping-install", "--user-data", str(live.settings.user_data)]

    copy.write_text(text.replace(",temperature,", ",sea_temp,"), encoding="utf-8")
    assert cli(args) == 1
    out = capsys.readouterr().out
    assert "line 2: climatology variable sea_temp is not in the installed climatology" in out
    copy.write_text(
        text.replace("°C,continuous,temperature", "K,continuous,temperature"), encoding="utf-8"
    )
    assert cli(args) == 1
    assert "line 2: temperature is in K but climatology variable temperature" in (
        capsys.readouterr().out
    )
    assert live.dataset(d["id"])["stale"] is False  # nothing changed

    copy.write_text(
        text.replace("temperature,Temperature,", "temperature,Sea temperature,"), encoding="utf-8"
    )
    assert cli(args) == 0
    capsys.readouterr()
    assert live.dataset(d["id"])["stale"] is True


def test_climatology_install_from_the_command_line(
    live: Live, tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-16] the command-line tool sends the file's full path; the answer is printed."""
    write_nc(tmp_path / "cli.nc")
    monkeypatch.chdir(tmp_path)
    assert cli(["--service", live.url, "climatology-install", "cli.nc"]) == 0
    assert '"ok": true' in capsys.readouterr().out
    assert cli(["--service", live.url, "climatology-install", "missing.nc"]) == 1
    assert "no file at" in capsys.readouterr().out
