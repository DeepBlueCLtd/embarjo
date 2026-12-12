import json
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
