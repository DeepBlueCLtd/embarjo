"""Matching sensor packs in time: the one alignment function (FR-23, decision record 0007).

Multi-pack models call ``align(chunk, tolerance)``; they never write their own matching.
Packs share a vehicle, so matching is on time only: for each reading of the timeline pack
inside the chunk's span, each pack contributes its nearest reading within the tolerance.
When two readings are equally near, the earlier one is used. Where a pack has no reading
within the tolerance its values are missing (NaN, or None for categorical columns).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from .chunk import Chunk, Column, FloatArray

#: Default tolerance, seconds [proposed] (FR-23).
TOLERANCE = 0.5


@dataclass
class Aligned:
    """The timeline pack's readings with every pack's matched values beside them.

    ``time``, ``lat`` and ``lon`` are the timeline pack's rows inside the span; a
    multi-pack model returns one output value per row here. ``values[pack][name]`` holds
    pack ``pack``'s matched values of ``name``; ``lat`` and ``lon`` are included per pack.
    """

    time: FloatArray
    lat: FloatArray
    lon: FloatArray
    timeline: str
    values: Mapping[str, Mapping[str, Column]]

    def __len__(self) -> int:
        return int(self.time.shape[0])

    def __getitem__(self, key: tuple[str, str]) -> Column:
        pack, name = key
        return self.values[pack][name]

    @property
    def packs(self) -> list[str]:
        return sorted(self.values)


def nearest(target: FloatArray, source: FloatArray, tolerance: float) -> npt.NDArray[np.int64]:
    """For each target time, the index in ``source`` (ascending) of the nearest time within
    ``tolerance``, the earlier on a tie; -1 where there is none."""
    n = len(source)
    out = np.full(len(target), -1, dtype=np.int64)
    if n == 0 or len(target) == 0:
        return out
    right = np.searchsorted(source, target, side="left")
    left = right - 1
    r_ok = right < n
    l_ok = left >= 0
    d_right = np.where(r_ok, source[np.minimum(right, n - 1)] - target, np.inf)
    d_left = np.where(l_ok, target - source[np.maximum(left, 0)], np.inf)
    # The earlier reading wins a tie (owner's choice, 19 December 2026).
    pick = np.where(d_left <= d_right, left, right)
    best = np.minimum(d_left, d_right)
    return np.where(best <= tolerance, pick, -1).astype(np.int64)


def _take(col: Column, idx: npt.NDArray[np.int64]) -> Column:
    if col.dtype == object:
        src = np.concatenate([col, np.array([None], dtype=object)])
        out: Column = src[np.where(idx >= 0, idx, len(col))]
        return out
    vals = col.astype(np.float64)
    return np.where(idx >= 0, vals[np.maximum(idx, 0)] if len(vals) else np.nan, np.nan)


def align(chunk: Chunk, tolerance: float = TOLERANCE) -> Aligned:
    """Match every pack in ``chunk`` to the timeline pack's readings (see module doc)."""
    assert chunk.pack is not None and chunk.core is not None and chunk.timeline is not None
    packs = chunk.pack.astype(str)
    on_line = (packs == chunk.timeline) & chunk.core
    target = chunk.time[on_line]
    values: dict[str, dict[str, Column]] = {}
    for p in chunk.packs:
        rows = np.flatnonzero(packs == p)
        idx = nearest(target, chunk.time[rows], tolerance)
        cols: dict[str, Column] = {
            "lat": _take(chunk.lat[rows], idx),
            "lon": _take(chunk.lon[rows], idx),
        }
        for name, col in chunk.columns.items():
            cols[name] = _take(np.asarray(col)[rows], idx)
        values[p] = cols
    return Aligned(
        time=target,
        lat=chunk.lat[on_line],
        lon=chunk.lon[on_line],
        timeline=chunk.timeline,
        values=values,
    )
