"""The build worker (architecture §3.2): one build in its own process.

``python -m embarjo_service.build_worker`` reads a JSON job from stdin and writes JSON
lines to stdout: ``progress`` lines, ``beat`` lines around every model call (the parent
watches them for hangs, FR-25), then one ``result`` or ``error`` line. The dataset file
is written beside its final name and renamed only when complete, so a cancelled, failed
or killed build leaves the previous version intact (FR-09).

A build never holds the whole trip (decision record 0011). An import first reads the trip
files a slice at a time into a scratch file beside the dataset, learning the track's
extent; then every job passes its rows, in time order, through the models, the climatology
comparison and the overview levels a slice at a time, writing each slice as it goes.

Kinds: ``build`` (import or rebuild), ``variant`` (cold start, FR-28) and ``trial``
(registration trial run, FR-20). Models run only here, never elsewhere (AGENTS.md).
"""

from __future__ import annotations

import json
import math
import os
import pickle
import shutil
import sys
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, BinaryIO

import numpy as np
from embarjo_helper.chunk import Chunk, Context, Result
from embarjo_helper.climatology import BuildClimatology, ClimatologyError, months_of
from embarjo_helper.loader import Model, load_model
from embarjo_helper.naming import derived_name
from embarjo_helper.runner import CHUNK_ROWS, ModelRun, RunResult, Table, run_models

from . import datafile
from .datafile import Rows
from .ingest import ParsedTrip, group_files, read_trip, trip_files, trip_shape_problem
from .mapping import MappingEntry, parse_mapping
from .timeutil import to_iso

Doc = dict[str, Any]


class BuildFailed(Exception):
    pass


class _Excluded(Exception):
    pass


#: The protocol stream; model prints go to stderr so they cannot corrupt it.
_OUT = sys.stdout


def emit(line: Doc) -> None:
    _OUT.write(json.dumps(line) + "\n")
    _OUT.flush()


#: FR-58: set from the job. When on, the worker adds ``trace`` lines to its protocol: what
#: it read, what each model was given and returned, and what it wrote, as summaries.
_TRACE = False


def trace(kind: str, **data: Any) -> None:
    if _TRACE:
        emit({"trace": {"kind": kind, **data}})


def _stats(values: Any) -> Doc:
    """Summary of one column for the trace: never the values themselves."""
    arr = np.asarray(values)
    if arr.dtype.kind in "fiu":
        nums = arr.astype("float64")
        nans = int(np.isnan(nums).sum())
        if nans == len(nums):
            return {"n": len(nums), "nan": nans}
        return {
            "n": len(nums),
            "nan": nans,
            "min": float(np.nanmin(nums)),
            "max": float(np.nanmax(nums)),
        }
    return {"n": len(arr), "distinct": len({str(v) for v in arr})}


def step(progress: int, message: str, stage: str) -> None:
    emit({"progress": progress, "message": message, "stage": stage})


def estimate_size(rows: int, params: int) -> int:
    return round(rows * (params + 3) * 8 * 1.4)


def check_disk(out: Path, need: int, minimum: int) -> None:
    override = os.environ.get("EMBARJO_FREE_DISK")
    free = int(override) if override else shutil.disk_usage(out.parent).free
    if free - need < minimum:
        raise BuildFailed(
            f"free disk space fell below {minimum / 1e9:g} GB; "
            "the job was stopped and its partial files removed"
        )


# Models ------------------------------------------------------------------------------


def load_models(job: Doc) -> list[Model]:
    """Load the active models, wrapped so every call is announced (hang detection)."""
    out: list[Model] = []
    exclude: dict[str, str] = job.get("exclude", {})
    for entry in job["models"]:
        m = load_model(entry["abs_path"], _descriptor(entry))
        out.append(_watched(m, exclude.get(m.descriptor.name)))
    return out


def _descriptor(entry: Doc) -> Doc:
    keys = ("name", "version", "inputs", "outputs", "annotations", "seed")
    return {**{k: entry[k] for k in keys}, "scope": entry.get("scope", "pack")}


