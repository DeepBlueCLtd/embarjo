"""Off-browser journeys (V-11, WP-62): the launcher, the scientist's command line and the
file system, against a real service on the fixed port. Run with EMBARJO_JOURNEYS=1 (CI
runs them on Linux and Windows); skipped otherwise because they take port 8743.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest
from embarjo_launcher import config, port, upgrade

ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(
    os.environ.get("EMBARJO_JOURNEYS") != "1", reason="set EMBARJO_JOURNEYS=1 (uses port 8743)"
)


def _launch(app: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "EMBARJO_APP_FOLDER": str(app)}
    return subprocess.run(
        [sys.executable, "-m", "embarjo_launcher", "--no-browser", *args],
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _stop(user: Path) -> None:
    pid = int((user / "service.pid").read_text().strip())
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], check=False)
    else:
        os.kill(pid, 15)
    for _ in range(100):
        if port.check().state == "free":
            return
        time.sleep(0.1)


def _get(path: str) -> dict[str, object]:
    req = urllib.request.Request(config.ORIGIN + path, headers={"accept": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        body: dict[str, object] = json.loads(r.read())
        return body


@pytest.fixture
def app(tmp_path: Path) -> Iterator[Path]:
    """An app folder: the repository (its resources) with a settings file in a copy."""
    folder = tmp_path / "app"
    folder.mkdir()
    for part in ("contracts/reference", "helper/examples/models"):
        src = ROOT / part
        dst = folder / part
        dst.mkdir(parents=True)
        for f in src.glob("*.*"):
            dst.joinpath(f.name).write_bytes(f.read_bytes())
    user = tmp_path / "user"
    (folder / config.SETTINGS_FILE).write_text(
        f"user_data = {json.dumps(str(user))}\ndata_roots = [{json.dumps(str(tmp_path))}]\n"
    )
    assert port.check().state == "free", "port 8743 is busy"
    yield folder
    if (user / "service.pid").is_file() and port.check().state == "ours":
        _stop(user)


def test_start_twice_and_register_from_the_command_line(app: Path, tmp_path: Path) -> None:
    """[OPS-03] [FR-20] [V-11] start, start again (browser only), register with the CLI."""
    user = tmp_path / "user"
    assert _launch(app).returncode == 0
    assert port.check().state == "ours"
    first_pid = (user / "service.pid").read_text()
    assert _launch(app).returncode == 0  # already running: no second service
    assert (user / "service.pid").read_text() == first_pid
    cli = subprocess.run(
        [
            sys.executable, "-m", "embarjo_helper.cli", "register",
            str(user / "models" / "turn_rate.py"), "--user-data", str(user),
        ],
        capture_output=True, text=True, timeout=120,
    )  # fmt: skip
    assert cli.returncode == 0, cli.stdout + cli.stderr
    models = _get("/collections/models/items")["features"]
    assert any(f["properties"]["name"] == "turn_rate" for f in models)  # type: ignore[attr-defined]
    _stop(user)


def test_upgrade_backup_then_rollback(app: Path, tmp_path: Path) -> None:
    """[OPS-04] [NFR-05] [V-11] a new version backs up user.sqlite; rollback restores it."""
    user = tmp_path / "user"
    assert _launch(app).returncode == 0
    _stop(user)
    (user / upgrade.VERSION_FILE).write_text("0.0.1\n")  # as if an older version ran last
    assert _launch(app).returncode == 0
    assert any("user-0.0.1-before-" in p.name for p in upgrade.backups(user))
    assert _launch(app, "--restore-backup").returncode == 1  # refused while running
    _stop(user)
    r = _launch(app, "--restore-backup")
    assert r.returncode == 0, r.stderr
    assert "Restored" in r.stdout
