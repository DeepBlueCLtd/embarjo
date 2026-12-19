"""The hosted service (decision record 0008): the same job layer with no job thread and
the build worker somewhere else, driven here under CPython as the browser host drives it."""

from __future__ import annotations

import asyncio
import json
import threading
import urllib.request
from pathlib import Path
from typing import Any

from embarjo_service import hosted_worker
from embarjo_service.hosted import Host

HEADERS = [("host", "127.0.0.1:8743")]


class Elsewhere:
    """Stands in for the second interpreter: runs each worker in a thread and hands its
    lines back on the service's loop."""

    def __init__(self) -> None:
        self.host: Host | None = None
        self.loop: asyncio.AbstractEventLoop | None = None
        self.started: list[tuple[int, list[str]]] = []
        self.stopped: list[int] = []
        self.hold = threading.Event()
        self.hold.set()

    def start(self, worker_id: int, spec: str, paths: list[str]) -> None:
        self.started.append((worker_id, paths))
        host, loop = self.host, self.loop
        assert host is not None and loop is not None

        def emit(line: str) -> None:
            self.hold.wait()
            if worker_id in self.stopped:
                raise SystemExit  # a stopped worker runs no further
            loop.call_soon_threadsafe(host.worker_line, worker_id, line)

        def work() -> None:
            try:
                hosted_worker.run(spec, emit)
            except SystemExit:
                return
            loop.call_soon_threadsafe(host.worker_done, worker_id)

        threading.Thread(target=work, daemon=True).start()

    def stop(self, worker_id: int) -> None:
        self.stopped.append(worker_id)
        self.hold.set()


async def call(host: Host, method: str, target: str, body: Any = None) -> tuple[int, Any]:
    raw = json.dumps(body).encode() if body is not None else b""
    status, headers, out = await host.request(method, target, HEADERS, raw)
    kind = dict(headers).get("content-type", "")
    return status, json.loads(out) if kind.startswith("application/json") else out


async def finished(host: Host, job: str) -> dict[str, Any]:
    for _ in range(600):
        _, doc = await call(host, "GET", f"/jobs/{job}")
        if doc["status"] in ("successful", "failed", "dismissed"):
            return dict(doc)
        await asyncio.sleep(0.05)
    raise TimeoutError(job)


def make(tmp_path: Path, trips: Path, edr_url: str, **more: Any) -> tuple[Host, Elsewhere]:
    other = Elsewhere()
    host = Host(
        str(tmp_path / "user"), str(trips), other.start, other.stop, edr_url=edr_url, **more
    )
    other.host = host
    return host, other


def test_import_query_and_trial_without_threads(tmp_path: Path, trips: Path, edr_url: str) -> None:
    """[FR-58] [FR-09] [FR-20] the hosted service imports a trip, answers a query and
    runs a registration trial with the worker elsewhere; the guard still stands
    (NFR-11) and the trace shows the worker's lines."""

    async def scenario() -> None:
        host, other = make(tmp_path, trips, edr_url)
        other.loop = asyncio.get_running_loop()
        await host.start()
        status, _, _ = await host.request("GET", "/", [("host", "evil.example")], b"")
        assert status == 421
        folder = str(trips / "synthetic-a")
        status, job = await call(
            host,
            "POST",
            "/processes/trip-import/execution",
            {"inputs": {"folder": folder, "label": "A"}},
        )
        assert status == 201, job
        done = await finished(host, job["jobID"])
        assert done["status"] == "successful", done["message"]
        _, paths = other.started[0]
        assert str(trips / "synthetic-a" / "PACK1_0001.csv") in paths
        assert any(Path(p).as_posix().endswith("models/surface_temp.py") for p in paths)
        status, rows = await call(
            host,
            "GET",
            f"/collections/observations/items?dataset={done['dataset']}&limit=3"
            "&datetime=2026-03-02T06:00:00Z/2026-03-02T07:00:00Z",
        )
        assert status == 200 and len(rows["features"]) == 3
        _, trace = await call(host, "GET", "/_trace")
        kinds = {(e["source"], e["kind"]) for e in trace["events"]}
        assert {
            ("service", "http"),
            ("service", "job"),
            ("service", "pipe"),
            ("worker", "stored"),
        } <= kinds

        descriptor = {
            "name": "turn_rate",
            "version": "1.0.0",
            "inputs": ["heading"],
            "outputs": [
                {"name": "rate", "unit": "°/s", "kind": "continuous"},
                {"name": "manoeuvre", "unit": "", "kind": "categorical"},
            ],
            "annotations": [],
            "seed": 0,
        }
        status, reg = await call(
            host,
            "POST",
            "/processes/model-register/execution",
            {"inputs": {"path": "models/turn_rate.py", "descriptor": descriptor}},
        )
        assert status == 200 and reg["ok"] is True, reg

    asyncio.run(scenario())


def test_cancel_stops_the_worker_elsewhere(tmp_path: Path, trips: Path, edr_url: str) -> None:
    """[FR-09] cancelling a running hosted build stops its worker and leaves no dataset."""

    async def scenario() -> None:
        host, other = make(tmp_path, trips, edr_url)
        other.loop = asyncio.get_running_loop()
        other.hold.clear()  # the worker stalls before its first line
        await host.start()
        _, job = await call(
            host,
            "POST",
            "/processes/trip-import/execution",
            {"inputs": {"folder": str(trips / "synthetic-a"), "label": "A"}},
        )
        for _ in range(100):
            if other.started:
                break
            await asyncio.sleep(0.02)
        status, _ = await call(host, "DELETE", f"/jobs/{job['jobID']}")
        assert status == 200
        done = await finished(host, job["jobID"])
        assert done["status"] == "dismissed"
        assert other.stopped == [other.started[0][0]]
        _, items = await call(host, "GET", "/collections/datasets/items")
        assert items["features"] == []

    asyncio.run(scenario())


def test_worker_http_goes_through_the_host() -> None:
    """[FR-27] the hosted worker's HTTP reads go through the host's blocking fetch."""
    seen: list[str] = []

    def fetch(url: str) -> tuple[int, str]:
        seen.append(url)
        return (404, '{"code":"NotFound"}') if "missing" in url else (200, '{"ok":true}')

    hosted_worker.route_http(fetch)
    try:
        with urllib.request.urlopen("http://127.0.0.1:8743/collections/climatology") as r:
            assert (r.status, json.load(r)) == (200, {"ok": True})
        try:
            urllib.request.urlopen("http://127.0.0.1:8743/missing")
            raise AssertionError("expected an HTTP error")
        except urllib.error.HTTPError as e:
            assert e.code == 404 and json.load(e) == {"code": "NotFound"}
        assert seen == [
            "http://127.0.0.1:8743/collections/climatology",
            "http://127.0.0.1:8743/missing",
        ]
    finally:
        urllib.request.install_opener(urllib.request.build_opener())
