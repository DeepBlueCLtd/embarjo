import json
import socket
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

import pytest
from embarjo_helper.cli import main

received: list[dict[str, Any]] = []


class FakeService(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        received.append({"path": self.path, "body": body, "origin": self.headers.get("origin")})
        data = json.dumps({"ok": True, "checks": []}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args: Any) -> None:
        pass


@pytest.fixture
def service() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), FakeService)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


def test_test_command_runs_models_through_the_chunked_runner(
    examples: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """[FR-26] scientists test models from the command line through the same runner."""
    code = main(
        [
            "test",
            str(examples / "turn_rate.py"),
            "--kind",
            "nav_heading=circular",
            "--rows",
            "12000",
        ]
    )
    out = capsys.readouterr().out
    assert code == 0, out
    assert "turn_rate 1.0.0: ok" in out
    assert "same results" in out
    assert main(["test", str(examples / "bad_crash.py"), "--rows", "30000"]) == 1


def test_register_sends_path_and_descriptor_without_origin(examples: Path, service: str) -> None:
    """[FR-20] [NFR-11] registration goes to the local service with no Origin header."""
    received.clear()
    assert main(["--service", service, "register", str(examples / "turn_rate.py")]) == 0
    req = received[0]
    assert req["path"] == "/processes/model-register/execution"
    assert req["origin"] is None
    assert req["body"]["inputs"]["path"] == "models/turn_rate.py"
    assert req["body"]["inputs"]["descriptor"]["name"] == "turn_rate"
    assert main(["--service", service, "revert", "turn_rate", "0.9.0"]) == 0
    assert received[-1]["body"] == {"inputs": {"name": "turn_rate", "version": "0.9.0"}}


def test_bad_descriptor_is_an_error_not_a_crash(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """[FR-20] a script without a valid descriptor is reported with its reason."""
    s = tmp_path / "m.py"
    s.write_text("DESCRIPTOR = {'name': 'm'}\ndef process(c, s, x):\n    pass\n")
    assert main(["test", str(s)]) == 2
    assert "required fields" in capsys.readouterr().err


CLIM_MODEL = '''"""SYNTHETIC test model: the climatology temperature along the track."""

from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "clim_echo",
    "version": "1.0.0",
    "inputs": [],
    "outputs": [{"name": "clim", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    return Result({"clim": ctx.climatology("temperature", chunk.lat, chunk.lon, chunk.time)})
'''

edr_requests: list[str] = []


class FakeEdr(BaseHTTPRequestHandler):
    """SYNTHETIC EDR answers: 7.5 everywhere, in every month asked for."""

    def do_GET(self) -> None:
        edr_requests.append(self.path)
        if self.path == "/collections/climatology":
            body: dict[str, Any] = {
                "x-uuv-climatology-version": "fake-1",
                "extent": {"temporal": {"values": ["2000-01-15T00:00:00Z"]}},
                "parameter_names": {"temperature": {}},
            }
        else:
            body = {
                "domain": {
                    "axes": {
                        "x": {"values": [-10.5, -9.5]},
                        "y": {"values": [49.5, 50.5]},
                        "t": {"values": ["2000-01-15T00:00:00Z"]},
                    }
                },
                "ranges": {"temperature": {"axisNames": ["t", "y", "x"], "values": [7.5] * 4}},
            }
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args: Any) -> None:
        pass


def test_test_command_reads_climatology_from_the_service(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """[FR-26] [FR-27] a model's ctx.climatology reads the service's EDR collection once."""
    script = tmp_path / "clim_echo.py"
    script.write_text(CLIM_MODEL, encoding="utf-8")
    server = HTTPServer(("127.0.0.1", 0), FakeEdr)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    edr_requests.clear()
    try:
        url = f"http://127.0.0.1:{server.server_port}"
        code = main(["--service", url, "test", str(script), "--rows", "5000"])
    finally:
        server.shutdown()
    out = capsys.readouterr().out
    assert code == 0, out
    assert "clim_echo__clim: min 7.5 max 7.5" in out
    assert f"climatology: version fake-1 from {url}" in out
    assert len(edr_requests) == 2  # description and one month's cube, for every run


def test_test_command_without_the_service_fails_only_climatology_models(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """[FR-27] no running app: a model that asks for climatology fails and says why."""
    script = tmp_path / "clim_echo.py"
    script.write_text(CLIM_MODEL, encoding="utf-8")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    assert main(["--service", f"http://127.0.0.1:{port}", "test", str(script)]) == 1
    assert "cannot reach" in capsys.readouterr().out
