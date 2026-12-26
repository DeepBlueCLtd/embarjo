"""Stated rules of the service that no other test runs: one test for each rule, each
written so that it fails if the rule is broken (V&V strategy, VV-08).

Every trip, model and climatology here is SYNTHETIC.
"""

from __future__ import annotations

import csv
import io
import socket
import time
from pathlib import Path
from typing import Any

import pytest
from embarjo_service.app import create_app
from embarjo_service.core import Core
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from .conftest import ORIGIN, free_port, serve, write_trip
from .test_service import CRASH_NOW, add_model, execute, import_trip, models_of, wait

GB = 1_000_000_000


def props(c: TestClient, dataset: str) -> dict[str, Any]:
    out: dict[str, Any] = c.get(f"/collections/datasets/items/{dataset}").json()["properties"]
    return out


def rebuild(c: TestClient, dataset: str) -> dict[str, Any]:
    r = execute(c, "dataset-rebuild", {"dataset": dataset})
    assert r.status_code == 201, r.text
    return wait(c, r.headers["location"])


def core_of(c: TestClient) -> Core:
    core: Core = c.app.state.core  # type: ignore[attr-defined]
    return core


# FR-19: a changed model blocks builds ---------------------------------------------------


def test_a_changed_model_blocks_builds_until_it_is_registered_again(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-19] while a registered model's code no longer matches its hash, a build that
    needs it fails without starting, with the stated message; the dataset is untouched;
    putting the code back lets the build run."""
    d = import_trip(client, trips)
    script = settings.user_data / "models" / "surface_temp.py"
    original = script.read_text(encoding="utf-8")
    script.write_text(original + "\n# edited after registration\n", encoding="utf-8")

    job = rebuild(client, d["id"])
    assert job["status"] == "failed"
    assert job["message"] == "model surface_temp changed since registration; re-register or revert"
    after = props(client, d["id"])
    assert after["status"] == "ready"
    assert after["models"] == d["models"]
    assert not list((settings.user_data / "datasets").glob("*.next.sqlite*"))

    script.write_text(original, encoding="utf-8")
    assert rebuild(client, d["id"])["status"] == "successful"


def test_a_changed_module_the_model_imports_blocks_builds_too(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-19] the code hash covers every local module the script imports, so editing one
    blocks the build as editing the script does."""
    d = import_trip(client, trips)
    models = settings.user_data / "models"
    (models / "shared_part.py").write_text("OFFSET = 0.0\n", encoding="utf-8")
    add_model(
        core_of(client),
        settings,
        "uses_part",
        CRASH_NOW.replace("crash_now", "uses_part").replace(
            "import numpy as np", "import numpy as np\nimport shared_part"
        ),
    )
    (models / "shared_part.py").write_text("OFFSET = 1.0\n", encoding="utf-8")
    job = rebuild(client, d["id"])
    assert job["status"] == "failed"
    assert job["message"] == "model uses_part changed since registration; re-register or revert"


# FR-02, FR-09: disk space ---------------------------------------------------------------


def test_preview_warns_when_the_import_would_leave_less_than_the_minimum(
    client: TestClient, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-02] the warning is on when free space after the import would be below 2 GB, and
    off when it would be at or above it."""
    folder = {"folder": str(trips / "synthetic-a")}
    monkeypatch.setenv("EMBARJO_FREE_DISK", str(100 * GB))
    roomy = execute(client, "trip-preview", folder).json()
    assert roomy["low_disk_warning"] is False
    size = roomy["estimated_size_bytes"]
    assert size > 0
    monkeypatch.setenv("EMBARJO_FREE_DISK", str(2 * GB + size))
    assert execute(client, "trip-preview", folder).json()["low_disk_warning"] is False
    monkeypatch.setenv("EMBARJO_FREE_DISK", str(2 * GB + size - 1))
    tight = execute(client, "trip-preview", folder).json()
    assert tight["low_disk_warning"] is True
    assert tight["free_disk_bytes"] == 2 * GB + size - 1


def test_an_import_fails_cleanly_when_free_space_is_too_low(
    client: TestClient, settings: Settings, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-09] a first import with too little free space fails with a message saying so,
    leaves no partial file, and is flagged as failed in the catalogue."""
    monkeypatch.setenv("EMBARJO_FREE_DISK", str(GB))
    r = execute(client, "trip-import", {"folder": str(trips / "synthetic-a"), "label": "A"})
    job = wait(client, r.headers["location"])
    assert job["status"] == "failed"
    assert "free disk space fell below 2 GB" in job["message"]
    assert props(client, job["dataset"])["status"] == "failed"
    assert [p.name for p in (settings.user_data / "datasets").iterdir()] == []


