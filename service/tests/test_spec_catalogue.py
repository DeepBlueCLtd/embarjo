"""[FR-11] Staleness against the system specification's fixtures
(docs/spec/catalogue/fixtures/stale.json). The mock runs the same fixtures in
tools/tests/spec/catalogue.test.mjs."""

from __future__ import annotations

from typing import Any

import pytest
from embarjo_service.core import stale_for

from .spec_fixtures import cases


@pytest.mark.parametrize("case", cases("catalogue", "isStale"))
def test_is_stale(case: dict[str, Any]) -> None:
    """[FR-11] only affected datasets go stale (CAT-11, MOD-17)."""
    g = case["given"]
    active = [(m["key"], m["inputs"]) for m in g["active"]]
    got = stale_for(g["builtWith"], g["parameters"], active, g["current"])
    assert {"result": got} == case["expect"]
