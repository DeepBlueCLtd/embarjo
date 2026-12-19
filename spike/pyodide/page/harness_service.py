"""Spike harness, service side: the real FastAPI app with no server, no threads and no
subprocess. Requests are ASGI calls; builds go to a second interpreter through ``run_worker``.

SPIKE CODE: it shows which seams the production code needs. It is not product code.
"""

from __future__ import annotations

import json
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import anyio.to_thread
from embarjo_service import jobs as jobs_mod
from embarjo_service.app import create_app
from embarjo_service.settings import Settings

Doc = dict[str, Any]


async def _inline(func: Callable[..., Any], *args: Any, **_kw: Any) -> Any:
    """Pyodide has no threads: work that the service hands to a thread pool runs inline.
    Queries are serialised anyway (AR-08), so this changes no observable behaviour."""
    return func(*args)


anyio.to_thread.run_sync = _inline  # type: ignore[assignment]

HOST = "127.0.0.1:8743"
TRACE: list[Doc] = []


def make_app(user_data: str, trips: str) -> Any:
    settings = Settings(user_data=Path(user_data), data_roots=[Path(trips)], seed_models=True)
    return create_app(settings, start_jobs=False)


async def asgi(
    app: Any, method: str, target: str, body: bytes = b"", headers: dict[str, str] | None = None
) -> tuple[int, dict[str, str], bytes]:
    path, _, query = target.partition("?")
    hdrs = {"host": HOST, "accept": "application/json", **(headers or {})}
    if body:
        hdrs.setdefault("content-type", "application/json")
        hdrs["content-length"] = str(len(body))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query.encode(),
        "root_path": "",
        "headers": [(k.lower().encode(), v.encode()) for k, v in hdrs.items()],
        "client": ("127.0.0.1", 50000),
        "server": ("127.0.0.1", 8743),
    }
    sent = False
    out: Doc = {"status": 0, "headers": {}, "body": bytearray()}

    async def receive() -> Doc:
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(msg: Doc) -> None:
        if msg["type"] == "http.response.start":
            out["status"] = msg["status"]
            out["headers"] = {k.decode(): v.decode() for k, v in msg.get("headers", [])}
        elif msg["type"] == "http.response.body":
            out["body"] += msg.get("body", b"")

    t0 = time.perf_counter()
    await app(scope, receive, send)
    TRACE.append(
        {
            "kind": "http",
            "method": method,
            "target": target,
            "status": out["status"],
            "ms": round((time.perf_counter() - t0) * 1000, 1),
            "bytes": len(out["body"]),
        }
    )
    return out["status"], out["headers"], bytes(out["body"])


Worker = Callable[[Doc], Awaitable[list[Doc]]]


async def run_jobs(app: Any, run_worker: Worker) -> None:
    """The job loop as a coroutine. Mirrors JobEngine._run for build jobs only; the
    production seam would make JobEngine itself take an async runner."""
    engine = app.state.jobs
    core = engine.core
    while (job := engine._next()) is not None:
        engine.busy = True
        with core.lock:
            job["status"] = "running"
            job["started"] = jobs_mod.now_iso()
            core.save()
            fingerprint = core.build_fingerprint()
            dataset = core.datasets.get(job["dataset"])
        try:
            if dataset is None or job["processID"] == "cold-start-run":
                raise jobs_mod.BuildFailed("spike: only import and rebuild are wired")
            out = core.data_path(dataset["id"]).with_suffix(".next.sqlite")
            spec = engine._spec("build", out, folder=dataset["source_folder"])
            result = None
            for line in await run_worker(spec):
                TRACE.append({"kind": "worker", "line": line})
                if "progress" in line:
                    job["progress"] = line["progress"]
                    job["message"] = line["message"]
                elif "result" in line:
                    result = line["result"]
                elif "error" in line:
                    raise jobs_mod.BuildFailed(line["error"])
            if result is None:
                raise jobs_mod.BuildFailed("worker gave no result")
            with core.lock:
                engine._commit(job, dataset, result, out, fingerprint)
        except jobs_mod.BuildFailed as e:
            with core.lock:
                engine._finish(job, "failed", str(e))
        finally:
            engine.busy = False
            with core.lock:
                core.save()


def trace_json() -> str:
    return json.dumps(TRACE)
