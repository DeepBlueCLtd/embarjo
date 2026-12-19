"""The chunked runner (FR-22 to FR-25), shared by the command line and the build worker.

Models run in dependency order over time-ordered chunks of about 10 000 rows per sensor
pack. Chunks are cut by time, so every pack's rows for a span arrive together (decision
record 0007). A model's scope decides what it sees: a per-pack model (``pack``, the
default) is called once per pack with separate state and writes that pack's rows; a
multi-pack model (``multi``) sees every pack's rows for the span, plus rows within the
alignment tolerance either side, and writes the rows of the timeline pack (the first pack
in id order). Each model keeps its own state, never sees the future, and may consume
earlier models' outputs. A model that raises fails alone: its outputs and annotations are
dropped and models that need it are skipped. Hang detection belongs to the process that
hosts the runner (FR-25): it watches the ``on_progress`` heartbeat.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import numpy.typing as npt

from .align import TOLERANCE
from .chunk import DEFAULT_PACK, Annotation, Chunk, ClimatologyFn, Column, Context, FloatArray
from .descriptor import Descriptor, order_models
from .loader import Model
from .naming import derived_name

CHUNK_ROWS = 10_000

IntArray = npt.NDArray[np.int64]


@dataclass
class Table:
    """Trip data, one row per pack reading, ordered by time then pack: time (epoch
    seconds, UTC), position, columns by name, and each row's pack id."""

    time: FloatArray
    lat: FloatArray
    lon: FloatArray
    columns: dict[str, Column]
    pack: Column | None = None

    def __post_init__(self) -> None:
        if self.pack is None:
            self.pack = np.full(len(self), DEFAULT_PACK, dtype=object)

    def __len__(self) -> int:
        return int(self.time.shape[0])

    @property
    def packs(self) -> list[str]:
        assert self.pack is not None
        return sorted({str(p) for p in self.pack})


def chunk_spans(table: Table, chunk_rows: int) -> Iterator[tuple[int, int]]:
    """Row ranges ``[a, b)`` cut at time boundaries, each holding at most ``chunk_rows``
    rows of any one pack. With one pack this is plain row-count chunking."""
    n = len(table)
    if n == 0:
        return
    assert table.pack is not None
    packs = table.pack.astype(str)
    rows_of = [np.flatnonzero(packs == p) for p in table.packs]
    a = 0
    while a < n:
        cut = np.inf
        for rows in rows_of:
            k = int(np.searchsorted(rows, a, side="left")) + chunk_rows
            if k < len(rows):
                cut = min(cut, float(table.time[rows[k]]))
        b = n if cut == np.inf else int(np.searchsorted(table.time, cut, side="left"))
        yield a, b
        a = b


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
    #: The pack a per-pack model saw; None for a multi-pack model.
    pack: str | None = None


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


def _overlap(table: Table, a: int, b: int, tolerance: float) -> tuple[int, int]:
    """Rows within ``tolerance`` seconds either side of rows ``[a, b)``."""
    lo = int(np.searchsorted(table.time, table.time[a] - tolerance, side="left"))
    hi = int(np.searchsorted(table.time, table.time[b - 1] + tolerance, side="right"))
    return lo, hi