def test_a_rebuild_that_runs_out_of_space_leaves_the_previous_version(
    client: TestClient, settings: Settings, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-09] during a rebuild both versions are on disk; when space runs out the job
    fails, its partial file is removed and the previous version stays as it was."""
    d = import_trip(client, trips)
    file = settings.user_data / "datasets" / f"{d['id']}.sqlite"
    before = file.read_bytes()
    monkeypatch.setenv("EMBARJO_FREE_DISK", str(GB))
    job = rebuild(client, d["id"])
    assert job["status"] == "failed"
    assert "free disk space fell below 2 GB" in job["message"]
    assert [p.name for p in (settings.user_data / "datasets").iterdir()] == [file.name]
    assert file.read_bytes() == before
    assert props(client, d["id"])["status"] == "ready"


# FR-07: source files --------------------------------------------------------------------


def test_a_changed_source_file_refuses_the_rebuild_and_is_named(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-07] a source file that is present but changed refuses the rebuild with a message
    naming that file; the dataset stays viewable as it was."""
    d = import_trip(client, trips)
    target = trips / "synthetic-a" / "PACK2_0001.csv"
    lines = target.read_text(encoding="utf-8").splitlines()
    lines[5] = lines[5].replace(",41.4,", ",41.5,")
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")

    r = execute(client, "dataset-rebuild", {"dataset": d["id"]})
    message = r.json()["description"] if r.status_code != 201 else rebuild_message(client, r)
    assert "PACK2_0001.csv" in message
    assert "PACK1_0001.csv" not in message
    after = props(client, d["id"])
    assert after["status"] == "ready"
    assert after["sources_present"] is False
    rows = client.get(f"/collections/observations/items?dataset={d['id']}&limit=1").json()
    assert rows["numberMatched"] == 2400
    assert not list((settings.user_data / "datasets").glob("*.next.sqlite*"))


def rebuild_message(c: TestClient, r: Any) -> str:
    job = wait(c, r.headers["location"])
    assert job["status"] == "failed"
    return str(job["message"])


def test_each_build_brings_the_source_flag_up_to_date(client: TestClient, trips: Path) -> None:
    """[FR-07] a missing file refuses the rebuild by name and marks the dataset; once the
    file is back, the next build finds the sources present and unchanged and says so."""
    d = import_trip(client, trips)
    assert d["sources_present"] is True
    gone = trips / "synthetic-a" / "PACK1_0002.csv"
    text = gone.read_text(encoding="utf-8")
    gone.unlink()
    r = execute(client, "dataset-rebuild", {"dataset": d["id"]})
    assert r.status_code == 409
    assert r.json()["description"].endswith("missing or changed: PACK1_0002.csv")
    assert props(client, d["id"])["sources_present"] is False

    gone.write_text(text, encoding="utf-8")
    assert rebuild(client, d["id"])["status"] == "successful"
    assert props(client, d["id"])["sources_present"] is True


# FR-10: partial builds ------------------------------------------------------------------


def partial(client: TestClient, settings: Settings, trips: Path) -> dict[str, Any]:
    d = import_trip(client, trips)
    add_model(core_of(client), settings, "crash_now", CRASH_NOW)
    job = rebuild(client, d["id"])
    assert "crash_now (failed)" in job["message"]
    assert props(client, d["id"])["pending_resolution"] is True
    return d


