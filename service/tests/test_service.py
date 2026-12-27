"""Service behaviour that the shared contract suite cannot reach (V-01 covers the rest)."""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Any

import pyarrow as pa
import pytest
from embarjo_service.app import create_app
from embarjo_service.core import Core
from embarjo_service.jobs import JobEngine
from embarjo_service.settings import Settings
from embarjo_service.store import SCHEMA_VERSION, Store
from fastapi.testclient import TestClient

from .conftest import write_trip


def execute(c: TestClient, process: str, inputs: dict[str, Any], **headers: str) -> Any:
    return c.post(f"/processes/{process}/execution", json={"inputs": inputs}, headers=headers)


def wait(c: TestClient, location: str) -> dict[str, Any]:
    for _ in range(1200):
        job: dict[str, Any] = c.get(location).json()
        if job["status"] in ("successful", "failed", "dismissed"):
            return job
        time.sleep(0.05)
    raise AssertionError(f"{location} did not finish")


def import_trip(c: TestClient, trips: Path) -> dict[str, Any]:
    r = execute(c, "trip-import", {"folder": str(trips / "synthetic-a"), "label": "Synthetic A"})
    assert r.status_code == 201, r.text
    job = wait(c, r.headers["location"])
    assert job["status"] == "successful", job["message"]
    props: dict[str, Any] = c.get(f"/collections/datasets/items/{job['dataset']}").json()[
        "properties"
    ]
    return props


def test_guard(client: TestClient) -> None:
    """[NFR-11] wrong Host is 421; a foreign Origin may read but not change state."""
    assert client.get("/", headers={"host": "localhost:8743"}).status_code == 421
    assert client.get("/", headers={"origin": "http://evil.example"}).status_code == 200
    r = execute(client, "system-status", {}, origin="http://evil.example")
    assert r.status_code == 403
    assert r.json()["code"] == "ForbiddenOrigin"
    assert execute(client, "model-disable", {"name": "x"}, origin=client.base_url.__str__()[:-1])


def test_errors_use_ogc_shape(client: TestClient) -> None:
    """[AR-01] unknown paths and methods answer with code and description."""
    for r in (client.get("/nowhere"), client.delete("/collections")):
        body = r.json()
        assert r.status_code in (404, 405)
        assert set(body) == {"code", "description"}


def test_import_and_arrow(client: TestClient, trips: Path) -> None:
    """[FR-05] [FR-12] an import stores one row per pack reading, adds
    climatology and serves Arrow with a pack column."""
    d = import_trip(client, trips)
    assert d["status"] == "ready"
    assert [s["pack"] for s in d["files"]] == ["pack1", "pack2"]
    assert [(p["id"], p["rows"]) for p in d["packs"]] == [("pack1", 1200), ("pack2", 1200)]
    r = client.get(
        "/collections/observations/items",
        params={
            "dataset": d["id"],
            "f": "arrow",
            "limit": 50,
            "properties": "temperature,climatology__temperature_anomaly,mode",
        },
    )
    assert r.headers["content-type"] == "application/vnd.apache.arrow.stream"
    table = pa.ipc.open_stream(r.content).read_all()
    assert table.num_rows == 50
    assert table.schema.field("time").type == pa.timestamp("ms", tz="UTC")
    assert table.column("mode")[0].as_py() == "survey"
    assert table.column("pack").to_pylist()[:4] == ["pack1", "pack2", "pack1", "pack2"]
    only = client.post(
        "/collections/observations/items",
        params={"dataset": d["id"], "limit": 5, "filter-lang": "cql2-json"},
        json={"op": "in", "args": [{"property": "pack"}, ["pack2"]]},
    ).json()
    assert {f["properties"]["pack"] for f in only["features"]} == {"pack2"}
    assert only["numberMatched"] == 1200
    q = client.get("/collections/observations/queryables", params={"dataset": d["id"]}).json()[
        "properties"
    ]
    assert q["pack"]["enum"] == ["pack1", "pack2"]
    assert "x-uuv-sensor" not in q["temperature"]
    level = client.get(
        "/collections/observations-1m/items", params={"dataset": d["id"], "limit": 4}
    ).json()["features"]
    assert [f["properties"]["pack"] for f in level] == ["pack1", "pack2", "pack1", "pack2"]


