"""Python reference results for the browser enrichments (SRD V-03, FR-72).

Writes ``contracts/vectors/enrichments.json``: SYNTHETIC golden inputs and the answers
NumPy gives for them, worked out from the definitions in the SRD and the specification
and by a different method from the client's wherever there is one (NumPy's own quantile,
a least-squares solve, a search of every row for the rolling mean, whole-number
arithmetic for the sampling stride). The client's enrichments are tested against the
file; a Python test checks that the file is what this script writes.

Run from the repository root:  uv run python tools/reference/enrichments.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np

OUT = Path(__file__).resolve().parents[2] / "contracts" / "vectors" / "enrichments.json"
Array = np.ndarray[Any, np.dtype[np.float64]]


def clean(x: Any) -> Any:
    """JSON has no not-a-number: missing and non-finite values are written as null, and
    an infinite input as the text "inf" or "-inf"."""
    if isinstance(x, np.ndarray):
        return [clean(v) for v in x.tolist()]
    if isinstance(x, list | tuple):
        return [clean(v) for v in x]
    if isinstance(x, dict):
        return {k: clean(v) for k, v in x.items()}
    if isinstance(x, float | np.floating):
        v = float(x)
        if math.isnan(v):
            return None
        if math.isinf(v):
            return "inf" if v > 0 else "-inf"
        return v
    if isinstance(x, np.integer):
        return int(x)
    return x


def columns(rnd: np.random.Generator, n: int) -> dict[str, Array]:
    """A stretch of a SYNTHETIC trip with the awkward cases: missing values, a non-finite
    value, a constant column, a column far from zero, and two related columns."""
    t = np.arange(n, dtype=np.float64)
    depth = 40 + 25 * np.sin(t / 37) + rnd.normal(0, 0.8, n)
    temperature = 16 - 0.11 * depth + rnd.normal(0, 0.25, n)
    pressure = 101_325_000.0 + 3.0 * depth + rnd.normal(0, 0.05, n)  # large offset, small spread
    heading = rnd.uniform(0, 360, n)
    constant = np.full(n, 7.25)
    for col, share in ((depth, 0.04), (temperature, 0.07), (pressure, 0.02)):
        col[rnd.random(n) < share] = np.nan
    temperature[60:95] = np.nan  # a long gap
    temperature[11] = np.inf
    depth[200] = -np.inf
    glitch = 12 + rnd.normal(0, 0.3, n)
    glitch[300] = 9.96921e36  # one wild reading: the usual "no data" number of NetCDF files
    return {
        "depth": depth,
        "temperature": temperature,
        "pressure": pressure,
        "glitch": glitch,
        "heading": heading,
        "constant": constant,
    }


def descriptive(values: Array) -> dict[str, Any]:
    x = values[np.isfinite(values)]
    out: dict[str, Any] = {"n": int(x.size), "excluded": int(values.size - x.size)}
    names = ("mean", "sd", "min", "p05", "median", "p95", "max")
    if x.size == 0:
        return {**out, **dict.fromkeys(names, math.nan)}
    q05, q50, q95 = np.quantile(x, [0.05, 0.5, 0.95], method="linear")
    return {
        **out,
        "mean": float(np.mean(x)),
        "sd": float(np.std(x, ddof=1)) if x.size > 1 else math.nan,
        "min": float(np.min(x)),
        "p05": float(q05),
        "median": float(q50),
        "p95": float(q95),
        "max": float(np.max(x)),
    }


def rolling_mean(time: Array, values: Array, window: float, runs: list[list[int]]) -> Array:
    """Each row searches its whole run; nothing is carried from row to row."""
    out = np.full(values.size, np.nan)
    for a, b in runs:
        for i in range(a, b):
            mine = [
                values[j]
                for j in range(a, i + 1)
                if time[i] - window <= time[j] and np.isfinite(values[j])
            ]
            if mine:
                out[i] = math.fsum(mine) / len(mine)
    return out


def regression(x: Array, y: Array) -> dict[str, Any]:
    keep = np.isfinite(x) & np.isfinite(y)
    xs, ys = x[keep], y[keep]
    out: dict[str, Any] = {"n": int(xs.size), "excluded": int(x.size - xs.size)}
    if xs.size < 2 or np.all(xs == xs[0]):
        return {**out, "slope": math.nan, "intercept": math.nan, "r2": math.nan}
    # Centred least squares, solved rather than by the textbook sums.
    cx, cy = xs - xs.mean(), ys - ys.mean()
    slope = float(np.linalg.lstsq(cx[:, None], cy, rcond=None)[0][0])
    intercept = float(ys.mean() - slope * xs.mean())
    residual = cy - slope * cx
    total = float(cy @ cy)
    r2 = 1 - float(residual @ residual) / total if total > 0 else math.nan
    return {**out, "slope": slope, "intercept": intercept, "r2": r2}


def correlation(cols: list[Array]) -> dict[str, Any]:
    k = len(cols)
    r = [[math.nan] * k for _ in range(k)]
    n = [[0] * k for _ in range(k)]
    for a in range(k):
        for b in range(k):
            keep = np.isfinite(cols[a]) & np.isfinite(cols[b])
            xs, ys = cols[a][keep], cols[b][keep]
            n[a][b] = int(xs.size)
            if xs.size > 2 and np.ptp(xs) > 0 and np.ptp(ys) > 0:
                r[a][b] = float(np.corrcoef(xs, ys)[0, 1])
    return {"r": r, "n": n}


def stride(total: int, budget: int) -> list[int]:
    """ENR-01 in whole numbers: row floor(i * N / B)."""
    if total <= budget:
        return list(range(total))
    return [i * total // budget for i in range(budget)]


def clusters(rnd: np.random.Generator) -> dict[str, Any]:
    """Three well-separated groups in two columns of very different scale, with rows
    missing a value; the groups are planted, and each centroid is its group's mean."""
    centres = [(5.0, 1000.0), (5.5, 9000.0), (30.0, 5000.0)]
    a, b, group = [], [], []
    for g, (ca, cb) in enumerate(centres):
        size = 40 + 15 * g
        a += list(ca + rnd.normal(0, 0.05, size))
        b += list(cb + rnd.normal(0, 30, size))
        group += [g] * size
    order = rnd.permutation(len(a))
    xa, xb = np.array(a)[order], np.array(b)[order]
    planted = np.array(group)[order]
    missing = rnd.choice(len(a), 12, replace=False)
    xa[missing[:6]] = np.nan
    xb[missing[6:]] = np.nan
    usable = np.isfinite(xa) & np.isfinite(xb)
    groups = [np.flatnonzero(usable & (planted == g)).tolist() for g in range(3)]
    centroids = [[float(xa[rows].mean()), float(xb[rows].mean())] for rows in groups]
    return {
        "columns": [xa, xb],
        "k": 3,
        "groups": groups,
        "centroids": centroids,
        "n": int(usable.sum()),
        "total": len(a),
        "excluded": int((~usable).sum()),
    }