def test_a_build_awaiting_a_choice_survives_a_restart(settings: Settings, trips: Path) -> None:
    """[FR-10] a build waiting for keep or discard is still offered after the service
    restarts, and keeping it then installs it as a partial build."""
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        d = partial(c, settings, trips)
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        assert props(c, d["id"])["pending_resolution"] is True
        r = execute(c, "build-resolve", {"dataset": d["id"], "choice": "keep"})
        assert r.status_code == 200, r.text
        after = props(c, d["id"])
        assert after["status"] == "partial"
        assert after["pending_resolution"] is False
        assert models_of(after)["crash_now"] == "failed"
        assert models_of(after)["surface_temp"] == "ok"


def test_a_queued_build_of_the_same_dataset_waits_for_the_choice(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-10] while a build awaits keep or discard, another build of that dataset stays
    queued, a build of a different dataset runs, and the choice releases the queue."""
    d = partial(client, settings, trips)
    waiting = execute(client, "dataset-rebuild", {"dataset": d["id"]}).headers["location"]
    write_trip(trips / "synthetic-b", rows=600)
    other = execute(client, "trip-import", {"folder": str(trips / "synthetic-b"), "label": "B"})
    assert wait(client, other.headers["location"])["status"] == "successful"
    assert client.get(waiting).json()["status"] == "queued"

    execute(client, "build-resolve", {"dataset": d["id"], "choice": "discard"})
    assert wait(client, waiting)["status"] == "successful"


def test_discarding_a_first_import_deletes_the_dataset(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-10] for a first import, discard deletes the dataset and its file; for a rebuild,
    discard leaves the previous version."""
    add_model(core_of(client), settings, "crash_now", CRASH_NOW)
    r = execute(client, "trip-import", {"folder": str(trips / "synthetic-a"), "label": "A"})
    job = wait(client, r.headers["location"])
    did = job["dataset"]
    assert props(client, did)["pending_resolution"] is True
    out = execute(client, "build-resolve", {"dataset": did, "choice": "discard"}).json()
    assert out["status"] == "discarded"
    assert client.get(f"/collections/datasets/items/{did}").status_code == 404
    assert [p.name for p in (settings.user_data / "datasets").iterdir()] == []


def test_discarding_a_rebuild_leaves_the_previous_version(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-10] discard after a rebuild: the previous version stays, unchanged."""
    d = partial(client, settings, trips)
    file = settings.user_data / "datasets" / f"{d['id']}.sqlite"
    before = file.read_bytes()
    execute(client, "build-resolve", {"dataset": d["id"], "choice": "discard"})
    after = props(client, d["id"])
    assert after["status"] == "ready"
    assert after["models"] == d["models"]
    assert file.read_bytes() == before
    assert [p.name for p in (settings.user_data / "datasets").iterdir()] == [file.name]


# FR-11, FR-17: what makes a dataset stale -----------------------------------------------

NEEDS_NOTHING_HERE = CRASH_NOW.replace("crash_now", "needs_oxygen").replace(
    '"inputs": ["temperature"]', '"inputs": ["oxygen"]'
)


def test_each_cause_of_stale_and_only_the_datasets_it_affects(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-11] [FR-17] a dataset goes stale when a model it was built with is disabled, when
    a model whose inputs it holds becomes active, and when the mapping changes; a model
    whose inputs it lacks leaves it current. Nothing is rebuilt by any of these."""
    d = import_trip(client, trips)
    file = settings.user_data / "datasets" / f"{d['id']}.sqlite"
    built = file.read_bytes()

    def stale() -> bool:
        return bool(props(client, d["id"])["stale"])

    assert stale() is False
    add_model(core_of(client), settings, "needs_oxygen", NEEDS_NOTHING_HERE)
    assert stale() is False  # the trip has no oxygen column, so the model cannot affect it

    assert execute(client, "model-disable", {"name": "front_detector"}).status_code == 200
    assert stale() is True
    assert execute(client, "model-enable", {"name": "front_detector"}).status_code == 200
    assert stale() is False

    mapping = core_of(client).mapping_doc["text"]
    edited = mapping.replace("Temperature", "Sea temperature", 1)
    assert edited != mapping
    r = execute(client, "mapping-update", {"mapping": edited})
    assert r.json()["ok"] is True, r.text
    assert stale() is True
    assert execute(client, "mapping-update", {"mapping": mapping}).json()["ok"] is True
    assert stale() is False

    assert file.read_bytes() == built  # stale datasets are flagged, never rebuilt silently


