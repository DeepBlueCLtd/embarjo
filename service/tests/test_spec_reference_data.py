"""[FR-12] [FR-17] Reference data against the system specification's fixtures
(docs/spec/reference-data/fixtures/). The mock runs them in
tools/tests/spec/reference-data.test.mjs."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest
from embarjo_service import climatology
from embarjo_service.mapping import mapping_version, parse_mapping

from .spec_fixtures import cases, rounded

DIVERGES = {
    "PM-08": "OQ-21: the service requires a unit for circular parameters",
    "PM-11": "OQ-22: the service refuses exponents and leading points in conversions",
}


@pytest.mark.parametrize("case", cases("reference-data", "parseMapping", DIVERGES))
def test_parse_mapping(case: dict[str, Any]) -> None:
    """[FR-17] mapping validation (REF-02, REF-03)."""
    entries, errors = parse_mapping(case["given"]["text"])
    got = {"parameters": list(entries), "errorLines": [e["line"] for e in errors]}
    assert {"result": got} == case["expect"]


@pytest.mark.parametrize("case", cases("reference-data", "mappingVersion"))
def test_mapping_version(case: dict[str, Any]) -> None:
    """[FR-17] mapping version (REF-04)."""
    assert {"result": mapping_version(case["given"]["text"])} == case["expect"]


@pytest.mark.parametrize("case", cases("reference-data", "climatologyValue"))
def test_climatology_value(case: dict[str, Any]) -> None:
    """[FR-12] the synthetic climatology (REF-06)."""
    g = case["given"]
    v = float(
        climatology.value(
            g["variable"], np.array([g["lat"]]), np.array([g["lon"]]), np.array([g["month"]])
        )[0]
    )
    assert rounded({"result": None if math.isnan(v) else v}) == rounded(case["expect"])
