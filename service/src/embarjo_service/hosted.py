"""The service inside a host that has no sockets, threads or processes (decision record
0008): the browser build of the verification environment, where this module runs in one
Pyodide interpreter and the build worker in another.

The host supplies two callables and nothing else, so this module imports nothing of the
browser and runs under CPython too, where the tests drive it:

- ``start_worker(worker_id, spec, paths)``: start a build worker elsewhere on the job
  ``spec`` (JSON text), having first given it the files at ``paths``. The host then calls
  ``Host.worker_line`` for each JSON line the worker writes, and ``Host.worker_done``
  once the worker has ended and the file it wrote is in place here.
- ``stop_worker(worker_id)``: stop that worker now.

Requests arrive through ``Host.request``, which calls the real application over ASGI with
the headers the caller gave: the local-request guard sees the same Host and Origin as on
the PC.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, MutableMapping
from pathlib import Path
from typing import Any

from .app import create_app
from .runner import Worker
from .settings import Settings

Doc = dict[str, Any]

StartWorker = Callable[[int, str, list[str]], None]
StopWorker = Callable[[int], None]


def worker_inputs(spec: Doc) -> list[str]:
    """The files a build worker reads for this job: the trip's files, the model scripts
    with the modules beside them, and the dataset a variant starts from."""
    paths: set[Path] = set()
    if spec.get("folder") and Path(spec["folder"]).is_dir():
        paths |= {p for p in Path(spec["folder"]).iterdir() if p.is_file()}
    for model in spec["models"]:
        script = Path(model["abs_path"])
        paths |= {p for p in script.parent.glob("*.py") if p.is_file()}
    if spec.get("base"):
        paths.add(Path(spec["base"]))
    return sorted(str(p) for p in paths)


class _HostedWorker:
    def __init__(self, worker_id: int, stop: StopWorker) -> None:
        self.id = worker_id
        self._stop = stop
        self._lines: asyncio.Queue[str | None] = asyncio.Queue()
        self._done = asyncio.Event()

    def push(self, line: str | None) -> None:
        self._lines.put_nowait(line)

    def done(self) -> None:
        self._lines.put_nowait(None)
        self._done.set()

    async def line(self, timeout: float) -> str | None:
        return await asyncio.wait_for(self._lines.get(), timeout)

    def kill(self) -> None:
        if not self._done.is_set():
            self._stop(self.id)
            self.done()

    async def wait(self) -> int | None:
        await self._done.wait()
        return None


class HostedRunner:
    """The runner seam for a host that runs the build worker elsewhere."""

    def __init__(self, start: StartWorker, stop: StopWorker) -> None:
        self._start = start
        self._stop = stop
        self._next = 0
        self.workers: dict[int, _HostedWorker] = {}

    def start(self, spec: str, log_dir: Path) -> Worker:
        self._next += 1
        worker = _HostedWorker(self._next, self._stop)
        self.workers[worker.id] = worker
        self._start(worker.id, spec, worker_inputs(json.loads(spec)))
        return worker


class Host:
    def __init__(
        self,
        user_data: str,
        trips: str,
        start_worker: StartWorker,
        stop_worker: StopWorker,
        *,
        hang_seconds: float = 120.0,
        edr_url: str | None = None,
    ) -> None:
        self.settings = Settings(
            user_data=Path(user_data),
            data_roots=[Path(trips)],
            hang_seconds=hang_seconds,
            edr_url=edr_url,
            verification=True,
            threads=False,
        )
        self.runner = HostedRunner(start_worker, stop_worker)
        self.app = create_app(self.settings, start_jobs=False, runner=self.runner)

    async def start(self) -> None:
        """What the application's start-up does on the PC: recover, then run jobs."""
        self.app.state.jobs.start()

    def worker_line(self, worker_id: int, line: str) -> None:
        worker = self.runner.workers.get(worker_id)
        if worker is not None:
            worker.push(line)

    def worker_done(self, worker_id: int) -> None:
        worker = self.runner.workers.pop(worker_id, None)
        if worker is not None:
            worker.done()

    async def request(
        self, method: str, target: str, headers: list[tuple[str, str]], body: bytes
    ) -> tuple[int, list[tuple[str, str]], bytes]:
        """One HTTP exchange with the application: status, headers and body."""
        path, _, query = target.partition("?")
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
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers],
            "client": ("127.0.0.1", 50000),
            "server": (self.settings.host, self.settings.port),
        }
        sent = False
        status = 0
        out_headers: list[tuple[str, str]] = []
        chunks: list[bytes] = []

        async def receive() -> MutableMapping[str, Any]:
            nonlocal sent
            if sent:
                return {"type": "http.disconnect"}
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}

        async def send(msg: MutableMapping[str, Any]) -> None:
            nonlocal status, out_headers
            if msg["type"] == "http.response.start":
                status = msg["status"]
                out_headers = [(k.decode(), v.decode()) for k, v in msg.get("headers", [])]
            elif msg["type"] == "http.response.body":
                chunks.append(bytes(msg.get("body", b"")))

        await self.app(scope, receive, send)
        return status, out_headers, b"".join(chunks)