def _watched(m: Model, excluded: str | None) -> Model:
    name = m.descriptor.name
    process, finish = m.process, m.finish

    def proc(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        if excluded:
            raise _Excluded(excluded)
        emit({"beat": name, "phase": "start"})
        try:
            result = process(chunk, state, ctx)
        finally:
            emit({"beat": name, "phase": "end"})
        if _TRACE:
            trace(
                "model-chunk",
                model=name,
                rows=len(chunk.time),
                time_start=to_iso(float(chunk.time[0])) if len(chunk.time) else None,
                time_end=to_iso(float(chunk.time[-1])) if len(chunk.time) else None,
                inputs={k: _stats(v) for k, v in chunk.columns.items()},
                outputs={k: _stats(v) for k, v in result.outputs.items()},
                annotations=len(result.annotations),
            )
        return result

    wrapped_finish: Callable[..., Any] | None = None
    if finish is not None:
        fin = finish

        def wrapped(state: dict[str, Any], ctx: Context) -> Any:
            emit({"beat": name, "phase": "start"})
            try:
                return fin(state, ctx)
            finally:
                emit({"beat": name, "phase": "end"})

        wrapped_finish = wrapped
    return Model(m.descriptor, proc, wrapped_finish, m.path)


def reference(job: Doc, rows: Rows) -> BuildClimatology:
    """FR-27: climatology through the service's EDR collection, read once for this build."""
    return BuildClimatology(
        job["edr_url"],
        rows.lat,
        rows.lon,
        rows.time,
        expect_version=job["climatology_version"],
    )


def run(
    rows: Rows,
    models: list[Model],
    units: dict[str, str],
    lo: int,
    span: int,
    clim: BuildClimatology,
) -> RunResult:
    table = Table(rows.time, rows.lat, rows.lon, {**rows.numeric, **rows.text}, rows.pack)

    def on_progress(model: str, done: int, total: int) -> None:
        step(lo + round(span * done / max(total, 1)), f"Models: chunk {done} of {total}", "models")

    result = run_models(table, models, units=units, climatology=clim, on_progress=on_progress)
    for o in result.outcomes:
        if o.message and o.message.startswith("_Excluded: "):
            o.message = o.message[len("_Excluded: ") :]
    return result


def _annotations(result: RunResult) -> list[Doc]:
    return [
        {
            "model": a.model,
            "pack": a.pack,
            "model_version": a.version,
            "time_start": float(a.annotation.time_start),
            "time_end": float(a.annotation.time_end),
            "geometry": a.annotation.geometry,
            "note": a.annotation.note,
        }
        for a in result.annotations
    ]


def _outcomes(result: RunResult) -> list[Doc]:
    return [
        {"name": o.name, "version": o.version, "outcome": o.outcome, "message": o.message}
        for o in result.outcomes
    ]


# Slices ------------------------------------------------------------------------------


@dataclass
class Extent:
    """What a build must know about the whole trip before its second pass."""

    rows: int = 0
    first: float = math.inf
    last: float = -math.inf
    west: float = math.inf
    south: float = math.inf
    east: float = -math.inf
    north: float = -math.inf
    months: set[int] = field(default_factory=set)
    #: Per pack: first time, last time, rows.
    packs: dict[str, list[float]] = field(default_factory=dict)

    def add(self, r: Rows) -> None:
        if not len(r):
            return
        self.rows += len(r)
        self.first = min(self.first, float(r.time[0]))
        self.last = max(self.last, float(r.time[-1]))
        self.west, self.east = (
            min(self.west, float(r.lon.min())),
            max(self.east, float(r.lon.max())),
        )
        self.south, self.north = (
            min(self.south, float(r.lat.min())),
            max(self.north, float(r.lat.max())),
        )
        self.months |= {int(m) for m in np.unique(months_of(r.time))}
        ids = r.pack.astype(str)
        for p in np.unique(ids):
            t = r.time[ids == p]
            got = self.packs.setdefault(str(p), [float(t[0]), float(t[-1]), 0])
            got[0], got[1], got[2] = (
                min(got[0], float(t[0])),
                max(got[1], float(t[-1])),
                got[2] + len(t),
            )

    @property
    def bbox(self) -> list[float] | None:
        return [self.west, self.south, self.east, self.north] if self.rows else None

    @property
    def chunks(self) -> int:
        """About how many chunks the models will be given (for progress)."""
        most = max((int(v[2]) for v in self.packs.values()), default=0)
        return max(1, math.ceil(most / CHUNK_ROWS))

    def climatology(self, job: Doc) -> BuildClimatology:
        """FR-27: climatology through the service's EDR collection, read once for this build."""
        return BuildClimatology.over(
            job["edr_url"],
            self.bbox,
            sorted(self.months),
            expect_version=job["climatology_version"],
        )


class Scratch:
    """Row slices set aside on disk between a build's two passes, then removed."""

    def __init__(self, path: Path) -> None:
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.out = path.open("wb")
        self.back: BinaryIO | None = None

    def add(self, r: Rows) -> None:
        pickle.dump(r, self.out, protocol=pickle.HIGHEST_PROTOCOL)

    def read(self) -> Iterator[Rows]:
        self.out.close()
        self.back = self.path.open("rb")
        while True:
            try:
                rows: Rows = pickle.load(self.back)  # our own file, written above
            except EOFError:
                return
            yield rows

    def remove(self) -> None:
        """Close the file (an open file cannot be removed on Windows), then remove it."""
        self.out.close()
        if self.back is not None:
            self.back.close()
        self.path.unlink(missing_ok=True)


def scratch_path(out: Path) -> Path:
    return out.with_suffix(".stage")


#: The parameter that gives a row's depth in metres below the surface (FR-67).
DEPTH_PARAMETER = "depth"


@dataclass
class Derived:
    """Climatology comparison columns to add to each slice (FR-12).

    Where the climatology has depth levels, each row is compared with the level nearest
    its own depth (FR-67): the row's value of the parameter ``depth``, in metres below
    the surface. A row with no depth, or a trip with no such parameter, has no
    climatology value there; nothing is assumed to be at the surface."""

    #: (parameter, climatology variable, climatology column, anomaly column)
    columns: list[tuple[str, str, str, str]]
    source: BuildClimatology

    def add(self, rows: Rows) -> None:
        if not self.columns:
            return
        try:
            deep = self.source.levels is not None
        except ClimatologyError as e:
            raise BuildFailed(f"climatology unavailable: {e}") from e
        depth = None
        if deep:
            depth = rows.numeric.get(DEPTH_PARAMETER)
            if depth is None:
                depth = np.full(len(rows), np.nan)
        for parameter, variable, c_name, a_name in self.columns:
            try:
                clim = self.source(variable, rows.lat, rows.lon, rows.time, depth)
            except ClimatologyError as e:
                raise BuildFailed(f"climatology unavailable: {e}") from e
            rows.numeric[c_name] = clim
            rows.numeric[a_name] = rows.numeric[parameter] - clim


def write_slices(
    out: Path,
    source: Iterable[Rows],
    like: Rows,
    extent: Extent,
    models: list[Model],
    units: dict[str, str],
    clim: BuildClimatology,
    kinds: dict[str, str],
    *,
    derived: Derived | None = None,
    carried: list[str] | None = None,
    progress: tuple[int, int],
    min_free_disk: int,
) -> tuple[RunResult, datafile.Writer, list[str]]:
    """The second pass of every build: rows in time order through the models, the
    climatology comparison and the levels, each chunk written before the next is read.
    ``like`` names the source's columns; ``carried`` are passed through unseen by models.
    Returns the run's result, the writer (not yet finished) and the columns to drop."""
    carried = carried or []
    lo, span = progress

    def on_progress(model: str, done: int, total: int) -> None:
        step(lo + round(span * done / max(total, 1)), f"Models: chunk {done} of {total}", "models")

    run = ModelRun(
        models,
        sorted(extent.packs),
        units=units,
        climatology=clim,
        on_progress=on_progress,
        total_chunks=extent.chunks,
        hidden=carried,
    )
    measured_num = [k for k in like.numeric if k not in carried]
    out_num = [k for k, kind in run.kinds.items() if kind != "categorical"]
    out_txt = [k for k, kind in run.kinds.items() if kind == "categorical"]
    extra = [name for c in (derived.columns if derived else []) for name in c[2:]]
    numeric = [*measured_num, *out_num, *extra, *carried]
    text = [*like.text, *out_txt]
    writer = datafile.Writer(out, numeric, text, {**kinds, **run.kinds})
    try:

        def store(pieces: list[Any]) -> None:
            for piece in pieces:
                t = piece.table
                cols = t.columns
                rows = Rows(
                    t.time, t.lat, t.lon,
                    {
                        **{k: cols[k] for k in measured_num},
                        **{k: piece.outputs[k].astype(np.float64) for k in out_num},
                    },
                    {**{k: cols[k] for k in like.text}, **{k: piece.outputs[k] for k in out_txt}},
                    t.pack,
                )  # fmt: skip
                if derived:
                    derived.add(rows)
                for k in carried:
                    rows.numeric[k] = cols[k]
                writer.add(rows)
                check_disk(out, 0, min_free_disk)

        for part in source:
            table = Table(part.time, part.lat, part.lon, {**part.numeric, **part.text}, part.pack)
            store(run.feed(table))
        store(run.close())
        result = run.result()
        for o in result.outcomes:
            if o.message and o.message.startswith("_Excluded: "):
                o.message = o.message[len("_Excluded: ") :]
    except BaseException:
        writer.abort()
        raise
    return result, writer, run.dropped()


# Build -------------------------------------------------------------------------------


def build(job: Doc) -> Doc:
    out = Path(job["out"])
    step(2, "Reading and checking trip files", "read")
    folder = Path(job["folder"])
    mapping, _ = parse_mapping(job["mapping_text"])
    if not folder.is_dir():
        raise BuildFailed(f"no trip files found in {job['folder']}")
    paths = trip_files(folder)
    problem = trip_shape_problem(paths)
    if problem:
        raise BuildFailed(problem[1])
    if not group_files(paths):
        raise BuildFailed(f"no trip files found in {job['folder']}")
    scratch = Scratch(scratch_path(out))
    try:
        return _build(job, out, folder, len(paths), mapping, scratch)
    finally:
        scratch.remove()


def _build(
    job: Doc,
    out: Path,
    folder: Path,
    files: int,
    mapping: dict[str, MappingEntry],
    scratch: Scratch,
) -> Doc:
    # Quarantined rows never fail the import (OQ-10): they are set aside and listed.
    parsed = ParsedTrip()
    extent = Extent()
    like: Rows | None = None
    read = 0
    for readings in read_trip(folder, mapping, parsed):
        rows = Rows(
            readings.time,
            readings.lat,
            readings.lon,
            dict(readings.numeric),
            dict(readings.text),
            readings.pack,
        )
        like = like or rows.slice(0, 0)
        extent.add(rows)
        scratch.add(rows)
        check_disk(out, 0, job["min_free_disk"])
        done = sum(len(p.files) for p in parsed.packs)
        if done != read:
            read = done
            step(
                2 + round(20 * done / max(files, 1)),
                f"Reading and checking trip files: {done} of {files}",
                "read",
            )
    for p in parsed.packs:
        for f in p.files:
            trace("file", pack=p.pack, name=f["name"], sha256=f["hash"], rows=f["rows"])
    trace(
        "quarantine",
        rows=len(parsed.quarantined),
        dropped_repeats=len(parsed.dropped),
        first=parsed.quarantined[:20],
    )
    step(23, "Storing one row per pack reading", "packs")
    spans = [
        {
            "id": p.pack,
            "time_start": to_iso(extent.packs[p.pack][0]) if p.pack in extent.packs else None,
            "time_end": to_iso(extent.packs[p.pack][1]) if p.pack in extent.packs else None,
            "rows": int(extent.packs[p.pack][2]) if p.pack in extent.packs else 0,
        }
        for p in parsed.packs
    ]
    n = extent.rows
    trace("packs", packs=spans, rows=n)
    if like is None:  # no good row in any file: the dataset is built empty, as before
        like = _no_rows(folder, mapping)
    check_disk(out, estimate_size(n, len(like.numeric) + 4), job["min_free_disk"])

    step(25, "Running models", "models")
    models = load_models(job)
    clim = extent.climatology(job)
    kinds = {
        **{k: mapping[k].kind if k in mapping else "continuous" for k in like.numeric},
        **{k: mapping[k].kind if k in mapping else "categorical" for k in like.text},
    }
    derived = Derived(
        [
            (
                e.parameter,
                e.climatology_variable,
                derived_name("climatology", e.parameter),
                derived_name("climatology", f"{e.parameter}_anomaly"),
            )
            for e in mapping.values()
            if e.climatology_variable and e.parameter in like.numeric
        ],
        clim,
    )
    result, writer, _dropped = write_slices(
        out,
        scratch.read(),
        like,
        extent,
        models,
        {k: v.unit for k, v in mapping.items()},
        clim,
        kinds,
        derived=derived,
        progress=(25, 45),
        min_free_disk=job["min_free_disk"],
    )
    try:
        step(72, "Comparing with climatology", "climatology")
        parameters = describe_parameters(
            mapping, list(like.numeric), list(like.text), job["models"], result
        )
        climatology_parameters(mapping, derived, parameters, job["climatology_version"])
        trace(
            "climatology",
            version=job["climatology_version"],
            url=job["edr_url"],
        )
        step(80, "Building overview levels", "levels")
        kinds = {k: v["kind"] for k, v in parameters.items()}
        step(95, "Writing dataset", "store")
        check_disk(out, 0, job["min_free_disk"])
        writer.finish(kinds)
    except BaseException:
        writer.abort()
        raise
    trace(
        "levels",
        levels=[{"seconds": s, "buckets": b} for s, b in writer.buckets.items()],
    )
    trace("stored", path=str(out), bytes=out.stat().st_size, rows=n)
    return {
        "record": {
            "files": [{"pack": p.pack, "files": p.files} for p in parsed.packs],
            "quarantined": parsed.quarantined,
            "dropped_repeats": parsed.dropped,
            "time_start": to_iso(extent.first) if n else None,
            "time_end": to_iso(extent.last) if n else None,
            "packs": spans,
            "models": [
                {
                    "name": o.name,
                    "version": o.version,
                    "code_hash": next(e for e in job["models"] if e["name"] == o.name)["code_hash"],
                    "outcome": o.outcome,
                }
                for o in result.outcomes
            ],
            "size_bytes": estimate_size(n, len(parameters)),
            "bbox": extent.bbox,
            "parameters": parameters,
        },
        "outcomes": _outcomes(result),
        "annotations": _annotations(result),
    }


def _no_rows(folder: Path, mapping: dict[str, MappingEntry]) -> Rows:
    """The trip's columns with no rows (every row of every file was set aside)."""
    from .ingest import _pack_columns

    cols: dict[str, bool] = {}
    for files in group_files(trip_files(folder)).values():
        cols.update(_pack_columns(files, mapping))
    return Rows(
        np.zeros(0), np.zeros(0), np.zeros(0),
        {k: np.zeros(0) for k in sorted(cols) if cols[k]},
        {k: np.zeros(0, dtype=object) for k in sorted(cols) if not cols[k]},
        np.zeros(0, dtype=object),
    )  # fmt: skip


def describe_parameters(
    mapping: dict[str, MappingEntry],
    numeric: list[str],
    text: list[str],
    registry: list[Doc],
    result: RunResult,
) -> dict[str, Doc]:
    params: dict[str, Doc] = {}
    for name in [*numeric, *text]:
        m = mapping.get(name)
        if m:
            params[name] = {
                "kind": m.kind,
                "unit": m.unit,
                "title": m.display_name,
                "group": "measured",
            }
        elif "__" not in name:
            params[name] = {
                "kind": "categorical" if name in text else "continuous",
                "unit": "",
                "title": name,
                "group": "measured",
            }
    ok = {o.name for o in result.outcomes if o.outcome == "ok"}
    for entry in registry:
        if entry["name"] not in ok:
            continue
        for o in entry["outputs"]:
            params[derived_name(entry["name"], o["name"])] = {
                "kind": o.get("kind", "continuous"),
                "unit": o.get("unit", ""),
                "title": f"{o['name']} ({entry['name']} {entry['version']})",
                "group": "derived",
                "model": entry["name"],
                "model_version": entry["version"],
            }
    return params


def climatology_parameters(
    mapping: dict[str, MappingEntry], derived: Derived, params: dict[str, Doc], version: str
) -> None:
    """FR-12: describe the climatology value and anomaly columns added along the track."""
    for parameter, _variable, c_name, a_name in derived.columns:
        entry = mapping[parameter]
        base = {
            "kind": "continuous",
            "unit": entry.unit,
            "group": "derived",
            "model": "climatology",
            "model_version": version,
        }
        params[c_name] = {**base, "title": f"{entry.display_name}: climatology"}
        params[a_name] = {**base, "title": f"{entry.display_name}: anomaly"}


# Variant (cold start, FR-28) ---------------------------------------------------------


def variant(job: Doc) -> Doc:
    out = Path(job["out"])
    step(5, "Selecting window", "read")
    lo, hi = job["start"], job["end"] + 1e-6
    params: dict[str, Doc] = job["params"]
    with datafile.Reader(Path(job["base"])) as base:
        extent = Extent()
        for part in base.rows(lo, hi, [], hi_open=True):
            extent.add(part)
        measured = [k for k in [*base.numeric, *base.text] if "__" not in k]
        # Climatology comparison is not model output; carry it over from the full run.
        carried = [k for k in base.numeric if k.startswith("climatology__")]
        like = base.empty_rows([*measured, *carried])
        step(20, "Running models from a cold start", "models")
        result, writer, dropped = write_slices(
            out,
            base.rows(lo, hi, [*measured, *carried], hi_open=True),
            like,
            extent,
            load_models(job),
            {},
            extent.climatology(job),
            {k: params.get(k, {}).get("kind", "continuous") for k in like.numeric},
            carried=carried,
            progress=(20, 60),
            min_free_disk=job.get("min_free_disk", 0),
        )
    try:
        step(85, "Building overview levels", "levels")
        kept = [k for k in [*writer.text, *writer.numeric] if k not in dropped]
        kinds = {
            k: params.get(k, {}).get("kind", "categorical" if k in writer.text else "continuous")
            for k in kept
        }
        writer.finish(kinds)
    except BaseException:
        writer.abort()
        raise
    return {"outcomes": _outcomes(result), "annotations": _annotations(result)}


# Trial run (registration, FR-20) -----------------------------------------------------


def trial(job: Doc) -> Doc:
    mapping, _ = parse_mapping(job["mapping_text"])
    n = 10_000  # [proposed] FR-20
    idx = np.arange(n, dtype=np.float64)
    numeric = {
        m.parameter: 10 + np.sin(idx / 100)
        for m in mapping.values()
        if m.kind not in ("categorical", "text")
    }
    text = {
        m.parameter: np.full(n, "survey", dtype=object)
        for m in mapping.values()
        if m.kind in ("categorical", "text")
    }
    rows = Rows(
        1.7e9 + idx, np.full(n, 50.0), np.full(n, -10.0), numeric, text,
        np.full(n, "pack1", dtype=object),
    )  # fmt: skip
    result = run(rows, load_models(job), {}, 0, 100, reference(job, rows))
    return {"outcomes": _outcomes(result)}


KINDS: dict[str, Callable[[Doc], Doc]] = {"build": build, "variant": variant, "trial": trial}


def main() -> int:
    global _OUT
    _OUT = sys.stdout
    sys.stdout = sys.stderr
    job = json.loads(sys.stdin.read())
    return run_job(job)


def run_job(job: Doc) -> int:
    """Run one job, writing its JSON lines to the protocol stream."""
    global _TRACE
    _TRACE = bool(job.get("trace"))
    try:
        emit({"result": KINDS[job["kind"]](job)})
    except BuildFailed as e:
        emit({"error": str(e)})
    except Exception as e:  # report anything else as a failed build, never a crash dump
        emit({"error": f"{type(e).__name__}: {e}"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
