"""[FR-12] [FR-17] Reference data against the system specification's fixtures
(docs/spec/reference-data/fixtures/). The mock runs them in
tools/tests/spec/reference-data.test.mjs."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest
from embarjo_helper.climatology import nearest_level
from embarjo_service import climatology
from embarjo_service.mapping import mapping_version, parse_mapping

from .spec_fixtures import cases, rounded

DIVERGES: dict[str, str] = {}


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


@pytest.mark.parametrize("case", cases("reference-data", "nearestLevel"))
def test_nearest_level(case: dict[str, Any]) -> None:
    """[FR-67] the level that answers for a depth (REF-21)."""
    g = case["given"]
    levels = np.array(g["levels"], dtype=np.float64)
    depth = np.array([np.nan if g["depth"] is None else g["depth"]], dtype=np.float64)
    idx, ok = nearest_level(levels, depth)
    assert {"result": float(levels[idx[0]]) if ok[0] else None} == case["expect"]
