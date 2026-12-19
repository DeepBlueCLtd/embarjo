"""The settings file (OPS-02): ``embarjo-settings.toml`` in the app folder.

Every key is optional::

    user_data = 'D:\\embarjo-data'     # default: %LOCALAPPDATA%\\embarjo (OPS-02)
    data_roots = ['D:\\trips']        # picker starting points; default: <user data>\\trips
    browser = 'edge'                  # edge | chrome | firefox | default [edge, proposed]
    hang_seconds = 120                # FR-25 [proposed]

The port is fixed (NFR-09) and is not a setting.
"""

from __future__ import annotations

import os
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SETTINGS_FILE = "embarjo-settings.toml"
PORT = 8743
HOST = "127.0.0.1"
ORIGIN = f"http://{HOST}:{PORT}"


def default_user_data() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA")
        if base:
            return Path(base) / "embarjo"
    return Path.home() / ".local" / "share" / "embarjo"


@dataclass
class LauncherSettings:
    app_folder: Path
    user_data: Path
    data_roots: list[Path] = field(default_factory=list)
    browser: str = "edge"
    hang_seconds: float = 120.0

    def service_env(self) -> dict[str, str]:
        """Environment for the service process (service/README.md)."""
        env = {
            "EMBARJO_USER_DATA": str(self.user_data),
            "EMBARJO_DATA_ROOTS": os.pathsep.join(str(p) for p in self.data_roots),
            "EMBARJO_PORT": str(PORT),
            "EMBARJO_HANG_SECONDS": str(self.hang_seconds),
            "EMBARJO_RESOURCES": str(self.app_folder),
        }
        client = self.app_folder / "client-dist"
        if (client / "index.html").is_file():
            env["EMBARJO_CLIENT_DIR"] = str(client)
        return env


def load(app_folder: Path) -> LauncherSettings:
    path = app_folder / SETTINGS_FILE
    raw: dict[str, Any] = {}
    if path.is_file():
        with path.open("rb") as f:
            raw = tomllib.load(f)
    unknown = set(raw) - {"user_data", "data_roots", "browser", "hang_seconds"}
    if unknown:
        raise ValueError(f"{path}: unknown settings {', '.join(sorted(unknown))}")
    user = Path(raw["user_data"]).expanduser() if "user_data" in raw else default_user_data()
    roots = [Path(p).expanduser() for p in raw.get("data_roots", [])] or [user / "trips"]
    return LauncherSettings(
        app_folder=app_folder,
        user_data=user,
        data_roots=roots,
        browser=str(raw.get("browser", "edge")),
        hang_seconds=float(raw.get("hang_seconds", 120)),
    )
