"""[NFR-11] [AR-01] Every slice's httpExchange fixtures (docs/spec/*/fixtures/) against the
service with no datasets. The mock runs the same fixtures in tools/tests/spec/."""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from .spec_fixtures import SPEC, cases


def contains(actual: Any, expected: Any) -> bool:
    """Every key of an expected object, every item of an expected list, recursively."""
    if isinstance(expected, list):
        return isinstance(actual, list) and all(
            any(contains(a, e) for a in actual) for e in expected
        )
    if isinstance(expected, dict):
        return isinstance(actual, dict) and all(
            contains(actual.get(k), v) for k, v in expected.items()
        )
    return bool(actual == expected)


def _all() -> list[Any]:
    out: list[Any] = []
    for folder in sorted(p.parent.parent.name for p in SPEC.glob("*/fixtures/http.json")):
        out += cases(folder, "httpExchange")
    return out


def run_exchange(case: dict[str, Any], client: TestClient) -> None:
    """Send one httpExchange-shaped case and compare the response with its expectation."""
    g, want = case["given"], case["expect"]["response"]
    body = g.get("body")
    content = body if isinstance(body, str) else None if body is None else json.dumps(body)
    host = g["headers"].get("host", "127.0.0.1:8743")
    res = client.request(
        g["method"], f"http://{host}{g['path']}", headers=g["headers"], content=content
    )
    is_json = res.headers.get("content-type", "").startswith("application/json")
    data = res.json() if is_json else None
    got: dict[str, Any] = {"status": res.status_code}
    if "code" in want:
        got["code"] = (data or {}).get("code")
    if "contains" in want:
        got["contains"] = want["contains"] if contains(data, want["contains"]) else data
    assert got == want


@pytest.mark.parametrize("case", _all())
def test_http_exchange(case: dict[str, Any], client: TestClient) -> None:
    """[NFR-11] guard, errors, API description and parameter checks (API, OBS slices)."""
    run_exchange(case, client)
