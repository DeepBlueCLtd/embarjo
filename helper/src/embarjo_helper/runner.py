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


@dataclass
class Piece:
    """One finished chunk: its rows and every model output for those rows."""

    table: Table
    outputs: dict[str, Column]


def _join(parts: Sequence[Column]) -> Column:
    out: Column = np.concatenate(parts)
    return out


class ModelRun:
    """The chunked run, fed a slice of the trip at a time so memory does not grow with
    the trip. ``feed`` takes the next rows in time order and returns the chunks they
    complete; ``close`` returns the last chunks; ``result`` runs the ``finish`` hooks and
    gives outcomes and annotations. Chunks are the ones ``chunk_spans`` cuts from the
    whole table, whatever the slices: a chunk is cut once a pack holds more than
    ``chunk_rows`` rows, and run once the rows within the tolerance after it have arrived.
    A failed or skipped model's outputs stay in the pieces as missing values; the caller
    drops them using the outcomes.
    """

    def __init__(
        self,
        models: Sequence[Model],
        pack_ids: Sequence[str],
        *,
        units: Mapping[str, str] | None = None,
        chunk_rows: int = CHUNK_ROWS,
        climatology: ClimatologyFn | None = None,
        on_progress: Callable[[str, int, int], None] | None = None,
        tolerance: float = TOLERANCE,
        total_chunks: int = 0,
        hidden: Sequence[str] = (),
    ) -> None:
        #: Columns carried through to the pieces but never offered to a model as an input.
        self.hidden = set(hidden)
        by_name = {m.descriptor.name: m for m in models}
        self.order = [by_name[d.name] for d in order_models([m.descriptor for m in models])]
        self.pack_ids = sorted(pack_ids)
        self.timeline = self.pack_ids[0] if self.pack_ids else DEFAULT_PACK
        self.chunk_rows = chunk_rows
        self.tolerance = tolerance
        self.on_progress = on_progress
        self.total = total_chunks
        self.done = 0
        self.states: dict[tuple[str, str | None], dict[str, Any]] = {}
        self.failed: dict[str, str] = {}
        self.pending: dict[str, list[tuple[Annotation, str | None]]] = {
            m.descriptor.name: [] for m in self.order
        }
        unit_map = dict(units or {})
        self.kinds: dict[str, str] = {}
        for m in self.order:
            for o in m.descriptor.outputs:
                name = derived_name(m.descriptor.name, o.name)
                unit_map[name] = o.unit
                self.kinds[name] = o.kind
        self.contexts = {
            m.descriptor.name: Context(
                seed=m.descriptor.seed, units=unit_map, climatology=climatology
            )
            for m in self.order
        }
        self.producer = {out: m.descriptor.name for m in self.order for out in m.descriptor.derived}
        #: Rows not yet run, after the ``start`` rows kept for the next chunk's overlap.
        self.win: Table | None = None
        self.outputs: dict[str, Column] = {}
        self.start = 0

    def feed(self, table: Table) -> list[Piece]:
        """Add the next rows (time order) and run every chunk they complete."""
        if len(table):
            self._append(table)
        return self._run(final=False)

    def close(self) -> list[Piece]:
        """Run what is left once the last rows have been fed."""
        return self._run(final=True)

    def result(self) -> RunResult:
        """Run the ``finish`` hooks, then give outcomes and annotations (no outputs)."""
        for m in self.order:
            d = m.descriptor
            if d.name in self.failed or m.finish is None:
                continue
            keys: list[str | None] = [None] if d.scope == "multi" else list(self.pack_ids)
            for key in keys:
                if (d.name, key) not in self.states and keys != [None]:
                    continue
                try:
                    state = self.states.setdefault((d.name, key), {})
                    emitted = m.finish(state, self.contexts[d.name])
                    self.pending[d.name].extend((x, key) for x in _declared(d, emitted))
                except Exception as e:
                    self.failed[d.name] = f"{type(e).__name__}: {e}"
                    break
        result = RunResult()
        for m in self.order:
            d = m.descriptor
            message = self.failed.get(d.name)
            if message is None:
                result.outcomes.append(ModelOutcome(d.name, d.version, "ok"))
                result.annotations += [
                    ModelAnnotation(d.name, d.version, x, key) for x, key in self.pending[d.name]
                ]
            else:
                outcome = "skipped" if message.startswith("skipped") else "failed"
                result.outcomes.append(ModelOutcome(d.name, d.version, outcome, message))
        return result

    def dropped(self) -> list[str]:
        """Output columns of models that failed or were skipped (so far)."""
        return [out for m in self.order if m.descriptor.name in self.failed
                for out in m.descriptor.derived]  # fmt: skip

    def _append(self, table: Table) -> None:
        assert table.pack is not None
        n = len(table)
        if self.win is None:
            self.win = Table(table.time, table.lat, table.lon, dict(table.columns), table.pack)
            self.outputs = {k: _empty(kind, n) for k, kind in self.kinds.items()}
            return
        w = self.win
        assert w.pack is not None
        self.win = Table(
            _join([w.time, table.time]),
            _join([w.lat, table.lat]),
            _join([w.lon, table.lon]),
            {k: _join([v, table.columns[k]]) for k, v in w.columns.items()},
            _join([w.pack, table.pack]),
        )
        self.outputs = {k: _join([v, _empty(self.kinds[k], n)]) for k, v in self.outputs.items()}

    def _cut(self, final: bool) -> int | None:
        """The end of the next chunk in the window, or None while it cannot be known."""
        w = self.win
        assert w is not None and w.pack is not None
        a, n = self.start, len(w)
        packs = w.pack[a:].astype(str)
        cut = np.inf
        for p in self.pack_ids:
            rows = np.flatnonzero(packs == p)
            if len(rows) > self.chunk_rows:
                cut = min(cut, float(w.time[a + rows[self.chunk_rows]]))
        if cut == np.inf:
            return n if final else None
        b = int(np.searchsorted(w.time, cut, side="left"))
        if not final and not w.time[-1] > w.time[b - 1] + self.tolerance:
            return None  # the rows a multi-pack model sees after the chunk are still to come
        return b

    def _run(self, final: bool) -> list[Piece]:
        pieces: list[Piece] = []
        while self.win is not None and self.start < len(self.win):
            b = self._cut(final)
            if b is None:
                break
            a = self.start
            self._chunk(a, b)
            w = self.win
            pieces.append(
                Piece(
                    Table(
                        w.time[a:b], w.lat[a:b], w.lon[a:b],
                        {k: v[a:b] for k, v in w.columns.items()},
                        w.pack[a:b] if w.pack is not None else None,
                    ),
                    {k: v[a:b] for k, v in self.outputs.items()},
                )
            )  # fmt: skip
            # Keep only the rows the next chunk's overlap can reach.
            lo = int(np.searchsorted(w.time, w.time[b - 1] - self.tolerance, side="left"))
            self.win = Table(
                w.time[lo:], w.lat[lo:], w.lon[lo:],
                {k: v[lo:] for k, v in w.columns.items()},
                w.pack[lo:] if w.pack is not None else None,
            )  # fmt: skip
            self.outputs = {k: v[lo:] for k, v in self.outputs.items()}
            self.start = b - lo
        return pieces

    def _source(self, name: str) -> Column | None:
        assert self.win is not None
        if name in self.producer:
            return self.outputs.get(name)
        return None if name in self.hidden else self.win.columns.get(name)

    def _call(
        self, d: Descriptor, m: Model, rows: IntArray, core: npt.NDArray[np.bool_], key: str | None
    ) -> None:
        table = self.win
        assert table is not None and table.pack is not None
        cols: dict[str, Column] = {}
        for i in d.inputs:
            src = self._source(i)
            if src is None:
                raise _Missing(f"input {i} is not in this dataset")
            cols[i] = src[rows]
        chunk = Chunk(
            time=table.time[rows],
            lat=table.lat[rows],
            lon=table.lon[rows],
            columns=cols,
            pack=table.pack[rows],
            core=core,
            timeline=self.timeline if d.scope == "multi" else key,
        )
        state = self.states.setdefault((d.name, key), {})
        res = m.process(chunk, state, self.contexts[d.name])
        if d.scope == "multi":
            targets = rows[core & (table.pack[rows].astype(str) == self.timeline)]
        else:
            targets = rows
        for o in d.outputs:
            if o.name not in res.outputs:
                raise ValueError(f"output {o.name} missing from the result")
            self.outputs[derived_name(d.name, o.name)][targets] = _check_output(
                o.name, o.kind, res.outputs[o.name], len(targets)
            )
        self.pending[d.name].extend((x, key) for x in _declared(d, res.annotations))

    def _chunk(self, a: int, b: int) -> None:
        table = self.win
        assert table is not None and table.pack is not None
        packs = table.pack[a:b].astype(str)
        self.done += 1
        for m in self.order:
            d = m.descriptor
            if d.name in self.failed:
                continue
            blocked = [
                self.producer[i]
                for i in d.inputs
                if i in self.producer and self.producer[i] in self.failed
            ]
            if blocked:
                self.failed[d.name] = f"skipped: needs {blocked[0]}, which failed"
                continue
            try:
                if d.scope == "multi":
                    lo, hi = _overlap(table, a, b, self.tolerance)
                    rows = np.arange(lo, hi, dtype=np.int64)
                    self._call(d, m, rows, (rows >= a) & (rows < b), None)
                else:
                    span = np.arange(a, b, dtype=np.int64)
                    for p in self.pack_ids:
                        rows = span[packs == p]
                        if len(rows):
                            self._call(d, m, rows, np.ones(len(rows), dtype=bool), p)
            except _Missing as e:
                self.failed[d.name] = str(e)
            except Exception as e:  # a model may raise anything; it fails alone (FR-25)
                self.failed[d.name] = f"{type(e).__name__}: {e}"
            if self.on_progress:
                self.on_progress(d.name, self.done, max(self.total, self.done))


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
    run = ModelRun(
        models,
        table.packs,
        units=units,
        chunk_rows=chunk_rows,
        climatology=climatology,
        on_progress=on_progress,
        tolerance=tolerance,
        total_chunks=max(1, sum(1 for _ in chunk_spans(table, chunk_rows))),
    )
    pieces = [*run.feed(table), *run.close()]
    result = run.result()
    gone = set(run.dropped())
    for name, kind in run.kinds.items():
        if name not in gone:
            parts = [p.outputs[name] for p in pieces]
            result.outputs[name] = _join(parts) if parts else _empty(kind, 0)
    return result


class _Missing(Exception):
    """A model's input is not in the dataset."""
