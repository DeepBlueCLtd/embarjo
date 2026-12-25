"""The verification extension (contract §9): trace events and read-only inspect routes."""

from __future__ import annotations

import dataclasses
import sqlite3
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import xarray as xr
from embarjo_service.app import create_app
from embarjo_service.settings import Settings
from embarjo_service.trace import CAPACITY, Trace
from fastapi.testclient import TestClient

from .conftest import ORIGIN
from .test_service import import_trip


@pytest.fixture
def verifying(settings: Settings) -> Iterator[TestClient]:
    on = dataclasses.replace(settings, verification=True)
    with TestClient(create_app(on), base_url=ORIGIN) as c:
        yield c


def events(c: TestClient, since: int = 0) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    while True:
        page = c.get(f"/_trace?since={since}").json()
        if not page["events"]:
            return out
        out += page["events"]
        since = page["next"]


def test_extension_is_off_unless_started_with_it(client: TestClient) -> None:
    """[FR-58] without the start-up setting the routes do not exist and nothing is traced."""
    assert client.get("/").json()["x-uuv-verification"] is False
    for path in ("/_trace", "/_inspect/files", "/_inspect/file", "/_inspect/netcdf"):
        r = client.get(path)
        assert (r.status_code, r.json()["code"]) == (404, "NotFound"), path
    assert client.post("/_inspect/sql", json={}).status_code == 404
    core = client.app.state.core  # type: ignore[attr-defined]
    assert core.trace.events == []


def test_setting_comes_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """[FR-58] EMBARJO_VERIFICATION=1 turns the extension on; anything else leaves it off."""
    monkeypatch.delenv("EMBARJO_VERIFICATION", raising=False)
    assert Settings.from_env().verification is False
    monkeypatch.setenv("EMBARJO_VERIFICATION", "1")
    assert Settings.from_env().verification is True


def test_requests_are_traced_in_order(verifying: TestClient) -> None:
    """[FR-58] each request and response is one http event, the guard's refusals included;
    the extension's own routes are not traced."""
    c = verifying
    assert c.get("/").json()["x-uuv-verification"] is True
    c.get("/collections?x=1")
    c.get("/", headers={"host": "localhost:8743"})
    c.post("/processes/fs-list/execution", json={"inputs": {}}, headers={"origin": "http://e.x"})
    c.get("/_inspect/files")
    got = [e for e in events(c) if e["kind"] == "http"]
    assert [e["seq"] for e in got] == sorted(e["seq"] for e in got)
    assert [(e["method"], e["path"], e["response"]["status"]) for e in got] == [
        ("GET", "/", 200),
        ("GET", "/collections", 200),
        ("GET", "/", 421),
        ("POST", "/processes/fs-list/execution", 403),
    ]
    assert got[1]["query"] == "x=1"
    assert got[0]["source"] == "service" and got[0]["time"].endswith("Z")
    assert '"x-uuv-api-version"' in got[0]["response"]["body"]
    assert got[3]["request"]["headers"]["origin"] == "http://e.x"
    assert got[3]["request"]["body"] == '{"inputs":{}}'
    assert got[0]["response"]["bytes"] == len(c.get("/").content)


def test_import_is_traced_end_to_end(verifying: TestClient, trips: Path) -> None:
    """[FR-58] a build shows its job states, the lines on the worker pipe and the worker's
    own summaries, and large bodies are reported by size only."""
    c = verifying
    d = import_trip(c, trips)
    r = c.get(
        f"/collections/observations/items?dataset={d['id']}&f=arrow"
        "&datetime=2026-03-02T06:00:00Z/2026-03-02T07:00:00Z"
    )
    assert r.status_code == 200
    got = events(c)
    states = [e["status"] for e in got if e["kind"] == "job"]
    assert states[0] == "accepted" and states[1] == "running" and states[-1] == "successful"
    pipe = [e for e in got if e["kind"] == "pipe"]
    assert pipe[0]["direction"] == "to-worker" and pipe[0]["line"]["kind"] == "build"
    assert pipe[0]["line"]["models"] == ["surface_temp", "front_detector"]
    lines = [e["line"] for e in pipe[1:]]
    assert {"beat", "phase"} <= set().union(*(set(line) for line in lines))
    stages = [line["stage"] for line in lines if "stage" in line]
    # A stage may report progress more than once; the stages come in the contract's order.
    assert list(dict.fromkeys(stages)) == [
        "read", "packs", "models", "climatology", "levels", "store"
    ]  # fmt: skip
    assert stages == sorted(stages, key=list(dict.fromkeys(stages)).index)
    assert "outcomes" in lines[-1]["result"] and "record" not in lines[-1]["result"]
    worker = [e for e in got if e["source"] == "worker"]
    kinds = [e["kind"] for e in worker]
    assert [k for k in dict.fromkeys(kinds)] == [
        "file",
        "quarantine",
        "packs",
        "model-chunk",
        "climatology",
        "levels",
        "stored",
    ]
    files = [e for e in worker if e["kind"] == "file"]
    assert {(f["pack"], f["rows"]) for f in files} == {("pack1", 600), ("pack2", 600)}
    chunk = next(e for e in worker if e["kind"] == "model-chunk")
    assert chunk["rows"] > 0 and set(chunk["inputs"]) and set(chunk["outputs"])
    assert all(
        "min" in s or "distinct" in s or s["nan"] == s["n"] for s in chunk["inputs"].values()
    )
    arrow = [e for e in got if e["kind"] == "http" and "f=arrow" in e["query"]][-1]
    assert arrow["response"]["body"] is None and arrow["response"]["bytes"] == len(r.content)


