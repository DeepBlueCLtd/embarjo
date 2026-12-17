"""[AR-05] The parameter naming rule against the system specification's fixtures
(docs/spec/api/fixtures/). HTTP fixtures run in test_spec_http.py; the mock runs both in
tools/tests/spec/api.test.mjs."""

from __future__ import annotations

from typing import Any

import pytest
from embarjo_helper.naming import derived_name, measured_name, normalise_name

from .spec_fixtures import cases


@pytest.mark.parametrize("case", cases("api", "parameterName"))
def test_parameter_name(case: dict[str, Any]) -> None:
    """[AR-05] the parameter naming rule (API-12)."""
    g = case["given"]
    fn = {"normalise": lambda: normalise_name(g["raw"])}
    fn["measured"] = lambda: measured_name(g["owner"], g["raw"])
    fn["derived"] = lambda: derived_name(g["owner"], g["raw"])
    assert {"result": fn[g["kind"]]()} == case["expect"]