def test_a_dataset_in_an_older_format_is_stale(
    client: TestClient, trips: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-11] a dataset built with a superseded dataset format is stale."""
    d = import_trip(client, trips)
    from embarjo_service import datafile

    monkeypatch.setattr(datafile, "FORMAT_VERSION", str(datafile.FORMAT_VERSION) + "-next")
    assert props(client, d["id"])["stale"] is True


# NFR-09: local binding ------------------------------------------------------------------


def other_addresses() -> list[str]:
    """This machine's IPv4 addresses other than loopback (none on an isolated host)."""
    found: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(str(info[4][0]))
    except OSError:
        pass
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # no packet is sent; this only picks a route
            found.add(str(s.getsockname()[0]))
        except OSError:
            pass
    return sorted(a for a in found if not a.startswith("127.") and a != "0.0.0.0")


def test_the_service_listens_on_loopback_only(tmp_path: Path) -> None:
    """[NFR-09] started with its defaults, the service is bound to 127.0.0.1 on the fixed
    port 8743 and cannot be reached on the machine's other addresses."""
    defaults = Settings(user_data=tmp_path / "u")
    assert (defaults.host, defaults.port, defaults.origin) == (
        "127.0.0.1",
        8743,
        "http://127.0.0.1:8743",
    )
    s = Settings(user_data=tmp_path / "user", port=free_port(), seed_models=False)
    with serve(s, start_jobs=False):
        with socket.create_connection(("127.0.0.1", s.port), timeout=2):
            pass
        for address in other_addresses():
            with pytest.raises(OSError):
                socket.create_connection((address, s.port), timeout=1).close()


