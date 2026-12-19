"""[AR-01] [FR-03] Every slice's httpScenario fixtures (docs/spec/*/fixtures/) against a
fresh service over a temporary user folder: the case's trip folders are written to disk,
then each step is sent in turn. The mock runs the same fixtures in tools/tests/spec/."""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

import pytest
from embarjo_service.app import create_app
from embarjo_service.settings import Settings
from fastapi.testclient import TestClient

from .spec_fixtures import SPEC, cases
from .test_spec_http import contains

ORIGIN = "http://127.0.0.1:8743"
#: Cases where the service and the mock disagree today, each with its open question.
DIVERGES: dict[str, str] = {}


def _all() -> list[Any]:
    out: list[Any] = []
    for folder in sorted(p.parent.parent.name for p in SPEC.glob("*/fixtures/scenarios.json")):
        out += cases(folder, "httpScenario", DIVERGES)
    return out


def substitute(value: Any, saved: dict[str, Any]) -> Any:
    """Replaces ``{name}`` in every string of ``value`` with saved values."""
    if isinstance(value, str):
        whole = re.fullmatch(r"\{(\w+)\}", value)
        if whole and whole[1] in saved:
            return saved[whole[1]]
        return re.sub(r"\{(\w+)\}", lambda m: str(saved.get(m[1], m[0])), value)
    if isinstance(value, list):
        return [substitute(v, saved) for v in value]
    if isinstance(value, dict):
        return {k: substitute(v, saved) for k, v in value.items()}
    return value


def pick(value: Any, path: str) -> Any:
    for key in path.split("."):
        if value is None:
            return None
        value = value[int(key)] if isinstance(value, list) else value.get(key)
    return value


def compare(res: Any, want: dict[str, Any]) -> tuple[dict[str, Any], Any]:
    try:
        data = res.json()
    except ValueError:
        data = None
    got: dict[str, Any] = {"status": res.status_code}
    if "code" in want:
        got["code"] = (data or {}).get("code") if isinstance(data, dict) else None
    if "contains" in want:
        got["contains"] = want["contains"] if contains(data, want["contains"]) else data
    if "text" in want:
        got["text"] = want["text"] if all(t in res.text for t in want["text"]) else res.text
    return got, data


def send(c: TestClient, request: dict[str, Any]) -> Any:
    body = request.get("body")
    content = body if isinstance(body, str) else None if body is None else json.dumps(body)
    host = request["headers"].get("host", "127.0.0.1:8743")
    return c.request(
        request["method"],
        f"http://{host}{request['path']}",
        headers=request["headers"],
        content=content,
    )


def wait(c: TestClient, location: str, headers: dict[str, str]) -> Any:
    for _ in range(1200):
        res = c.get(location, headers=headers)
        if res.json().get("status") in ("successful", "failed", "dismissed"):
            return res
        time.sleep(0.05)
    raise AssertionError(f"{location} did not finish")


@pytest.mark.parametrize("case", _all())
def test_http_scenario(case: dict[str, Any], tmp_path: Path, edr_url: str) -> None:
    """[AR-01] [FR-03] catalogue, annotation and tag flows over the HTTP API."""
    g = case["given"]
    trips = tmp_path / "trips"
    for folder, files in g.get("trips", {}).items():
        (trips / folder).mkdir(parents=True)
        for f in files:
            (trips / folder / f["name"]).write_text(f["text"], encoding="utf-8")
    trips.mkdir(exist_ok=True)
    settings = Settings(
        user_data=tmp_path / "user",
        data_roots=[trips],
        hang_seconds=3,
        seed_models=False,
        edr_url=edr_url,
    )
    saved: dict[str, Any] = {"trips": str(trips)}
    headers = g.get("headers", {})
    got_all: list[dict[str, Any]] = []
    with TestClient(create_app(settings), base_url=ORIGIN) as c:
        for i, step in enumerate(g["steps"]):
            raw = case["expect"]["responses"][i]
            if "removeFile" in step:
                r = substitute(step["removeFile"], saved)
                (trips / r["folder"] / r["name"]).unlink()
                got_all.append(raw)
                continue
            request = substitute(step["request"], saved)
            request["headers"] = {**headers, **request.get("headers", {})}
            res = send(c, request)
            if step.get("wait"):
                res = wait(c, res.headers["location"], headers)
            want = substitute(raw, saved)
            got, data = compare(res, want)
            for name, path in step.get("save", {}).items():
                saved[name] = pick(data, path)
            # The fixture's own (unsubstituted) expectation when the response matches it.
            got_all.append(raw if got == want else got)
    assert got_all == case["expect"]["responses"]