def test_hung_model_fails_alone(client: TestClient, trips: Path) -> None:
    """[FR-25] [NFR-06] a model making no progress is stopped; the build finishes without it."""
    d = import_trip(client, trips)
    core: Core = client.app.state.core  # type: ignore[attr-defined]
    with core.lock:
        core.registry.append(
            core.registry_entry(
                "models/bad_hang.py",
                {
                    "name": "bad_hang",
                    "version": "1.0.0",
                    "inputs": ["temperature"],
                    "outputs": [{"name": "value", "unit": "°C", "kind": "continuous"}],
                    "annotations": [],
                    "seed": 0,
                },
            )
        )
        core.save()
    r = execute(client, "dataset-rebuild", {"dataset": d["id"]})
    job = wait(client, r.headers["location"])
    assert "bad_hang (failed)" in job["message"]
    failures = execute(client, "system-status", {}).json()["recent_model_failures"]
    assert "hung" in failures[0]["message"]
    after = client.get(f"/collections/datasets/items/{d['id']}").json()["properties"]
    assert after["pending_resolution"] is True


def test_registration_runs_trial_in_worker(client: TestClient) -> None:
    """[FR-20] [FR-21] [FR-25] a hanging model fails the trial run, in a worker, with its reason;
    the service carries on."""
    body = execute(
        client,
        "model-register",
        {
            "path": "models/bad_hang.py",
            "descriptor": {
                "name": "bad_hang",
                "version": "1.0.0",
                "inputs": ["temperature"],
                "outputs": [{"name": "value", "unit": "°C", "kind": "continuous"}],
                "annotations": [],
                "seed": 0,
            },
        },
    ).json()
    assert body["ok"] is False
    trial = next(c for c in body["checks"] if c["check"] == "trial run")
    assert "hung" in trial["reason"]
    assert execute(client, "system-status", {}).status_code == 200
    assert "bad_hang" not in [m["name"] for m in client.app.state.core.registry]  # type: ignore[attr-defined]


def test_restart_recovers_interrupted_job(settings: Settings, trips: Path) -> None:
    """[FR-09] a job running when the service stopped is failed on restart; data unchanged."""
    core = Core(settings)
    core.datasets["ds-x"] = {"id": "ds-x", "status": "building", "built_with": ""}
    core.jobs.append({"jobID": "job-1", "status": "running", "dataset": "ds-x"})
    core.save()
    core.store.close()
    again = Core(settings)
    JobEngine(again).recover()
    assert again.jobs[0]["status"] == "failed"
    assert "interrupted" in again.jobs[0]["message"]
    assert again.datasets["ds-x"]["status"] == "failed"


def test_user_sqlite_is_migrated_not_rebuilt(tmp_path: Path) -> None:
    """[NFR-05] user.sqlite carries a schema version; a newer one is refused, not overwritten."""
    path = tmp_path / "user.sqlite"
    Store(path).close()
    con = sqlite3.connect(path)
    assert con.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    con.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")
    con.close()
    with pytest.raises(RuntimeError, match="newer than this release"):
        Store(path)


def test_no_telemetry_sdk_installed() -> None:
    """[NFR-04] offline: FastAPI brings the OpenTelemetry API only; no SDK or exporter."""
    import importlib.util

    for module in ("opentelemetry.sdk", "opentelemetry.exporter"):
        try:
            found = importlib.util.find_spec(module) is not None
        except ModuleNotFoundError:
            found = False
        assert not found, f"{module} is installed"


