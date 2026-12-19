"""The build worker (architecture §3.2): one build in its own process.

``python -m embarjo_service.build_worker`` reads a JSON job from stdin and writes JSON
lines to stdout: ``progress`` lines, ``beat`` lines around every model call (the parent
watches them for hangs, FR-25), then one ``result`` or ``error`` line. The dataset file
is written beside its final name and renamed only when complete, so a cancelled, failed
or killed build leaves the previous version intact (FR-09).

Kinds: ``build`` (import or rebuild), ``variant`` (cold start, FR-28) and ``trial``
(registration trial run, FR-20). Models run only here, never elsewhere (AGENTS.md).
"""

from __future__ import annotations

import json
import os
import shutil
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
from embarjo_helper.chunk import Chunk, Context, Result
from embarjo_helper.climatology import BuildClimatology, ClimatologyError
from embarjo_helper.loader import Model, load_model
from embarjo_helper.naming import derived_name
from embarjo_helper.runner import RunResult, Table, run_models

from . import datafile
from .datafile import DatasetData, Rows
from .ingest import combine_packs, parse_trip, trip_files, trip_shape_problem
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


# Build -------------------------------------------------------------------------------


def build(job: Doc) -> Doc:
    out = Path(job["out"])
    step(2, "Reading and checking trip files", "read")
    folder = Path(job["folder"])
    mapping, _ = parse_mapping(job["mapping_text"])
    if not folder.is_dir():
        raise BuildFailed(f"no trip files found in {job['folder']}")
    problem = trip_shape_problem(trip_files(folder))
    if problem:
        raise BuildFailed(problem[1])
    # Quarantined rows never fail the import (OQ-10): they are set aside and listed.
    parsed = parse_trip(folder, mapping)
    if not parsed.packs:
        raise BuildFailed(f"no trip files found in {job['folder']}")
    for p in parsed.packs:
        for f in p.files:
            trace("file", pack=p.pack, name=f["name"], sha256=f["hash"], rows=f["rows"])
    trace(
        "quarantine",
        rows=len(parsed.quarantined),
        dropped_repeats=len(parsed.dropped),
        first=parsed.quarantined[:20],
    )
    step(15, "Storing one row per pack reading", "packs")
    readings = combine_packs(parsed.packs)
    trace("packs", packs=readings.spans, rows=len(readings.time))
    rows = Rows(
        readings.time,
        readings.lat,
        readings.lon,
        dict(readings.numeric),
        dict(readings.text),
        readings.pack,
    )
    check_disk(out, estimate_size(len(rows), len(rows.numeric) + 4), job["min_free_disk"])

    step(25, "Running models", "models")
    models = load_models(job)
    clim = reference(job, rows)
    result = run(rows, models, {k: v.unit for k, v in mapping.items()}, 25, 45, clim)
    _merge_outputs(rows, result)

    step(72, "Comparing with climatology", "climatology")
    parameters = describe_parameters(mapping, rows, job["models"], result)
    add_climatology(mapping, rows, parameters, job["climatology_version"], clim)
    trace(
        "climatology",
        version=job["climatology_version"],
        url=job["edr_url"],
    )

    step(80, "Building overview levels", "levels")
    kinds = {k: v["kind"] for k, v in parameters.items()}
    levels = datafile.build_levels(rows, kinds)
    trace("levels", levels=[{"seconds": lv.seconds, "buckets": len(lv.start)} for lv in levels])
    step(95, "Writing dataset", "store")
    check_disk(out, 0, job["min_free_disk"])
    datafile.write(out, DatasetData(rows, levels, kinds))
    trace("stored", path=str(out), bytes=out.stat().st_size, rows=len(rows))
    n = len(rows)
    return {
        "record": {
            "files": [{"pack": p.pack, "files": p.files} for p in parsed.packs],
            "quarantined": parsed.quarantined,
            "dropped_repeats": parsed.dropped,
            "time_start": to_iso(float(rows.time[0])) if n else None,
            "time_end": to_iso(float(rows.time[-1])) if n else None,
            "packs": readings.spans,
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
            "bbox": _bbox(rows),
            "parameters": parameters,
        },
        "outcomes": _outcomes(result),
        "annotations": _annotations(result),
    }


def _merge_outputs(rows: Rows, result: RunResult) -> None:
    for name, col in result.outputs.items():
        if col.dtype == object:
            rows.text[name] = col
        else:
            rows.numeric[name] = col.astype(np.float64)


def _bbox(rows: Rows) -> list[float] | None:
    if not len(rows):
        return None
    return [
        float(rows.lon.min()),
        float(rows.lat.min()),
        float(rows.lon.max()),
        float(rows.lat.max()),
    ]


def describe_parameters(
    mapping: dict[str, MappingEntry], rows: Rows, registry: list[Doc], result: RunResult
) -> dict[str, Doc]:
    params: dict[str, Doc] = {}
    for name in [*rows.numeric, *rows.text]:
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
                "kind": "categorical" if name in rows.text else "continuous",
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


def add_climatology(
    mapping: dict[str, MappingEntry],
    rows: Rows,
    params: dict[str, Doc],
    version: str,
    clim_source: BuildClimatology,
) -> None:
    """FR-12: climatology value and anomaly along the track, from the same EDR read (§2.8)."""
    for entry in mapping.values():
        values = rows.numeric.get(entry.parameter)
        if not entry.climatology_variable or values is None:
            continue
        try:
            clim = clim_source(entry.climatology_variable, rows.lat, rows.lon, rows.time)
        except ClimatologyError as e:
            raise BuildFailed(f"climatology unavailable: {e}") from e
        base = {
            "kind": "continuous",
            "unit": entry.unit,
            "group": "derived",
            "model": "climatology",
            "model_version": version,
        }
        c_name = derived_name("climatology", entry.parameter)
        a_name = derived_name("climatology", f"{entry.parameter}_anomaly")
        rows.numeric[c_name] = clim
        rows.numeric[a_name] = values - clim
        params[c_name] = {**base, "title": f"{entry.display_name}: climatology"}
        params[a_name] = {**base, "title": f"{entry.display_name}: anomaly"}


# Variant (cold start, FR-28) ---------------------------------------------------------


def variant(job: Doc) -> Doc:
    out = Path(job["out"])
    step(5, "Selecting window", "read")
    base = datafile.read(Path(job["base"]))
    t = base.rows.time
    a = int(np.searchsorted(t, job["start"], side="left"))
    b = int(np.searchsorted(t, job["end"] + 1e-6, side="left"))
    full = base.rows.slice(a, b)
    rows = Rows(
        full.time, full.lat, full.lon,
        {k: v for k, v in full.numeric.items() if "__" not in k},
        {k: v for k, v in full.text.items() if "__" not in k},
        full.pack,
    )  # fmt: skip
    step(20, "Running models from a cold start", "models")
    result = run(rows, load_models(job), {}, 20, 60, reference(job, rows))
    _merge_outputs(rows, result)
    # Climatology comparison is not model output; carry it over from the full run.
    for k, v in full.numeric.items():
        if k.startswith("climatology__"):
            rows.numeric[k] = v
    step(85, "Building overview levels", "levels")
    params: dict[str, Doc] = job["params"]
    kinds = {k: params.get(k, {}).get("kind", "categorical") for k in rows.text}
    kinds.update({k: params.get(k, {}).get("kind", "continuous") for k in rows.numeric})
    datafile.write(out, DatasetData(rows, datafile.build_levels(rows, kinds), kinds))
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
