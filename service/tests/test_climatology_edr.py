"""[FR-27] models reach climatology only through the EDR collection, read over HTTP once
per build by the helper library; the ingest-time comparison reads the same (contract §2.8)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pyarrow as pa
from embarjo_helper.climatology import fetch_climatology
from embarjo_service import climatology
from embarjo_service.app import create_app
from embarjo_service.core import Core
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from .conftest import ORIGIN, free_port
from .test_service import add_model, execute, wait

CLIM_ECHO = """\"\"\"SYNTHETIC test model: climatology temperature along the track.\"\"\"

from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "clim_echo",
    "version": "1.0.0",
    "inputs": ["temperature", "depth"],
    "outputs": [{"name": "clim", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    return Result(
        outputs={
            "clim": ctx.climatology(
                "temperature", chunk.lat, chunk.lon, chunk.time, chunk["depth"]
            )
        }
    )
"""


def test_edr_read_matches_the_installed_field(edr_url: str) -> None:
    """[FR-27] [FR-12] [FR-67] the helper's EDR read gives the service's own values, cell
    edges, both hemispheres, every month and every depth level included; the whole globe
    is read a level at a time, so no answer passes the size limit."""
    rng = np.random.default_rng(7)
    lat = np.concatenate([rng.uniform(-60, 60, 400), [0.0, -1.0, 12.0, -0.5]])
    lon = np.concatenate([rng.uniform(-179, 179, 400), [0.0, -1.0, 179.0, -180.0]])
    month = np.concatenate([rng.integers(1, 13, 400), [1, 6, 12, 8]]).astype(np.float64)
    depth = np.concatenate([rng.uniform(-5, 600, 400), [0.0, 2.5, 500.0, np.nan]])
    grid = fetch_climatology(edr_url, [-180.0, -60.0, 180.0, 60.0])
    assert grid.version == "synthetic-clim-2"
    for variable in climatology.SYNTHETIC.variables:
        np.testing.assert_array_equal(
            grid.at_months(variable, lat, lon, month),
            climatology.value(variable, lat, lon, month),
        )
        at_depth = grid.at_months(variable, lat, lon, month, depth)
        np.testing.assert_array_equal(
            at_depth, climatology.SYNTHETIC.value(variable, lat, lon, month, depth)
        )
        assert np.isnan(at_depth[depth > 500]).all() and np.isnan(at_depth[-1])
        assert np.isfinite(at_depth[:400][depth[:400] <= 500]).all()


def test_models_and_comparison_use_the_edr_collection(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-27] a model's ctx.climatology and the climatology comparison agree, both read
    from the EDR collection during the build."""
    core: Core = client.app.state.core  # type: ignore[attr-defined]
    add_model(core, settings, "clim_echo", CLIM_ECHO)
    r = execute(client, "trip-import", {"folder": str(trips / "synthetic-a"), "label": "A"})
    job = wait(client, r.headers["location"])
    assert job["status"] == "successful", job["message"]
    arrow = client.get(
        "/collections/observations/items",
        params={"dataset": job["dataset"], "f": "arrow", "limit": 10000},
    )
    table = pa.ipc.open_stream(arrow.content).read_all()
    echo = table.column("clim_echo__clim").to_numpy()
    compared = table.column("climatology__temperature").to_numpy()
    assert np.isfinite(echo).all()
    np.testing.assert_array_equal(echo, compared)


def test_build_fails_when_the_edr_collection_cannot_be_read(tmp_path: Path, trips: Path) -> None:
    """[FR-27] no climatology, no silent stand-in: the build fails and says why."""
    dead = f"http://127.0.0.1:{free_port()}"
    s = Settings(user_data=tmp_path / "user", data_roots=[trips], hang_seconds=3, edr_url=dead)
    with TestClient(create_app(s), base_url=ORIGIN) as c:
        r = execute(c, "trip-import", {"folder": str(trips / "synthetic-a"), "label": "A"})
        job: dict[str, Any] = wait(c, r.headers["location"])
    assert job["status"] == "failed"
    assert "climatology unavailable" in job["message"]
    assert dead.removeprefix("http://") in job["message"]