def build() -> dict[str, Any]:
    rnd = np.random.default_rng(20261226)
    n = 600
    cols = columns(rnd, n)
    time = np.cumsum(np.where(rnd.random(n) < 0.03, rnd.integers(2, 90, n), 1)).astype(np.float64)
    runs = [[0, 140], [140, 141], [150, 420], [430, n]]
    small: dict[str, list[float]] = {
        "empty": [],
        "all missing": [math.nan, math.nan],
        "one value": [3.5],
        "two values": [2.0, -1.0],
        "ties": [4.0, 4.0, 4.0, 1.0, 9.0, 4.0],
    }
    doc: dict[str, Any] = {
        "note": "SYNTHETIC golden data. Written by tools/reference/enrichments.py; do not edit.",
        "tolerance": {"relative": 1e-9, "absolute": 1e-9},
        "time": time,
        "columns": cols,
        "runs": runs,
        "descriptive": {
            **{name: descriptive(col) for name, col in cols.items()},
            **{name: descriptive(np.array(v, dtype=np.float64)) for name, v in small.items()},
        },
        "small": small,
        "rollingMean": [
            {
                "column": name,
                "window": w,
                "expect": rolling_mean(time, cols[name], w, runs),
            }
            for name, w in (
                ("temperature", 30.0),
                ("temperature", 600.0),
                ("pressure", 45.0),
                ("depth", 0.0),
                ("glitch", 20.0),
            )
        ],
        "regression": [
            {"x": x, "y": y, "expect": regression(cols[x], cols[y])}
            for x, y in (
                ("depth", "temperature"),
                ("depth", "pressure"),
                ("heading", "temperature"),
                ("constant", "depth"),
                ("pressure", "depth"),
            )
        ],
        "correlation": {
            "columns": list(cols),
            "expect": correlation(list(cols.values())),
        },
        "downsample": [
            {
                "total": total,
                "budget": budget,
                "n": min(total, budget),
                "sum": sum(stride(total, budget)),
                "first": stride(total, budget)[:5],
                "last": stride(total, budget)[-5:],
            }
            for total, budget in (
                (10, 50_000),
                (50_000, 50_000),
                (50_001, 50_000),
                (99_999, 50_000),
                (123_457, 50_000),
                (200_001, 200_000),
                (1_000_003, 200_000),
                (7, 3),
                (29, 10),
                (2_147_483, 50_000),
            )
        ],
        "kmeans": clusters(rnd),
    }
    return doc


def text() -> str:
    return json.dumps(clean(build()), ensure_ascii=False, separators=(",", ":")) + "\n"


if __name__ == "__main__":
    OUT.write_text(text(), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")
