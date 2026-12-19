"""[FR-31] [FR-34] Overview levels against the system specification's fixtures
(docs/spec/levels/fixtures/). The mock runs them in tools/tests/spec/levels.test.mjs."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest
from embarjo_service.levels import (
    build_level,
    build_pack_level,
    choose_collection,
    circular_stats,
    mode_with_counts,
)

from .spec_fixtures import cases, rounded


def _num(v: float) -> float | None:
    return None if math.isnan(v) else float(v)


@pytest.mark.parametrize("case", cases("levels", "chooseResolution"))
def test_choose_resolution(case: dict[str, Any]) -> None:
    """[FR-31] raw rows or the finest level within 200 000 buckets (LVL-08)."""
    assert {
        "result": choose_collection(case["given"]["windowSeconds"], case["given"].get("packs", 1))[
            0
        ]
    } == case["expect"]


@pytest.mark.parametrize("case", cases("levels", "circularStats"))
def test_circular_stats(case: dict[str, Any]) -> None:
    """[FR-31] circular mean and spread (LVL-05)."""
    deg = np.array([np.nan if d is None else d for d in case["given"]["degrees"]], dtype=float)
    m, s = circular_stats(deg)
    assert rounded({"result": {"cmean": _num(m), "cspread": _num(s)}}) == rounded(case["expect"])


@pytest.mark.parametrize("case", cases("levels", "modeWithCounts"))
def test_mode_with_counts(case: dict[str, Any]) -> None:
    """[FR-31] most common value with counts (LVL-06)."""
    mode, counts = mode_with_counts(np.array(case["given"]["values"], dtype=object))
    assert {"result": {"mode": mode, "counts": counts}} == case["expect"]


@pytest.mark.parametrize("case", cases("levels", "buildLevel"))
def test_build_level(case: dict[str, Any]) -> None:
    """[FR-31] buckets and their statistics (LVL-02 to LVL-04)."""
    g = case["given"]
    rows, kinds = dict(g["rows"]), g["kinds"]
    time, lat, lon = (np.array(rows.pop(k), dtype=float) for k in ("time", "lat", "lon"))
    pack = rows.pop("pack", None)
    numeric = {
        k: np.array([np.nan if x is None else x for x in v], dtype=float)
        for k, v in rows.items()
        if kinds.get(k) not in ("categorical", "text")
    }
    text = {
        k: np.array(v, dtype=object)
        for k, v in rows.items()
        if kinds.get(k) in ("categorical", "text")
    }
    lv = (
        build_level(time, lat, lon, numeric, text, kinds, g["seconds"])
        if pack is None
        else build_pack_level(
            time, np.array(pack, dtype=object), lat, lon, numeric, text, kinds, g["seconds"]
        )
    )
    out = []
    for i in range(len(lv.start)):
        b: dict[str, Any] = {
            "start": float(lv.start[i]),
            "n": int(lv.n[i]),
            "lat": float(lv.lat[i]),
            "lon": float(lv.lon[i]),
        }
        if pack is not None:
            b["pack"] = str(lv.pack[i])
        for name, c in lv.columns.items():
            if c["kind"] == "continuous":
                b[name] = {k: _num(c[k][i]) for k in ("min", "max", "mean")}
            elif c["kind"] == "circular":
                b[name] = {k: _num(c[k][i]) for k in ("cmean", "cspread")}
            else:
                b[name] = {"mode": c["mode"][i], "counts": c["counts"][i]}
        out.append(b)
    assert rounded({"result": out}) == rounded(case["expect"])
