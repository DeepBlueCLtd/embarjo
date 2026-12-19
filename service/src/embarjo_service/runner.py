"""The job runner seam (decision record 0008): how the job layer starts a build worker and
reads its JSON lines.

On the PC a build worker is a child process (``SubprocessRunner``). A host without
processes or threads, such as the browser build of the verification environment, supplies
its own runner with the same three operations, so the job layer itself is the same code in
both.
"""

from __future__ import annotations

import queue
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Protocol


class Worker(Protocol):
    """One running build worker."""

    async def line(self, timeout: float) -> str | None:
        """The worker's next JSON line, or None once it has stopped. Raises TimeoutError
        when no line arrives within ``timeout`` seconds."""
        ...

    def kill(self) -> None:
        """Stop the worker now (cancel, or a hung model)."""
        ...

    async def wait(self) -> int | None:
        """Wait for the worker to end, so that the files it wrote are in place; its exit
        code where there is one."""
        ...


class Runner(Protocol):
    def start(self, spec: str, log_dir: Path) -> Worker:
        """Start a build worker on the job ``spec`` (JSON text)."""
        ...


class _Process:
    def __init__(self, spec: str, log_dir: Path) -> None:
        self._err = open(log_dir / "build-worker.log", "a", encoding="utf-8")  # noqa: SIM115
        self._proc = subprocess.Popen(
            [sys.executable, "-m", "embarjo_service.build_worker"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self._err,
            text=True,
            encoding="utf-8",
        )
        assert self._proc.stdin is not None and self._proc.stdout is not None
        self._proc.stdin.write(spec)
        self._proc.stdin.close()
        self._lines: queue.Queue[str | None] = queue.Queue()
        threading.Thread(target=self._read, args=(self._proc.stdout,), daemon=True).start()

    def _read(self, stream: Any) -> None:
        for line in stream:
            self._lines.put(line)
        self._lines.put(None)

    async def line(self, timeout: float) -> str | None:
        # Blocking is right here: the caller's event loop belongs to the job thread alone.
        try:
            return self._lines.get(timeout=timeout)
        except queue.Empty:
            raise TimeoutError from None

    def kill(self) -> None:
        if self._proc.poll() is None:
            self._proc.kill()

    async def wait(self) -> int | None:
        code = self._proc.wait()
        self._err.close()
        return code


class SubprocessRunner:
    """The PC's runner: ``python -m embarjo_service.build_worker``, job on stdin, JSON
    lines on stdout, model prints and tracebacks appended to ``build-worker.log``."""

    def start(self, spec: str, log_dir: Path) -> Worker:
        return _Process(spec, log_dir)