def test_the_port_comes_from_the_fixed_default_and_the_host_cannot_be_set(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[NFR-09] no setting moves the service off 127.0.0.1."""
    monkeypatch.setenv("EMBARJO_USER_DATA", str(tmp_path))
    monkeypatch.setenv("EMBARJO_HOST", "0.0.0.0")
    monkeypatch.delenv("EMBARJO_PORT", raising=False)
    s = Settings.from_env()
    assert (s.host, s.port) == ("127.0.0.1", 8743)


# FR-56, FR-77: annotation export --------------------------------------------------------

AREA = {
    "type": "Polygon",
    "coordinates": [[[-17, 48], [-16, 48], [-16.5, 49.5], [-17, 49], [-17, 48]]],
}


def test_annotation_exports_carry_every_field(client: TestClient, trips: Path) -> None:
    """[FR-56] [FR-77] the CSV and GeoJSON exports hold every annotation of the dataset,
    manual and model, each with its id, source file hashes, times, area, note, tags,
    source, model name and version, pack, and created and modified times."""
    d = import_trip(client, trips)
    key = [f["hash"] for s in d["files"] for f in s["files"]]
    made = client.post(
        "/collections/annotations/items",
        json={
            "type": "Feature",
            "geometry": AREA,
            "properties": {
                "dataset_key": key,
                "time_start": d["time_start"],
                "time_end": d["time_end"],
                "note": 'a note, with a comma and a "quote"\nand a second line',
                "tags": ["Eddy", "check"],
            },
        },
    )
    assert made.status_code == 201, made.text
    manual_id = made.json()["id"]

    url = f"/collections/annotations/items?dataset={d['id']}"
    features = client.get(url + "&limit=1000").json()["features"]
    by_id = {f["id"]: f for f in features}
    assert {f["properties"]["source"] for f in features} == {"manual", "model"}

    wanted = {
        "id", "dataset_key", "time_start", "time_end", "note", "tags", "source",
        "model", "model_version", "pack", "created", "modified",
    }  # fmt: skip
    for f in features:
        assert wanted <= set(f["properties"]), sorted(wanted - set(f["properties"]))
    manual = by_id[manual_id]
    assert manual["geometry"] == AREA
    assert manual["properties"]["note"].endswith("and a second line")
    model = next(f for f in features if f["properties"]["source"] == "model")
    assert model["properties"]["model"] and model["properties"]["model_version"]

    text = client.get(url + "&f=csv").text
    rows = list(csv.DictReader(io.StringIO(text)))
    assert {r["id"] for r in rows} == set(by_id)
    for r in rows:
        p = by_id[r["id"]]["properties"]
        assert r["source"] == p["source"]
        assert r["model"] == (p["model"] or "")
        assert r["model_version"] == (p["model_version"] or "")
        assert r["time_start"] == (p["time_start"] or "")
        assert r["time_end"] == (p["time_end"] or "")
        assert r["note"] == p["note"]
        assert r["tags"].split(";") == p["tags"] or (r["tags"] == "" and p["tags"] == [])
        assert r["dataset_key"].split(";") == p["dataset_key"]
        assert (r["created"], r["modified"]) == (p["created"], p["modified"])
    row = next(r for r in rows if r["id"] == manual_id)
    assert [float(row[k]) for k in ("bbox_west", "bbox_south", "bbox_east", "bbox_north")] == [
        -17.0,
        48.0,
        -16.0,
        49.5,
    ]


def test_the_csv_export_carries_the_pack_and_the_area(client: TestClient, trips: Path) -> None:
    """[FR-77] the CSV export names each annotation's pack and holds its whole area as
    well-known text, beside the box around it; whole numbers carry no decimal point."""
    d = import_trip(client, trips)
    key = [f["hash"] for s in d["files"] for f in s["files"]]
    made = client.post(
        "/collections/annotations/items",
        json={
            "type": "Feature",
            "geometry": AREA,
            "properties": {"dataset_key": key, "note": "", "tags": []},
        },
    )
    assert made.status_code == 201, made.text
    url = f"/collections/annotations/items?dataset={d['id']}"
    features = {f["id"]: f for f in client.get(url + "&limit=1000").json()["features"]}
    rows = {r["id"]: r for r in csv.DictReader(io.StringIO(client.get(url + "&f=csv").text))}
    assert set(rows) == set(features)
    for aid, r in rows.items():
        assert r["pack"] == (features[aid]["properties"]["pack"] or "")
    assert {r["pack"] for r in rows.values()} >= {"", "pack1", "pack2"}
    manual = rows[made.json()["id"]]
    assert manual["geometry_wkt"] == "POLYGON ((-17 48, -16 48, -16.5 49.5, -17 49, -17 48))"
    assert [manual[k] for k in ("bbox_west", "bbox_south", "bbox_east", "bbox_north")] == [
        "-17",
        "48",
        "-16",
        "49.5",
    ]


def test_csv_numbers_and_shapes_are_written_one_way() -> None:
    """[FR-77] numbers in the CSV are the shortest text that reads back the same, with no
    exponent and no decimal point when whole; points, lines and polygons with holes are
    all written out."""
    from embarjo_service.routes.catalogue import csv_number, wkt

    cases = {48.0: "48", -16.5: "-16.5", 0.00001: "0.00001", 1e-7: "0.0000001", -0.0: "0"}
    cases |= {0.1 + 0.2: "0.30000000000000004", 180: "180", -179.999999: "-179.999999"}
    for value, text in cases.items():
        assert csv_number(value) == text
        assert float(text) == value
    assert csv_number(None) == ""
    assert wkt(None) == ""
    assert wkt({"type": "Point", "coordinates": [-16.2, 48]}) == "POINT (-16.2 48)"
    line = {"type": "LineString", "coordinates": [[0, 0], [1.5, 2]]}
    assert wkt(line) == "LINESTRING (0 0, 1.5 2)"
    holed = {
        "type": "Polygon",
        "coordinates": [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]],
    }
    assert wkt(holed) == "POLYGON ((0 0, 4 0, 4 4, 0 0), (1 1, 2 1, 2 2, 1 1))"


# FR-73: size limits ---------------------------------------------------------------------


def test_a_climatology_query_returns_at_most_the_stated_number_of_cells(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-73] a climatology query for exactly the most cells allowed is answered, and one
    for a single cell more is refused."""
    from embarjo_service.routes import reference

    url = "/collections/climatology/cube?bbox=-20,45,-10,52&parameter-name=temperature"
    full = client.get(url)
    assert full.status_code == 200, full.text
    cells = 1
    for n in full.json()["ranges"]["temperature"]["shape"]:
        cells *= n
    assert cells > 12
    monkeypatch.setattr(reference, "MAX_CELLS", cells)
    assert client.get(url).status_code == 200
    monkeypatch.setattr(reference, "MAX_CELLS", cells - 1)
    refused = client.get(url)
    assert (refused.status_code, refused.json()["code"]) == (400, "TooLarge")


def test_a_climatology_holds_at_most_the_stated_number_of_values(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-73] a climatology with exactly the most values allowed is installed, and one
    value more is rejected with the reason, leaving the previous climatology in force."""
    from embarjo_service import climatology

    from .test_climatology_install import write_nc

    nc = write_nc(tmp_path / "limit.nc")  # 12 months on a 3 by 3 grid: 108 values
    monkeypatch.setattr(climatology, "MAX_VALUES", 107)
    before = core_of(client).climatology["version"]
    body = execute(client, "climatology-install", {"path": str(nc)}).json()
    assert body["ok"] is False
    assert any("108 values is more than the 107 allowed" in r for r in body["reasons"])
    assert core_of(client).climatology["version"] == before
    monkeypatch.setattr(climatology, "MAX_VALUES", 108)
    assert execute(client, "climatology-install", {"path": str(nc)}).json()["ok"] is True


def test_the_shipped_limits_are_the_stated_ones() -> None:
    """[FR-73] the limits in force are 20 000 000 climatology values and 500 000 cells in
    one query."""
    from embarjo_service import climatology
    from embarjo_service.routes import reference

    assert climatology.MAX_VALUES == 20_000_000
    assert reference.MAX_CELLS == 500_000


# FR-80: housekeeping --------------------------------------------------------------------


def test_deleting_a_dataset_frees_its_file_at_once(
    client: TestClient, settings: Settings, trips: Path
) -> None:
    """[FR-80] the catalogue's size for a dataset is its file's size on disk, and deleting
    the dataset removes the file, and every variant's file, straight away."""
    d = import_trip(client, trips)
    folder = settings.user_data / "datasets"
    file = folder / f"{d['id']}.sqlite"
    assert d["size_bytes"] == file.stat().st_size > 0
    r = execute(
        client,
        "cold-start-run",
        {
            "dataset": d["id"],
            "label": "from the middle",
            "start_time": "2026-03-02T06:10:00Z",
            "window": ["2026-03-02T06:10:00Z", "2026-03-02T06:15:00Z"],
        },
    )
    assert wait(client, r.headers["location"])["status"] == "successful"
    assert len(list(folder.iterdir())) == 2

    out = execute(client, "dataset-delete", {"dataset": d["id"]})
    assert out.status_code == 200, out.text
    assert list(folder.iterdir()) == []


def _tagged(client: TestClient, d: dict[str, Any], tags: list[str]) -> str:
    made = client.post(
        "/collections/annotations/items",
        json={
            "type": "Feature",
            "geometry": None,
            "properties": {
                "dataset_key": [f["hash"] for s in d["files"] for f in s["files"]],
                "time_start": d["time_start"],
                "time_end": d["time_end"],
                "note": "SYNTHETIC",
                "tags": tags,
            },
        },
    )
    assert made.status_code == 201, made.text
    return str(made.json()["id"])


def _tags_of(client: TestClient, ident: str) -> list[str]:
    tags: list[str] = client.get(f"/collections/annotations/items/{ident}").json()["properties"][
        "tags"
    ]
    return tags


def _vocabulary(client: TestClient) -> dict[str, int]:
    features = client.get("/collections/tags/items").json()["features"]
    return {f["properties"]["tag"]: f["properties"]["usage_count"] for f in features}


def test_renaming_into_another_case_of_an_existing_tag_joins_it(
    client: TestClient, trips: Path
) -> None:
    """[FR-46] "edge" renamed to "FRONT" where "front" exists becomes "front": one tag is
    left, in the spelling that was there, and an annotation holding both holds it once."""
    d = import_trip(client, trips)
    front = _tagged(client, d, ["front"])
    edge = _tagged(client, d, ["edge", "check"])
    both = _tagged(client, d, ["Edge", "front"])
    assert _vocabulary(client) == {"check": 1, "edge": 2, "front": 2}

    done = execute(client, "tags-rename", {"from": "EDGE", "to": "FRONT"})
    assert done.status_code == 200, done.text

    assert _vocabulary(client) == {"check": 1, "front": 3}
    assert _tags_of(client, front) == ["front"]
    assert _tags_of(client, edge) == ["check", "front"]
    assert _tags_of(client, both) == ["front"]


def test_merging_into_another_case_of_an_existing_tag_joins_it(
    client: TestClient, trips: Path
) -> None:
    """[FR-46] merging tags into one that exists in another case keeps the existing
    spelling; merging into a tag that does not exist yet keeps the spelling typed."""
    d = import_trip(client, trips)
    kept = _tagged(client, d, ["Front"])
    a = _tagged(client, d, ["edge"])
    b = _tagged(client, d, ["boundary", "edge"])
    done = execute(client, "tags-merge", {"from": ["Edge", "BOUNDARY"], "to": "FRONT"})
    assert done.status_code == 200, done.text
    assert _vocabulary(client) == {"Front": 3}
    assert [_tags_of(client, i) for i in (kept, a, b)] == [["Front"], ["Front"], ["Front"]]

    done = execute(client, "tags-merge", {"from": ["front"], "to": "Shelf Break"})
    assert done.status_code == 200, done.text
    assert _vocabulary(client) == {"Shelf Break": 3}


def test_a_new_annotation_takes_the_spelling_a_tag_already_has(
    client: TestClient, trips: Path
) -> None:
    """[FR-46] tags match ignoring case as they are given: a tag typed in another case is
    stored in the spelling already in use, and a repeat in one list is stored once."""
    d = import_trip(client, trips)
    _tagged(client, d, ["Eddy"])
    again = _tagged(client, d, [" eddy ", "EDDY", "new one"])
    assert _tags_of(client, again) == ["Eddy", "new one"]
    assert _vocabulary(client) == {"Eddy": 2, "new one": 1}


def test_the_picker_offers_the_folders_used_most_recently_first(
    settings: Settings, trips: Path, tmp_path: Path
) -> None:
    """[FR-01] each folder a trip is imported from is remembered, the latest first and
    once only, and still after the service is started again: the picker opens on the
    first of them."""
    other = tmp_path / "elsewhere" / "synthetic-b"
    write_trip(other, rows=600)
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        assert execute(c, "fs-list", {}).json()["recent"] == []
        import_trip(c, trips)
        first = str((trips / "synthetic-a").resolve())
        assert execute(c, "fs-list", {}).json()["recent"] == [first]
        r = execute(c, "trip-import", {"folder": str(other), "label": "Synthetic B"})
        assert wait(c, r.headers["location"])["status"] == "successful"
        second = str(other.resolve())
        assert execute(c, "fs-list", {}).json()["recent"] == [second, first]
        # Looking at a folder is not using it: only an import moves it to the front.
        assert execute(c, "trip-preview", {"folder": first}).status_code == 200
        assert execute(c, "fs-list", {"path": first}).json()["recent"] == [second, first]
        r = execute(c, "trip-import", {"folder": first, "label": "x", "on_existing": "open"})
        assert r.status_code in (200, 201), r.text
        assert execute(c, "fs-list", {}).json()["recent"] == [first, second]
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        assert execute(c, "fs-list", {}).json()["recent"] == [first, second]


def test_a_second_installation_gives_the_same_trip_the_same_id(
    trips: Path, tmp_path: Path, edr_url: str
) -> None:
    """[FR-54] [FR-03] a copied state names datasets by id, so another installation must
    give the same files the same id, wherever its copy of the folder is and whatever the
    trip is labelled there."""
    import shutil

    copy = tmp_path / "another-pc" / "renamed-folder"
    shutil.copytree(trips / "synthetic-a", copy)
    ids = []
    for n, (folder, label) in enumerate([(trips / "synthetic-a", "Here"), (copy, "There")]):
        s = Settings(user_data=tmp_path / f"user-{n}", data_roots=[folder.parent], edr_url=edr_url)
        with TestClient(create_app(s), base_url=ORIGIN) as c:
            r = execute(c, "trip-import", {"folder": str(folder), "label": label})
            job = wait(c, r.headers["location"])
            assert job["status"] == "successful", job["message"]
            ids.append(job["dataset"])
    assert ids[0] == ids[1]


def test_nothing_installed_needs_gdal_duckdb_or_pygeoapi() -> None:
    """[NFR-04] [C-08] the locked Python packages hold no GDAL (nor a package that brings
    its library), no DuckDB and no pygeoapi, so the portable folder needs none of them."""
    import tomllib

    lock = tomllib.loads((Path(__file__).parents[2] / "uv.lock").read_text(encoding="utf-8"))
    names = {str(p["name"]).lower() for p in lock["package"]}
    assert len(names) > 20
    banned = {"gdal", "fiona", "rasterio", "pyogrio", "geopandas", "duckdb", "pygeoapi"}
    assert names & banned == set()


def _held_by_windows(monkeypatch: pytest.MonkeyPatch, refusals: int) -> list[str]:
    """Make every removal of a file fail as Windows makes it fail while another process,
    such as a worker stopped a moment ago, still holds the file: ``refusals`` times each."""
    real = Path.unlink
    tries: dict[str, int] = {}
    asked: list[str] = []

    def unlink(self: Path, missing_ok: bool = False) -> None:
        asked.append(self.name)
        tries[self.name] = tries.get(self.name, 0) + 1
        if self.exists() and tries[self.name] <= refusals:
            raise PermissionError(
                13, "The process cannot access the file because it is being used", str(self)
            )
        real(self, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", unlink)
    return asked


def test_a_stopped_build_s_files_are_removed_once_windows_lets_go(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-25] [NFR-06] [FR-09] after a hung model's worker is stopped, Windows may hold
    the part-built dataset file a moment longer; the removal waits for it instead of
    failing the build that is about to run again without that model."""
    from embarjo_service import jobs

    out = tmp_path / "ds-1.next"
    part = out.with_suffix(".part")
    part.write_bytes(b"SYNTHETIC part-built file")
    asked = _held_by_windows(monkeypatch, refusals=3)
    jobs._remove_partial(out)
    assert not part.exists()
    assert asked.count(part.name) == 4


def test_a_file_that_stays_held_fails_the_build_with_its_name(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-25] [NFR-06] a file still held when the wait runs out is not ignored: the error
    names it, so the build fails with a reason instead of writing over a file in use."""
    from embarjo_service import jobs

    out = tmp_path / "ds-1.next"
    part = out.with_suffix(".part")
    part.write_bytes(b"SYNTHETIC part-built file")
    _held_by_windows(monkeypatch, refusals=10_000)
    monkeypatch.setattr(jobs, "RELEASE_WAIT_SECONDS", 0.3)
    began = time.monotonic()
    with pytest.raises(PermissionError, match=part.name):
        jobs._remove_partial(out)
    assert 0.3 <= time.monotonic() - began < 5
    assert part.exists()
