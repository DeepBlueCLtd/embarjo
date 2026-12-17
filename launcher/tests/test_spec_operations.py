"""[OPS-02] [OPS-04] The launcher against the system specification's fixtures
(docs/spec/operations/fixtures/). The launcher is Python only, so there is no mock runner."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest
from embarjo_launcher import config, upgrade

SPEC = Path(__file__).resolve().parents[2] / "docs/spec/operations/fixtures"


def cases(operation: str) -> list[Any]:
    for path in sorted(SPEC.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["operation"] == operation:
            return [pytest.param(c, id=c["id"]) for c in data["cases"]]
    raise AssertionError(f"no fixtures for {operation}")


@pytest.mark.parametrize("case", cases("launcherSettings"))
def test_launcher_settings(case: dict[str, Any], tmp_path: Path) -> None:
    """[OPS-02] the settings file (OPR-02)."""
    (tmp_path / config.SETTINGS_FILE).write_text(case["given"]["text"], encoding="utf-8")
    try:
        s = config.load(tmp_path)
    except ValueError as e:
        assert "unknown settings" in str(e)
        got: dict[str, Any] = {"error": "UnknownSetting"}
    else:
        got = {
            "result": {
                "user_data": s.user_data.as_posix(),
                "data_roots": [p.as_posix() for p in s.data_roots],
                "browser": s.browser,
                "hang_seconds": s.hang_seconds,
            }
        }
    assert got == case["expect"]


@pytest.mark.parametrize("case", cases("backupBeforeUpgrade"))
def test_backup_before_upgrade(case: dict[str, Any], tmp_path: Path) -> None:
    """[OPS-04] the pre-upgrade backup (OPR-05)."""
    g = case["given"]
    if g["databaseExists"]:
        sqlite3.connect(tmp_path / "user.sqlite").close()
    if g["previousVersion"] is not None:
        (tmp_path / upgrade.VERSION_FILE).write_text(g["previousVersion"] + "\n")
    backup = upgrade.backup_before_upgrade(tmp_path, g["version"])
    want = case["expect"]["result"]
    if want is None:
        assert backup is None
    else:
        assert backup is not None and backup.name.startswith(want)
        assert backup.name.endswith(".sqlite") and len(backup.name) == len(want) + 16 + 7
    assert (tmp_path / upgrade.VERSION_FILE).read_text().strip() == g["version"]
