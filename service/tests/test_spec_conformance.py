"""[FR-32] [FR-34] The service's filter evaluation against the system specification's
language-neutral fixtures (docs/spec/filter-builder/fixtures/). Every case must match
today's behaviour, including those marked incidental or open, so the specification cannot
drift from the service. The client and mock run the same fixtures in
tools/tests/spec-conformance.test.mjs."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from embarjo_service.cql2 import Env, Evaluator, NullEnv, NumEnv, SetEnv, validate
from embarjo_service.errors import ApiError

FIXTURES = Path(__file__).resolve().parents[2] / "docs/spec/filter-builder/fixtures"


def cases(operation: str) -> list[Any]:
    for path in sorted(FIXTURES.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["operation"] == operation:
            return [pytest.param(c, id=c["id"]) for c in data["cases"]]
    raise AssertionError(f"no fixtures for {operation}")


def _column(kind: str, values: list[Any]) -> Env:
    if kind == "number":
        a = np.array([np.nan if v is None else float(v) for v in values])
        return NumEnv(a, a)
    return SetEnv([frozenset() if v is None else frozenset([str(v)]) for v in values])


def _bucket_column(kind: str, values: list[Any]) -> Env:
    if kind == "text":
        return SetEnv([frozenset(v["values"]) if v else frozenset() for v in values])
    lo = np.array([np.nan if v is None else float(v["min"]) for v in values])
    hi = np.array([np.nan if v is None else float(v["max"]) for v in values])
    return NumEnv(lo, hi)


def _kept(n: int, envs: dict[str, Env], filter_: dict[str, Any]) -> list[int]:
    def lookup(name: str) -> Env | None:
        return envs.get(name, NullEnv() if name == "geometry" else None)

    could = Evaluator(n, lookup).evaluate(filter_).could
    return [int(i) for i in np.flatnonzero(could)]


@pytest.mark.parametrize("case", cases("validateFilter"))
def test_validate_filter(case: dict[str, Any]) -> None:
    """[FR-32] validation order and error codes (FB-30)."""
    g = case["given"]
    try:
        validate(g["filter"], temporal=g.get("allowTemporal", False), known=set(g["queryables"]))
        got: dict[str, str] = {"result": "ok"}
    except ApiError as e:
        got = {"error": e.code}
    assert got == case["expect"]


@pytest.mark.parametrize("case", cases("evaluateRows"))
def test_evaluate_rows(case: dict[str, Any]) -> None:
    """[FR-32] exact evaluation on raw rows (FB-31 to FB-37)."""
    g = case["given"]
    rows = g["rows"]
    envs = {k: _column(kind, [r.get(k) for r in rows]) for k, kind in g["columns"].items()}
    assert {"matches": _kept(len(rows), envs, g["filter"])} == case["expect"]


@pytest.mark.parametrize("case", cases("evaluateBuckets"))
def test_evaluate_buckets(case: dict[str, Any]) -> None:
    """[FR-32] [FR-34] over-inclusive evaluation on overview buckets (FB-38)."""
    g = case["given"]
    buckets = g["buckets"]
    envs = {
        k: _bucket_column(kind, [b.get(k) for b in buckets]) for k, kind in g["columns"].items()
    }
    assert {"kept": _kept(len(buckets), envs, g["filter"])} == case["expect"]
