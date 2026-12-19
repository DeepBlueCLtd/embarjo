"""Service settings, from the environment (the launcher sets them; tests pass them in)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Settings:
    #: User data folder: user.sqlite, datasets/, models/, mapping, logs/ (architecture §3.3).
    user_data: Path
    #: Folders the analyst may browse for trips (FR-01).
    data_roots: list[Path] = field(default_factory=list)
    host: str = "127.0.0.1"
    port: int = 8743
    #: FR-25 [120 s, proposed]: a model making no progress this long is hung.
    hang_seconds: float = 120.0
    #: FR-09 [2 GB, proposed]: stop a job when free space falls below this.
    min_free_disk: int = 2_000_000_000
    #: Register the demo models on first start (synthetic demo set-up).
    seed_models: bool = True
    #: Built client (``client/dist``), served at ``/app/`` on the same origin (AR-10).
    client_dir: Path | None = None
    #: Where the build worker reads the climatology EDR collection (FR-27). None: this
    #: service's own origin, which is always the case in the app; tests point builds at a
    #: separate loopback server because their service is not listening on a socket.
    edr_url: str | None = None
    #: FR-58: serve the trace events and the read-only inspect routes (contract §9). Off
    #: unless the service is started with it; the product never sets it.
    verification: bool = False
    #: False where the host has no threads or processes (the browser build, decision
    #: record 0008): work the service would hand to a thread runs on the event loop.
    threads: bool = True

    @property
    def origin(self) -> str:
        return f"http://{self.host}:{self.port}"

    @property
    def climatology_url(self) -> str:
        return self.edr_url or self.origin

    @classmethod
    def from_env(cls) -> Settings:
        user = Path(os.environ.get("EMBARJO_USER_DATA", Path.home() / "embarjo-data"))
        roots = [Path(p) for p in os.environ.get("EMBARJO_DATA_ROOTS", "").split(os.pathsep) if p]
        return cls(
            user_data=user,
            data_roots=roots or [user / "trips"],
            port=int(os.environ.get("EMBARJO_PORT", "8743")),
            hang_seconds=float(os.environ.get("EMBARJO_HANG_SECONDS", "120")),
            seed_models=os.environ.get("EMBARJO_SEED_MODELS", "1") != "0",
            verification=os.environ.get("EMBARJO_VERIFICATION", "0") == "1",
            client_dir=Path(os.environ["EMBARJO_CLIENT_DIR"])
            if os.environ.get("EMBARJO_CLIENT_DIR")
            else None,
        )