def test_client_served_on_same_origin(tmp_path: Path, trips: Path) -> None:
    """[AR-10] [OPS-03] the built client is served at /app/; a browser at / is sent there."""
    client_dir = tmp_path / "client"
    client_dir.mkdir()
    (client_dir / "index.html").write_text('<div id="root"></div>')
    s = Settings(user_data=tmp_path / "u", data_roots=[trips], client_dir=client_dir)
    with TestClient(create_app(s), base_url="http://127.0.0.1:8743") as c:
        r = c.get("/", headers={"accept": "text/html"}, follow_redirects=False)
        assert r.status_code == 302
        assert r.headers["location"] == "/app/"
        assert 'id="root"' in c.get("/app/").text
        assert "x-uuv-api-version" in c.get("/", headers={"accept": "application/json"}).json()


def test_text_files_are_read_as_utf8() -> None:
    """[NFR-04] Windows' default encoding is not UTF-8; every text read names its encoding.

    Found on the Windows runner: the default mapping's "°C" came back as "Â°C".
    """
    import re

    root = Path(__file__).resolve().parents[2]
    bare = re.compile(r"\.read_text\(\)|\.write_text\([^,()]*\)")
    offenders = [
        f"{p.relative_to(root)}:{i}"
        for folder in ("service/src", "helper/src", "launcher/src")
        for p in (root / folder).rglob("*.py")
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1)
        if bare.search(line)
    ]
    assert offenders == []


CRASH_NOW = """\"\"\"SYNTHETIC test model: raises on its first chunk.\"\"\"

import numpy as np
from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "crash_now",
    "version": "1.0.0",
    "inputs": ["temperature"],
    "outputs": [{"name": "value", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    raise ZeroDivisionError("deliberately bad model")
"""


def models_of(props: dict[str, Any]) -> dict[str, str]:
    return {m["name"]: m["outcome"] for m in props["models"]}


def add_model(core: Core, settings: Settings, name: str, source: str) -> None:
    """Put a model straight into the registry, as if registered earlier."""
    from embarjo_helper.loader import load_model

    path = f"models/{name}.py"
    (settings.user_data / path).write_text(source, encoding="utf-8")
    with core.lock:
        core.registry.append(
            core.registry_entry(path, load_model(core.model_path(path)).descriptor.to_dict())
        )
        core.save()