def test_trace_reads_wait_page_and_report_drops() -> None:
    """[FR-58] a read returns events after `since`, waits for the first new one when asked,
    and says how many events a slow reader missed."""
    import asyncio

    t = Trace(True)
    for i in range(CAPACITY + 10):
        t.add("service", "job", n=i)
    page = t.since(0, 5)
    assert page["dropped"] == 10 and [e["seq"] for e in page["events"]] == list(range(11, 16))
    assert page["next"] == 15
    head = t.since(t.seq)
    assert head == {"events": [], "next": t.seq, "dropped": 0}
    assert t.since(t.seq + 99, 1)["events"][0]["seq"] == 11  # a reader from an earlier run

    async def waiting() -> dict[str, Any]:
        threading.Timer(0.05, lambda: t.add("worker", "late")).start()
        return await t.read(t.seq, 5.0)

    late = asyncio.run(waiting())
    assert [e["kind"] for e in late["events"]] == ["late"]
    assert asyncio.run(t.read(t.seq, 0.05))["events"] == []


def test_trace_parameters_are_checked(verifying: TestClient) -> None:
    """[FR-58] bad `since`, `limit` or `wait` is a 400."""
    for q in ("since=x", "since=-1", "limit=0", "limit=1001", "wait=26", "wait=soon"):
        assert verifying.get(f"/_trace?{q}").status_code == 400, q
    assert verifying.get("/_trace?wait=0.05").json()["events"] == []


def test_inspect_files(verifying: TestClient, trips: Path, settings: Settings) -> None:
    """[FR-58] roots are the user data folder, the trip folders and each trip's source
    folder; listings and text reads stay inside them."""
    c = verifying
    d = import_trip(c, trips)
    roots = {r["id"]: r for r in c.get("/_inspect/files").json()["roots"]}
    assert list(roots) == ["user", "trips-1", f"dataset-{d['id']}"]
    top = c.get("/_inspect/files?root=user").json()
    assert top["path"] == ""
    names = {e["name"]: e for e in top["entries"]}
    assert names["datasets"]["kind"] == "folder" and names["datasets"]["size"] is None
    assert names["user.sqlite"]["kind"] == "file" and names["user.sqlite"]["size"] > 0
    assert [e["kind"] for e in top["entries"]] == sorted(
        (e["kind"] for e in top["entries"]), key=lambda k: k != "folder"
    )
    inner = c.get("/_inspect/files?root=user&path=datasets").json()
    assert inner["entries"][0]["path"] == f"datasets/{inner['entries'][0]['name']}"

    src = f"root=dataset-{d['id']}&path=PACK1_0001.csv"
    whole = c.get(f"/_inspect/file?{src}&limit=1048576").json()
    # Bytes, not text mode: the route reports the file as stored, whatever the line ends.
    text = (trips / "synthetic-a" / "PACK1_0001.csv").read_bytes().decode()
    assert whole["text"] == text and whole["eof"] is True and whole["size"] == len(text)
    assert whole["sha256"] == d["files"][0]["files"][0]["hash"].removeprefix("sha256:")
    part = c.get(f"/_inspect/file?{src}&offset=5&limit=10").json()
    assert (part["text"], part["offset"], part["length"], part["eof"]) == (text[5:15], 5, 10, False)

    assert c.get("/_inspect/files?root=nowhere").json()["code"] == "NoSuchRoot"
    assert c.get("/_inspect/files?root=user&path=../trips").json()["code"] == "OutsideRoot"
    assert c.get("/_inspect/file?root=user&path=/etc/passwd").json()["code"] == "OutsideRoot"
    assert c.get("/_inspect/file?root=user&path=missing.txt").status_code == 404
    assert c.get("/_inspect/file?root=user&path=datasets").json()["code"] == "NotAFile"
    assert c.get("/_inspect/files?root=user&path=user.sqlite").json()["code"] == "NotAFolder"
    assert c.get("/_inspect/file?root=user&path=user.sqlite").json()["code"] == "NotText"


def test_text_reads_keep_whole_characters(verifying: TestClient, settings: Settings) -> None:
    """[FR-58] a read that would cut a multi-byte character gives whole characters only."""
    (settings.user_data / "note.txt").write_text("aé€b", encoding="utf-8")  # 1+2+3+1 bytes

    def get(q: str) -> Any:
        return verifying.get(f"/_inspect/file?root=user&path=note.txt&{q}").json()

    assert (get("limit=2")["text"], get("limit=2")["length"]) == ("a", 1)
    cut = get("offset=2&limit=4")
    assert (cut["text"], cut["offset"], cut["length"]) == ("€", 3, 3)


