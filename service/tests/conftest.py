"""Fixtures: a small SYNTHETIC trip on disk and a service app over a temporary user folder."""

from __future__ import annotations

import math
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import uvicorn
from embarjo_service.app import create_app
from embarjo_service.settings import Settings
from fastapi import FastAPI
from fastapi.testclient import TestClient

ORIGIN = "http://127.0.0.1:8743"
START = datetime(2026, 3, 2, 6, 0, 0, tzinfo=UTC)


def write_trip(folder: Path, rows: int = 1200) -> Path:
    """Two sensor packs with the same instruments, two files each, 1 Hz (CON-03). The
    second pack reads 0.3 °C warmer. SYNTHETIC data, labelled as such."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "README.txt").write_text("SYNTHETIC test trip; not real data\n")
    half = rows // 2
    header = "Time,Latitude,Longitude,Temperature,Conductivity,Pressure,Heading,Speed,Depth,Mode"
    for k, pack in enumerate(("PACK1", "PACK2")):
        for part, (a, b) in enumerate([(0, half), (half, rows)], start=1):
            lines = [header]
            for i in range(a, b):
                t = (START + timedelta(seconds=i)).strftime("%Y-%m-%dT%H:%M:%SZ")
                lat, lon = 48.5 + i * 1e-5, -16.2 - i * 1e-5
                mode = "survey" if i < rows * 0.7 else "transit"
                temp = 13 + 2 * math.sin(i / 200) + 0.3 * k
                heading = (250 + i * 0.3) % 360
                lines.append(
                    f"{t},{lat:.6f},{lon:.6f},{temp:.4f},41.4,10.1,{heading:.2f},1.5,20.0,{mode}"
                )
            (folder / f"{pack}_{part:04d}.csv").write_text("\n".join(lines) + "\n")
    return folder


@pytest.fixture
def trips(tmp_path: Path) -> Path:
    root = tmp_path / "trips"
    write_trip(root / "synthetic-a")
    return root


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@contextmanager
def serve(settings: Settings, *, start_jobs: bool = True) -> Iterator[FastAPI]:
    """The service on a real loopback socket at ``settings.port``, in a thread."""
    app = create_app(settings, start_jobs=start_jobs)
    config = uvicorn.Config(app, host="127.0.0.1", port=settings.port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(200):
        if server.started:
            break
        time.sleep(0.05)
    assert server.started, "loopback service did not start"
    try:
        yield app
    finally:
        server.should_exit = True
        thread.join(timeout=10)


@pytest.fixture(scope="session")
def edr_url(tmp_path_factory: pytest.TempPathFactory) -> Iterator[str]:
    """A real service on a loopback socket, for the build worker's climatology reads (FR-27).

    The services under test run inside TestClient and listen on no socket, so their builds
    read the EDR collection from this one instead. It runs no jobs.
    """
    s = Settings(user_data=tmp_path_factory.mktemp("edr"), port=free_port(), seed_models=False)
    with serve(s, start_jobs=False):
        yield s.origin


@pytest.fixture
def settings(tmp_path: Path, trips: Path, edr_url: str) -> Settings:
    return Settings(
        user_data=tmp_path / "user", data_roots=[trips], hang_seconds=3, edr_url=edr_url
    )


@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        yield c
