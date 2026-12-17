"""[FR-03] [FR-04] [FR-05] [FR-06] Import steps against the system specification's fixtures
(docs/spec/import/fixtures/). The mock runs the same fixtures in
tools/tests/spec/import.test.mjs."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from embarjo_service.core import dataset_id
from embarjo_service.ingest import (
    ParsedTrip,
    Sensor,
    group_files,
    pair_sensors,
    parse_sensor,
    trip_shape_problem,
)
from embarjo_service.mapping import MappingEntry
from embarjo_service.timeutil import to_iso

from .spec_fixtures import cases

# Cases where the service and the mock disagree today. Each is an open question in the
# specification; strict, so a fix that makes the service agree must update this list.
DIVERGES: dict[str, str] = {}


def _none(v: Any) -> Any:
    return None if isinstance(v, float) and math.isnan(v) else v


@pytest.mark.parametrize("case", cases("import", "groupFiles"))
def test_group_files(case: dict[str, Any]) -> None:
    """[FR-04] trip file names and order (IMP-01, IMP-02)."""
    groups = group_files([Path(n) for n in case["given"]["names"]])
    got = {s: [p.name for p in files] for s, files in groups.items()}
    assert {"result": got} == case["expect"]


@pytest.mark.parametrize("case", cases("import", "datasetId"))
def test_dataset_id(case: dict[str, Any]) -> None:
    """[FR-03] dataset identity from file hashes (IMP-03)."""
    assert {"result": dataset_id(case["given"]["hashes"])} == case["expect"]


@pytest.mark.parametrize("case", cases("import", "tripShape"))
def test_trip_shape(case: dict[str, Any], tmp_path: Path) -> None:
    """[FR-05] refusals before reading: sensor count and name clashes (IMP-10)."""
    paths = []
    for f in case["given"]["files"]:
        p = tmp_path / f["name"]
        p.write_bytes(f["text"].encode())
        paths.append(p)
    problem = trip_shape_problem(paths)
    assert {"result": problem[0] if problem else None} == case["expect"]


@pytest.mark.parametrize("case", cases("import", "parseSensor", DIVERGES))
def test_parse_sensor(case: dict[str, Any], tmp_path: Path) -> None:
    """[FR-04] [FR-06] reading, quarantine, repeats and boundaries (IMP-04 to IMP-09)."""
    g = case["given"]
    paths = []
    for f in g["files"]:
        p = tmp_path / f["name"]
        p.write_bytes(f["text"].encode())
        paths.append(p)
    mapping = {k: MappingEntry(k, k, "", kind, "", "") for k, kind in g["kinds"].items()}
    trip = ParsedTrip()
    s = parse_sensor(g["sensor"], paths, mapping, trip)
    got = {
        "times": [to_iso(float(t)) for t in s.time],
        "quarantined": [[q["file"], q["line"]] for q in trip.quarantined],
        "dropped": [[d["file"], d["line"]] for d in trip.dropped],
        "boundaries": trip.boundaries,
        "rows": {f["name"]: f["rows"] for f in s.files},
        "columns": {
            **{k: [_none(float(x)) for x in v] for k, v in s.numeric.items()},
            **s.text,
        },
    }
    assert {"result": got} == case["expect"]


def _series(sensor: str, times: list[float]) -> Sensor:
    t = np.asarray(times, dtype=np.float64)
    zero = np.zeros(len(t))
    idx = np.arange(len(t), dtype=np.float64)
    return Sensor(sensor, [], t, zero, zero, {f"{sensor}_i": idx}, {})


@pytest.mark.parametrize("case", cases("import", "pairSensors"))
def test_pair_sensors(case: dict[str, Any]) -> None:
    """[FR-05] pairing within ±0.5 s and the offset warning (IMP-11, IMP-12)."""
    g = case["given"]
    sensors = [_series("a", g["a"])] + ([_series("b", g["b"])] if g["b"] is not None else [])
    p = pair_sensors(sensors)
    ia = [_none(float(x)) for x in p.numeric["a_i"]]
    ib = [_none(float(x)) for x in p.numeric["b_i"]] if "b_i" in p.numeric else [None] * len(ia)
    got = {
        "pairs": [
            [None if a is None else int(a), None if b is None else int(b)]
            for a, b in zip(ia, ib, strict=True)
        ],
        "offsetStart": p.spans[0]["offset_start"],
        "offsetEnd": p.spans[0]["offset_end"],
        "warning": p.offset_warning is not None,
    }
    assert {"result": got} == case["expect"]