def test_inspect_sql_is_read_only(verifying: TestClient, trips: Path, settings: Settings) -> None:
    """[FR-58] read-only SQL on the user database and a dataset file; writes are refused
    and the file is unchanged."""
    c = verifying
    d = import_trip(c, trips)

    def sql(path: str, text: str, **more: Any) -> Any:
        return c.post("/_inspect/sql", json={"root": "user", "path": path, "sql": text, **more})

    tables = sql("user.sqlite", "SELECT name FROM sqlite_master WHERE type='table' ORDER BY 1")
    assert tables.status_code == 200 and tables.json()["columns"] == ["name"]
    assert tables.json()["rows"] and tables.json()["truncated"] is False
    data = f"datasets/{d['id']}.sqlite"
    one = sql(data, "SELECT 1 AS a, x'0102' AS b, NULL AS c, 'é' AS d").json()
    assert one == {"columns": ["a", "b", "c", "d"], "rows": [[1, {"bytes": 2}, None, "é"]],
                   "truncated": False}  # fmt: skip
    many = sql(
        data,
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50) SELECT i FROM n",
        limit=7,
    ).json()
    assert len(many["rows"]) == 7 and many["truncated"] is True

    before = (settings.user_data / "user.sqlite").read_bytes()
    for bad in (
        "CREATE TABLE x(a)",
        "DELETE FROM meta",
        "SELECT 1; SELECT 2",
        "PRAGMA journal_mode=DELETE; ",
        "not sql",
    ):
        r = sql("user.sqlite", bad)
        assert (r.status_code, r.json()["code"]) == (400, "InvalidSql"), bad
    assert (settings.user_data / "user.sqlite").read_bytes() == before
    con = sqlite3.connect(settings.user_data / "user.sqlite")
    assert con.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    con.close()
    assert sql("mapping.csv", "SELECT 1").json()["code"] == "NotSqlite"
    assert sql("user.sqlite", "SELECT 1", limit=1001).status_code == 400
    assert c.post("/_inspect/sql", json={"root": "user"}).status_code == 400
    # The guard stands in front of the extension too (NFR-11).
    assert (
        c.post("/_inspect/sql", json={}, headers={"origin": "http://evil.example"}).status_code
        == 403
    )
    assert c.get("/_inspect/files", headers={"host": "evil.example"}).status_code == 421


def test_inspect_netcdf(verifying: TestClient, settings: Settings) -> None:
    """[FR-58] NetCDF metadata, and a slice of at most two dimensions. SYNTHETIC file."""
    values = np.arange(12 * 3 * 4, dtype="f4").reshape(12, 3, 4)
    values[0, 0, 0] = np.nan
    ds = xr.Dataset(
        {"temp": (("month", "lat", "lon"), values, {"units": "degC"})},
        coords={"month": np.arange(1, 13), "lat": [10.0, 11.0, 12.0], "lon": [0.0, 1.0, 2.0, 3.0]},
        attrs={"title": "SYNTHETIC test grid"},
    )
    ds.to_netcdf(settings.user_data / "grid.nc", engine="netcdf4")
    base = "/_inspect/netcdf?root=user&path=grid.nc"
    meta = verifying.get(base).json()
    assert meta["dimensions"] == {"month": 12, "lat": 3, "lon": 4}
    assert meta["attributes"]["title"] == "SYNTHETIC test grid" and "slice" not in meta
    temp = next(v for v in meta["variables"] if v["name"] == "temp")
    assert (temp["dimensions"], temp["shape"]) == (["month", "lat", "lon"], [12, 3, 4])
    assert temp["attributes"]["units"] == "degC" and temp["dtype"] == "float32"

    cut = verifying.get(f"{base}&variable=temp&index=month:0").json()["slice"]
    assert (cut["dimensions"], cut["shape"], cut["index"]) == (["lat", "lon"], [3, 4], {"month": 0})
    assert cut["coordinates"] == {"lat": [10.0, 11.0, 12.0], "lon": [0.0, 1.0, 2.0, 3.0]}
    assert cut["values"][0] == [None, 1.0, 2.0, 3.0] and cut["values"][2][3] == 11.0
    point = verifying.get(f"{base}&variable=temp&index=month:11,lat:2,lon:3").json()["slice"]
    assert point["values"] == 143.0 and point["dimensions"] == []

    assert verifying.get(f"{base}&variable=temp").json()["code"] == "SliceTooLarge"
    assert verifying.get(f"{base}&variable=nope").json()["code"] == "NoSuchVariable"
    assert verifying.get(f"{base}&variable=temp&index=month:12").status_code == 400
    assert verifying.get(f"{base}&variable=temp&index=depth:0").status_code == 400
    r = verifying.get("/_inspect/netcdf?root=user&path=mapping.csv")
    assert (r.status_code, r.json()["code"]) == (400, "NotNetcdf")