def run_models(
    table: Table,
    models: Sequence[Model],
    *,
    units: Mapping[str, str] | None = None,
    chunk_rows: int = CHUNK_ROWS,
    climatology: ClimatologyFn | None = None,
    on_progress: Callable[[str, int, int], None] | None = None,
    tolerance: float = TOLERANCE,
) -> RunResult:
    """Run ``models`` over ``table`` and return derived columns, annotations and outcomes."""
    by_name = {m.descriptor.name: m for m in models}
    order = [by_name[d.name] for d in order_models([m.descriptor for m in models])]
    n = len(table)
    assert table.pack is not None
    packs = table.pack.astype(str)
    pack_ids = table.packs
    timeline = pack_ids[0] if pack_ids else DEFAULT_PACK
    result = RunResult()
    states: dict[tuple[str, str | None], dict[str, Any]] = {}
    failed: dict[str, str] = {}
    pending: dict[str, list[tuple[Annotation, str | None]]] = {m.descriptor.name: [] for m in order}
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
    spans = list(chunk_spans(table, chunk_rows))
    total = max(1, len(spans))

    def source(name: str) -> Column | None:
        return result.outputs.get(name) if name in producer else table.columns.get(name)

    def call(
        d: Descriptor, m: Model, rows: IntArray, core: npt.NDArray[np.bool_], key: str | None
    ) -> None:
        cols: dict[str, Column] = {}
        for i in d.inputs:
            src = source(i)
            if src is None:
                raise _Missing(f"input {i} is not in this dataset")
            cols[i] = src[rows]
        chunk = Chunk(
            time=table.time[rows],
            lat=table.lat[rows],
            lon=table.lon[rows],
            columns=cols,
            pack=table.pack[rows] if table.pack is not None else None,
            core=core,
            timeline=timeline if d.scope == "multi" else key,
        )
        state = states.setdefault((d.name, key), {})
        res = m.process(chunk, state, contexts[d.name])
        targets = rows[core & (packs[rows] == timeline)] if d.scope == "multi" else rows
        for o in d.outputs:
            if o.name not in res.outputs:
                raise ValueError(f"output {o.name} missing from the result")
            result.outputs[derived_name(d.name, o.name)][targets] = _check_output(
                o.name, o.kind, res.outputs[o.name], len(targets)
            )
        pending[d.name].extend((x, key) for x in _declared(d, res.annotations))

    for ci, (a, b) in enumerate(spans):
        for m in order:
            d = m.descriptor
            if d.name in failed:
                continue
            blocked = [producer[i] for i in d.inputs if i in producer and producer[i] in failed]
            if blocked:
                failed[d.name] = f"skipped: needs {blocked[0]}, which failed"
                continue
            try:
                if d.scope == "multi":
                    lo, hi = _overlap(table, a, b, tolerance)
                    rows = np.arange(lo, hi, dtype=np.int64)
                    call(d, m, rows, (rows >= a) & (rows < b), None)
                else:
                    span = np.arange(a, b, dtype=np.int64)
                    for p in pack_ids:
                        rows = span[packs[a:b] == p]
                        if len(rows):
                            call(d, m, rows, np.ones(len(rows), dtype=bool), p)
            except _Missing as e:
                failed[d.name] = str(e)
            except Exception as e:  # a model may raise anything; it fails alone (FR-25)
                failed[d.name] = f"{type(e).__name__}: {e}"
            if on_progress:
                on_progress(d.name, ci + 1, total)
    for m in order:
        d = m.descriptor
        if d.name in failed or m.finish is None:
            continue
        keys = [None] if d.scope == "multi" else pack_ids
        for key in keys:
            if (d.name, key) not in states and keys != [None]:
                continue
            try:
                state = states.setdefault((d.name, key), {})
                emitted = m.finish(state, contexts[d.name])
                pending[d.name].extend((x, key) for x in _declared(d, emitted))
            except Exception as e:
                failed[d.name] = f"{type(e).__name__}: {e}"
                break
    for m in order:
        d = m.descriptor
        message = failed.get(d.name)
        if message is None:
            result.outcomes.append(ModelOutcome(d.name, d.version, "ok"))
            result.annotations += [
                ModelAnnotation(d.name, d.version, x, key) for x, key in pending[d.name]
            ]
        else:
            outcome = "skipped" if message.startswith("skipped") else "failed"
            result.outcomes.append(ModelOutcome(d.name, d.version, outcome, message))
            for out in d.derived:
                del result.outputs[out]
    return result


class _Missing(Exception):
    """A model's input is not in the dataset."""
