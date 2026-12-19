"""[FR-58] The verification extension against the system specification's fixtures
(docs/spec/verification/fixtures/). The extension switched off (http.json) runs in
test_spec_http.py; the mock runs all of them in tools/tests/spec/verification.test.mjs."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from embarjo_service.errors import ApiError
from embarjo_service.routes.verification import read_text
from embarjo_service.trace import Trace
from fastapi.testclient import TestClient

from .spec_fixtures import cases
from .test_spec_http import run_exchange
from .test_verification import verifying

__all__ = ["verifying"]


@pytest.mark.parametrize("case", cases("verification", "verificationExchange"))
def test_verification_exchange(case: dict[str, Any], verifying: TestClient) -> None:
    """[FR-58] [NFR-11] the extension's routes, parameter checks and refusals (VE rules)."""
    run_exchange(case, verifying)


@pytest.mark.parametrize("case", cases("verification", "readText"))
def test_read_text(case: dict[str, Any], tmp_path: Path) -> None:
    """[FR-58] a text read returns whole characters only (VE-18)."""
    g = case["given"]
    target = tmp_path / "file.txt"
    target.write_bytes(g["text"].encode("utf-8"))
    try:
        doc = read_text(target, g["offset"], g["limit"])
        got: dict[str, Any] = {"result": {k: doc[k] for k in ("offset", "length", "text", "eof")}}
    except ApiError as e:
        got = {"error": e.code}
    assert got == case["expect"]


@pytest.mark.parametrize("case", cases("verification", "traceSince"))
def test_trace_since(case: dict[str, Any]) -> None:
    """[FR-58] trace reads: paging, the ring and a reader from an earlier run (VE-05 to 07)."""
    g = case["given"]
    trace = Trace(True)
    for _ in range(g["added"]):
        trace.add("service", "job")
    page = trace.since(g["since"], g["limit"])
    got = {
        "seqs": [e["seq"] for e in page["events"]],
        "next": page["next"],
        "dropped": page["dropped"],
    }
    assert {"result": got} == case["expect"]
