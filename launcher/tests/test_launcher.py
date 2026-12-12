"""Launcher: settings file, port checks, upgrade backup and rollback."""

from __future__ import annotations

import json
import socket
import sqlite3
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from embarjo_launcher import config, port, upgrade


def test_settings_file(tmp_path: Path) -> None:
    """[OPS-02] user data and data roots come from the settings file; unknown keys fail."""
    (tmp_path / config.SETTINGS_FILE).write_text(
        f"user_data = '{tmp_path / 'u'}'\ndata_roots = ['{tmp_path / 't'}']\nbrowser = 'firefox'\n"
    )
    s = config.load(tmp_path)
    assert s.user_data == tmp_path / "u"
    assert s.data_roots == [tmp_path / "t"]
    env = s.service_env()
    assert env["EMBARJO_PORT"] == "8743"
    assert env["EMBARJO_RESOURCES"] == str(tmp_path)
    (tmp_path / config.SETTINGS_FILE).write_text("port = 9000\n")
    with pytest.raises(ValueError, match="unknown settings port"):
        config.load(tmp_path)


def test_defaults_without_settings_file(tmp_path: Path) -> None:
    """[OPS-02] without a settings file the user data folder is the per-user default."""
    s = config.load(tmp_path)
    assert s.user_data == config.default_user_data()
    assert s.data_roots == [s.user_data / "trips"]


class _Landing(BaseHTTPRequestHandler):
    body = b"{}"

    def do_GET(self) -> None:
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(self.body)

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def server() -> Iterator[HTTPServer]:
    s = HTTPServer(("127.0.0.1", 0), _Landing)
    t = threading.Thread(target=s.serve_forever, daemon=True)
    t.start()
    yield s
    s.shutdown()


def test_port_states(server: HTTPServer) -> None:
    """[NFR-10] a port held by another program is reported; our service is recognised."""
    p = server.server_address[1]
    _Landing.body = b'{"title": "something else"}'
    assert port.check("127.0.0.1", p).state == "other"
    _Landing.body = json.dumps({"x-uuv-api-version": "0.4"}).encode()
    assert port.check("127.0.0.1", p).state == "ours"
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        free = s.getsockname()[1]
    assert port.check("127.0.0.1", free).state == "free"


def _db(path: Path, value: str) -> None:
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE IF NOT EXISTS t (v TEXT)")
    con.execute("DELETE FROM t")
    con.execute("INSERT INTO t VALUES (?)", (value,))
    con.commit()
    con.close()


def test_upgrade_backup_and_rollback(tmp_path: Path) -> None:
    """[OPS-04] [NFR-05] a new version backs up user.sqlite first; rollback restores it."""
    db = tmp_path / "user.sqlite"
    _db(db, "v1 data")
    assert upgrade.backup_before_upgrade(tmp_path, "0.1.0") is not None  # unknown previous
    assert upgrade.backup_before_upgrade(tmp_path, "0.1.0") is None  # same version again
    backup = upgrade.backup_before_upgrade(tmp_path, "0.2.0")
    assert backup is not None
    assert "user-0.1.0-before-0.2.0" in backup.name
    _db(db, "migrated by 0.2.0")
    restored = upgrade.restore(tmp_path)
    assert restored == backup
    con = sqlite3.connect(db)
    assert con.execute("SELECT v FROM t").fetchone()[0] == "v1 data"
    con.close()
    assert not (tmp_path / upgrade.VERSION_FILE).exists()


def test_restore_without_backup(tmp_path: Path) -> None:
    """[OPS-04] rollback with no backup says so."""
    with pytest.raises(FileNotFoundError):
        upgrade.restore(tmp_path)
