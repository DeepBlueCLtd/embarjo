"""[FR-31] Observation query parsing against the system specification's fixtures
(docs/spec/observations/fixtures/). The mock runs them in
tools/tests/spec/observations.test.mjs."""

from __future__ import annotations

import math
from typing import Any

import pytest
from embarjo_service.errors import ApiError
from embarjo_service.routes.observations import parse_datetime

from .spec_fixtures import cases


@pytest.mark.parametrize("case", cases("observations", "parseDatetime"))
def test_parse_datetime(case: dict[str, Any]) -> None:
    """[FR-31] datetime instants and intervals (OBS-03)."""
    try:
        lo, hi = parse_datetime(case["given"]["value"])
        got: dict[str, Any] = {"result": [x if math.isfinite(x) else None for x in (lo, hi)]}
    except ApiError as e:
        got = {"error": e.code}
    assert got == case["expect"]
