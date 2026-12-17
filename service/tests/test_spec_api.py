"""[NFR-11] [AR-01] HTTP API basics against the system specification's fixtures
(docs/spec/api/fixtures/). The mock runs the same fixtures in tools/tests/spec/api.test.mjs."""

from __future__ import annotations

import json
from typing import Any

import pytest
from embarjo_helper.naming import derived_name, measured_name, normalise_name
from fastapi.testclient import TestClient

from .spec_fixtures import cases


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


@pytest.mark.parametrize("case", cases("api", "parameterName"))
def test_parameter_name(case: dict[str, Any]) -> None:
    """[AR-05] the parameter naming rule (API-12)."""
    g = case["given"]
    fn = {"normalise": lambda: normalise_name(g["raw"])}
    fn["measured"] = lambda: measured_name(g["owner"], g["raw"])
    fn["derived"] = lambda: derived_name(g["owner"], g["raw"])
    assert {"result": fn[g["kind"]]()} == case["expect"]


@pytest.mark.parametrize("case", cases("api", "httpExchange"))
def test_http_exchange(case: dict[str, Any], client: TestClient) -> None:
    """[NFR-11] guard, errors and API description (API-04 to API-11)."""
    g, want = case["given"], case["expect"]["response"]
    body = g.get("body")
    content = body if isinstance(body, str) else None if body is None else json.dumps(body)
    host = g["headers"].get("host", "127.0.0.1:8743")
    res = client.request(
        g["method"], f"http://{host}{g['path']}", headers=g["headers"], content=content
    )
    data = (
        res.json() if res.headers.get("content-type", "").startswith("application/json") else None
    )
    got: dict[str, Any] = {"status": res.status_code}
    if "code" in want:
        got["code"] = (data or {}).get("code")
    if "contains" in want:
        got["contains"] = want["contains"] if contains(data, want["contains"]) else data
    assert got == want
