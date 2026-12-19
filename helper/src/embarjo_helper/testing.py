"""Test support for scientists and for registration's trial run (FR-20, FR-26, VV-03).

``synthetic_table`` makes clearly synthetic data for any set of inputs;
``chunk_invariance`` runs models at several chunk sizes and reports any output that
depends on where the chunks fall: a model must give the same answer whatever the size.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence

import numpy as np

from .chunk import DEFAULT_PACK, ClimatologyFn
from .loader import Model
from .runner import RunResult, Table, run_models

#: A fixed synthetic start time: 2026-01-01T00:00:00Z.
SYNTHETIC_START = 1_767_225_600.0


def synthetic_table(
    inputs: Mapping[str, str],
    rows: int = 10_000,
    seed: int = 0,
    step: float = 1.0,
    packs: Sequence[str] = (DEFAULT_PACK,),
    pack_offset: float = 0.0,
) -> Table:
    """Synthetic pack readings. ``inputs`` maps parameter name to kind.

    Numeric inputs are smooth signals with noise and a few missing values (NaN), so models
    meet the NaN contract in testing; circular ones wrap at 360; categorical ones cycle
    through three states. Each pack in ``packs`` gets ``rows`` readings, the k-th pack's
    clock starting ``k * pack_offset`` seconds after the first (CON-03: packs may start at
    different times). Rows are ordered by time, then pack.
    """
    parts: list[Table] = []
    for k, pid in enumerate(packs):
        part = _one_pack(inputs, rows, seed + k, step)
        part.time = part.time + k * pack_offset
        part.pack = np.full(rows, pid, dtype=object)
        parts.append(part)
    if len(parts) == 1:
        return parts[0]
    time = np.concatenate([p.time for p in parts])
    pack = np.concatenate([p.pack for p in parts if p.pack is not None])
    order = np.lexsort((pack.astype(str), time))
    return Table(
        time=time[order],
        lat=np.concatenate([p.lat for p in parts])[order],
        lon=np.concatenate([p.lon for p in parts])[order],
        columns={name: np.concatenate([p.columns[name] for p in parts])[order] for name in inputs},
        pack=pack[order],
    )


def _one_pack(inputs: Mapping[str, str], rows: int, seed: int, step: float) -> Table:
    rng = np.random.default_rng(seed)
    t = SYNTHETIC_START + np.arange(rows, dtype=np.float64) * step
    phase = np.arange(rows) / 600.0
    cols: dict[str, np.ndarray] = {}
    for k, (name, kind) in enumerate(sorted(inputs.items())):
        if kind == "categorical":
            states = np.array(["survey", "transit", "loiter"], dtype=object)
            cols[name] = states[(np.arange(rows) // 900 + k) % 3]
            continue
        v = 10 + 3 * np.sin(phase + k) + rng.normal(0, 0.05, rows)
        if kind == "circular":
            v = (np.cumsum(rng.normal(0, 0.5, rows)) + 45 * k) % 360
        v[rng.random(rows) < 0.001] = np.nan
        cols[name] = v.astype(np.float64)
    lat = (50 + np.arange(rows) * 1e-5).astype(np.float64)
    lon = (-10 + np.arange(rows) * 1e-5).astype(np.float64)
    return Table(time=t, lat=lat, lon=lon, columns=cols)


def chunk_invariance(
    models: Sequence[Model],
    table: Table,
    sizes: Sequence[int] = (997, 4_000, 10_000),
    climatology: ClimatologyFn | None = None,
) -> list[str]:
    """Differences between runs at different chunk sizes; empty when the models agree."""
    runs: list[tuple[int, RunResult]] = [
        (s, run_models(table, models, chunk_rows=s, climatology=climatology)) for s in sizes
    ]
    base_size, base = runs[0]
    problems: list[str] = []
    for size, other in runs[1:]:
        for o in base.outcomes:
            match = next(x for x in other.outcomes if x.name == o.name)
            if match.outcome != o.outcome:
                problems.append(
                    f"{o.name}: {o.outcome} at {base_size} rows, {match.outcome} at {size}"
                )
        for name, col in base.outputs.items():
            alt = other.outputs.get(name)
            if alt is None:
                continue
            same = (
                np.array_equal(col, alt)
                if col.dtype == object
                else np.allclose(col, alt, equal_nan=True, rtol=1e-9, atol=1e-12)
            )
            if not same:
                problems.append(f"{name}: differs between chunks of {base_size} and {size} rows")
        a = sorted(
            (x.model, x.pack or "", x.annotation.type, x.annotation.time_start)
            for x in base.annotations
        )
        b = sorted(
            (x.model, x.pack or "", x.annotation.type, x.annotation.time_start)
            for x in other.annotations
        )
        if a != b:
            problems.append(f"annotations differ between chunks of {base_size} and {size} rows")
    return problems