def test_crashing_model_is_reported_and_service_survives(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[NFR-06] a model that raises fails alone and is reported; the service carries on."""
    d = import_trip(client, trips)
    core: Core = client.app.state.core  # type: ignore[attr-defined]
    add_model(core, settings, "crash_now", CRASH_NOW)
    job = wait(client, execute(client, "dataset-rebuild", {"dataset": d["id"]}).headers["location"])
    assert "crash_now (failed)" in job["message"]
    status = execute(client, "system-status", {})
    assert status.status_code == 200
    failure = status.json()["recent_model_failures"][0]
    assert failure["model"] == "crash_now"
    assert "deliberately bad model" in failure["message"]
    # The partial build waits for the analyst's keep or discard; nothing is replaced silently.
    after = client.get(f"/collections/datasets/items/{d['id']}").json()["properties"]
    assert after["pending_resolution"] is True


def test_models_run_only_in_builds(client: TestClient, trips: Path) -> None:
    """[FR-24] models run at import and at a rebuild; a registry change only marks the
    dataset stale, and the next rebuild applies it."""
    d = import_trip(client, trips)
    assert models_of(d) == {"surface_temp": "ok", "front_detector": "ok"}
    assert d["stale"] is False
    r = execute(client, "model-disable", {"name": "front_detector"})
    assert r.status_code == 200, r.text
    stale = client.get(f"/collections/datasets/items/{d['id']}").json()["properties"]
    assert stale["stale"] is True
    assert stale["models"] == d["models"]  # nothing ran
    job = wait(client, execute(client, "dataset-rebuild", {"dataset": d["id"]}).headers["location"])
    assert job["status"] == "successful", job["message"]
    rebuilt = client.get(f"/collections/datasets/items/{d['id']}").json()["properties"]
    assert rebuilt["stale"] is False
    assert models_of(rebuilt) == {"surface_temp": "ok"}


def test_build_uses_registry_as_it_stood_at_start(
    client: TestClient, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-21] a registry change while a build runs does not reach that build; the dataset
    shows stale afterwards."""
    d = import_trip(client, trips)
    core: Core = client.app.state.core  # type: ignore[attr-defined]
    original = JobEngine._worker

    async def worker(self: JobEngine, job: Any, spec: Any) -> Any:
        if job is not None and job["processID"] == "dataset-rebuild":
            with core.lock:  # the registry changes while the worker runs
                entry = next(e for e in core.registry if e["name"] == "front_detector")
                entry["state"] = "disabled"
                core.save()
        return await original(self, job, spec)

    monkeypatch.setattr(JobEngine, "_worker", worker)
    job = wait(client, execute(client, "dataset-rebuild", {"dataset": d["id"]}).headers["location"])
    assert job["status"] == "successful", job["message"]
    after = client.get(f"/collections/datasets/items/{d['id']}").json()["properties"]
    assert models_of(after) == {"surface_temp": "ok", "front_detector": "ok"}
    assert after["stale"] is True


def test_identical_inputs_give_identical_datasets(
    tmp_path: Path, trips: Path, edr_url: str
) -> None:
    """[NFR-07] the same trip, models and code, imported on two installations, give the
    same dataset: same identity, parameters and values, model outputs included."""
    tables = []
    ids = []
    for n in (1, 2):
        s = Settings(
            user_data=tmp_path / f"user{n}", data_roots=[trips], hang_seconds=3, edr_url=edr_url
        )
        with TestClient(create_app(s), base_url="http://127.0.0.1:8743") as c:
            d = import_trip(c, trips)
            ids.append((d["id"], d["models"]))
            r = c.get(
                "/collections/observations/items",
                params={"dataset": d["id"], "f": "arrow", "limit": 10000},
            )
            assert r.status_code == 200, r.text
            tables.append(pa.ipc.open_stream(r.content).read_all())
    assert ids[0] == ids[1]
    assert tables[0].num_rows == 2400  # two packs
    assert tables[0].equals(tables[1])


def test_logs_rotate_and_each_file_starts_with_version_and_settings(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-52] log files in the user data folder rotate at the set size, keep the set
    number of files, and each starts with the app version and settings."""
    import logging

    from embarjo_service import __main__ as entry
    from embarjo_service import __version__

    assert (entry.LOG_BYTES, entry.LOG_FILES) == (10 * 1024 * 1024, 5)
    monkeypatch.setattr(entry, "LOG_BYTES", 2000)
    root = logging.getLogger()
    before = list(root.handlers)
    entry.configure_logging(Settings(user_data=tmp_path / "user"))
    try:
        log = logging.getLogger("embarjo.test")
        for i in range(400):
            log.info("SYNTHETIC log line %d %s", i, "x" * 40)
    finally:
        for h in root.handlers[len(before) :]:
            h.close()
            root.removeHandler(h)
    files = sorted((tmp_path / "user" / "logs").iterdir())
    assert [f.name for f in files] == [
        "service.log",
        "service.log.1",
        "service.log.2",
        "service.log.3",
        "service.log.4",
    ]
    for f in files:
        first = f.read_text(encoding="utf-8").splitlines()[0]
        assert f"embarjo-service {__version__} settings" in first, f.name
        assert f.stat().st_size <= 2000 + 200


def test_picker_browses_anywhere_on_the_pc(client: TestClient, tmp_path: Path) -> None:
    """[FR-01] folders outside the configured data folders can be listed and previewed."""
    elsewhere = tmp_path / "elsewhere"
    write_trip(elsewhere / "trip-b")
    body = execute(client, "fs-list", {"path": str(elsewhere)}).json()
    assert [e["name"] for e in body["entries"]] == ["trip-b"]
    assert body["parent"] == str(elsewhere.resolve().parent)
    assert body["drives"] and all(Path(d) == Path(d).parent for d in body["drives"])
    top = execute(client, "fs-list", {"path": body["drives"][0]}).json()
    assert top["parent"] is None
    r = execute(client, "trip-preview", {"folder": str(elsewhere / "trip-b")})
    assert r.status_code == 200, r.text


def test_preview_of_an_imported_trip_reads_no_rows(
    client: TestClient, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-03] [FR-06] a file set that is already imported is recognised from its file
    hashes: the preview answers with the existing dataset and looks into no file."""
    folder = str(trips / "synthetic-a")
    before = execute(client, "trip-preview", {"folder": folder}).json()
    assert before["existing_dataset"] is None and before["packs"]
    d = import_trip(client, trips)

    def no_look(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("an imported trip must not be looked into for its preview")

    monkeypatch.setattr("embarjo_service.routes.processes.quick_look", no_look)
    r = execute(client, "trip-preview", {"folder": folder})
    assert r.status_code == 200, r.text
    assert r.json() == {
        "folder": before["folder"],
        "existing_dataset": {"id": d["id"], "status": "ready"},
    }
    monkeypatch.undo()
    assert execute(client, "dataset-delete", {"dataset": d["id"]}).status_code == 200
    after = execute(client, "trip-preview", {"folder": folder}).json()
    assert after["existing_dataset"] == {"id": d["id"], "status": "deleted_annotations_retained"}
    assert after["packs"] == before["packs"]


_NOT_UTF8_HEADER = "Time,Latitude,Longitude,Température,Mode"
_ROW = "48.5,-16.2,10.5,41.4,10.1,250,1.5,20.0"
_UTF8_HEADER = "Time,Latitude,Longitude,Temperature,Conductivity,Pressure,Heading,Speed,Depth,Mode"


def _encoded_trip(root: Path, name: str, header: bytes, lines: list[bytes]) -> Path:
    """One pack, one file, written as the bytes given. SYNTHETIC data."""
    folder = root / name
    folder.mkdir(parents=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n", encoding="utf-8")
    (folder / "P1_1.csv").write_bytes(b"\n".join([header, *lines]) + b"\n")
    return folder


def test_header_that_is_not_utf8_is_refused(client: TestClient, trips: Path) -> None:
    """[FR-69] [FR-02] a trip file whose header line is not UTF-8 is refused at preview and
    at import, naming the file: its column names are never read with changed characters."""
    folder = _encoded_trip(
        trips,
        "single-byte-header",
        _NOT_UTF8_HEADER.encode("cp1252"),
        [b"2026-03-02T06:00:00Z,48.5,-16.2,10.5,ok"],
    )
    for process in ("trip-preview", "trip-import"):
        r = execute(client, process, {"folder": str(folder), "label": "Synthetic"})
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "NotUtf8"
        assert "P1_1.csv" in r.json()["description"]
    listed = client.get("/collections/datasets/items").json()["features"]
    assert listed == []


def test_line_that_is_not_utf8_is_quarantined(client: TestClient, trips: Path) -> None:
    """[FR-69] [FR-06] a data line that is not UTF-8 is quarantined and reported with its
    file and line; UTF-8 lines beside it keep their accented text exactly."""
    folder = _encoded_trip(
        trips,
        "single-byte-line",
        _UTF8_HEADER.encode("utf-8"),
        [
            f"2026-03-02T06:00:00Z,{_ROW},café".encode(),
            f"2026-03-02T06:00:01Z,{_ROW},café".encode("cp1252"),
            f"2026-03-02T06:00:02Z,{_ROW},plain".encode(),
        ],
    )
    r = execute(client, "trip-import", {"folder": str(folder), "label": "Synthetic"})
    assert r.status_code == 201, r.text
    job = wait(client, r.headers["location"])
    assert job["status"] == "successful", job["message"]
    props = client.get(f"/collections/datasets/items/{job['dataset']}").json()["properties"]
    assert props["quarantined"] == [
        {"file": "P1_1.csv", "line": 3, "reason": "line is not UTF-8 text"}
    ]
    rows = client.get("/collections/observations/items", params={"dataset": job["dataset"]}).json()[
        "features"
    ]
    assert [f["properties"]["mode"] for f in rows] == ["café", "plain"]
