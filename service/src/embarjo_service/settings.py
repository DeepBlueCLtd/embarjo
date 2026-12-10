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

    @property
    def origin(self) -> str:
        return f"http://{self.host}:{self.port}"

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
            client_dir=Path(os.environ["EMBARJO_CLIENT_DIR"])
            if os.environ.get("EMBARJO_CLIENT_DIR")
            else None,
        )
