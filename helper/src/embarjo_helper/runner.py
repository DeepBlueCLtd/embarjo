"""The chunked runner (FR-22 to FR-25), shared by the command line and the build worker.

Models run in dependency order over time-ordered chunks of about 10 000 rows. Each keeps
its own state, never sees the future, and may consume earlier models' outputs. A model
that raises fails alone: its outputs and annotations are dropped and models that need it
are skipped. Hang detection belongs to the process that hosts the runner (FR-25): it
watches the ``on_progress`` heartbeat.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .chunk import Annotation, Chunk, Column, Context, FloatArray
from .descriptor import Descriptor, order_models
from .loader import Model
from .naming import derived_name

CHUNK_ROWS = 10_000


@dataclass
class Table:
    """Paired trip data: time (epoch seconds, UTC, ascending), position, columns by name."""

    time: FloatArray
    lat: FloatArray
    lon: FloatArray
    columns: dict[str, Column]

    def __len__(self) -> int:
        return int(self.time.shape[0])


@dataclass
class ModelOutcome:
    name: str
    version: str
    outcome: str  # "ok" | "failed" | "skipped"
    message: str | None = None


@dataclass
class ModelAnnotation:
    model: str
    version: str
    annotation: Annotation


@dataclass
class RunResult:
    outputs: dict[str, Column] = field(default_factory=dict)
    annotations: list[ModelAnnotation] = field(default_factory=list)
    outcomes: list[ModelOutcome] = field(default_factory=list)


def _declared(d: Descriptor, emitted: Sequence[Annotation]) -> Sequence[Annotation]:
    """A model that emits an annotation of an undeclared type fails (OQ-16)."""
    for ann in emitted:
        if ann.type not in d.annotations:
            raise ValueError(f"annotation type {ann.type!r} is not in the descriptor")
    return emitted


def _empty(kind: str, n: int) -> Column:
    if kind == "categorical":
        return np.full(n, None, dtype=object)
    return np.full(n, np.nan, dtype=np.float64)


def _check_output(name: str, kind: str, value: Any, n: int) -> Column:
    arr = np.asarray(value, dtype=object if kind == "categorical" else np.float64)
    if arr.shape != (n,):
        raise ValueError(f"output {name} has shape {arr.shape}, expected ({n},)")
    return arr


def run_models(
    table: Table,
    models: Sequence[Model],
    *,
    units: Mapping[str, str] | None = None,
    chunk_rows: int = CHUNK_ROWS,
    climatology: Callable[[str, FloatArray, FloatArray, FloatArray], FloatArray] | None = None,
    on_progress: Callable[[str, int, int], None] | None = None,
) -> RunResult:
    """Run ``models`` over ``table`` and return derived columns, annotations and outcomes."""
    by_name = {m.descriptor.name: m for m in models}
    order = [by_name[d.name] for d in order_models([m.descriptor for m in models])]
    n = len(table)
    result = RunResult()
    states: dict[str, dict[str, Any]] = {m.descriptor.name: {} for m in order}
    failed: dict[str, str] = {}
    pending: dict[str, list[Annotation]] = {m.descriptor.name: [] for m in order}
    unit_map = dict(units or {})
    for m in order:
        for o in m.descriptor.outputs:
            unit_map[derived_name(m.descriptor.name, o.name)] = o.unit
    contexts = {
        m.descriptor.name: Context(seed=m.descriptor.seed, units=unit_map, climatology=climatology)
        for m in order
    }
    for m in order:
        for o in m.descriptor.outputs:
            result.outputs[derived_name(m.descriptor.name, o.name)] = _empty(o.kind, n)
    producer = {out: m.descriptor.name for m in order for out in m.descriptor.derived}
    total = max(1, -(-n // chunk_rows))
    for ci, a in enumerate(range(0, max(n, 1), chunk_rows)):
        b = min(n, a + chunk_rows)
        for m in order:
            d = m.descriptor
            if d.name in failed:
                continue
            blocked = [producer[i] for i in d.inputs if i in producer and producer[i] in failed]
            if blocked:
                failed[d.name] = f"skipped: needs {blocked[0]}, which failed"
                continue
            cols: dict[str, Column] = {}
            for i in d.inputs:
                source = result.outputs.get(i) if i in producer else table.columns.get(i)
                if source is None:
                    failed[d.name] = f"input {i} is not in this dataset"
                    break
                cols[i] = source[a:b]
            if d.name in failed:
                continue
            chunk = Chunk(
                time=table.time[a:b], lat=table.lat[a:b], lon=table.lon[a:b], columns=cols
            )
            try:
                res = m.process(chunk, states[d.name], contexts[d.name])
                for o in d.outputs:
                    if o.name not in res.outputs:
                        raise ValueError(f"output {o.name} missing from the result")
                    result.outputs[derived_name(d.name, o.name)][a:b] = _check_output(
                        o.name, o.kind, res.outputs[o.name], b - a
                    )
                pending[d.name].extend(_declared(d, res.annotations))
            except Exception as e:  # a model may raise anything; it fails alone (FR-25)
                failed[d.name] = f"{type(e).__name__}: {e}"
            if on_progress:
                on_progress(d.name, ci + 1, total)
    for m in order:
        d = m.descriptor
        if d.name not in failed and m.finish is not None:
            try:
                pending[d.name].extend(_declared(d, m.finish(states[d.name], contexts[d.name])))
            except Exception as e:
                failed[d.name] = f"{type(e).__name__}: {e}"
    for m in order:
        d = m.descriptor
        message = failed.get(d.name)
        if message is None:
            result.outcomes.append(ModelOutcome(d.name, d.version, "ok"))
            result.annotations += [ModelAnnotation(d.name, d.version, x) for x in pending[d.name]]
        else:
            outcome = "skipped" if message.startswith("skipped") else "failed"
            result.outcomes.append(ModelOutcome(d.name, d.version, outcome, message))
            for out in d.derived:
                del result.outputs[out]
    return result
