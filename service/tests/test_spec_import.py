"""[FR-02] [FR-03] [FR-04] [FR-05] [FR-06] Import steps against the system specification's fixtures
(docs/spec/import/fixtures/). The mock runs the same fixtures in
tools/tests/spec/import.test.mjs."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from embarjo_service import ingest
from embarjo_service.core import dataset_id
from embarjo_service.ingest import (
    Pack,
    ParsedTrip,
    combine_packs,
    group_files,
    parse_pack,
    quick_look,
    trip_shape_problem,
)
from embarjo_service.mapping import MappingEntry
from embarjo_service.timeutil import to_iso

from .spec_fixtures import cases

# Cases where the service and the mock disagree today. Each is an open question in the
# specification; strict, so a fix that makes the service agree must update this list.
DIVERGES: dict[str, str] = {}


def _bytes(f: dict[str, str]) -> bytes:
    """A fixture file's bytes: given as text, or as hex when it is not UTF-8 text."""
    return bytes.fromhex(f["hex"]) if "hex" in f else f["text"].encode()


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
    """[FR-02] [FR-05] [FR-69] refusals before reading: packs' columns, name clashes and a
    header that is not UTF-8 (IMP-10, IMP-21)."""
    paths = []
    for f in case["given"]["files"]:
        p = tmp_path / f["name"]
        p.write_bytes(_bytes(f))
        paths.append(p)
    problem = trip_shape_problem(paths)
    assert {"result": problem[0] if problem else None} == case["expect"]


@pytest.mark.parametrize("block", [65536, 7])
@pytest.mark.parametrize("case", cases("import", "quickLook"))
def test_quick_look(
    case: dict[str, Any], block: int, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """[FR-02] the preview's quick look at each file's first and last timed line (IMP-20).
    The small block makes every line straddle the blocks the file's end is read in."""
    monkeypatch.setattr(ingest, "_TAIL_BLOCK", block)
    paths = []
    for f in case["given"]["files"]:
        p = tmp_path / f["name"]
        p.write_bytes(_bytes(f))
        paths.append(p)
    packs, boundaries = quick_look(paths)
    assert {"result": {"packs": packs, "boundaries": boundaries}} == case["expect"]


@pytest.mark.parametrize("case", cases("import", "parsePack", DIVERGES))
def test_parse_pack(case: dict[str, Any], tmp_path: Path) -> None:
    """[FR-04] [FR-06] reading, quarantine, repeats and boundaries (IMP-04 to IMP-09)."""
    g = case["given"]
    paths = []
    for f in g["files"]:
        p = tmp_path / f["name"]
        p.write_bytes(_bytes(f))
        paths.append(p)
    mapping = {k: MappingEntry(k, k, "", kind, "", "") for k, kind in g["kinds"].items()}
    trip = ParsedTrip()
    s = parse_pack(g["pack"], paths, mapping, trip)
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


def _series(pack: str, times: list[float]) -> Pack:
    t = np.asarray(times, dtype=np.float64)
    zero = np.zeros(len(t))
    return Pack(pack, [], t, zero, zero, {}, {})


@pytest.mark.parametrize("case", cases("import", "combinePacks"))
def test_combine_packs(case: dict[str, Any]) -> None:
    """[FR-05] one row per pack reading, never matched (IMP-11, IMP-13)."""
    packs = [_series(k, v) for k, v in sorted(case["given"]["packs"].items())]
    r = combine_packs(packs)
    got = {
        "rows": [[str(p), float(t)] for p, t in zip(r.pack, r.time, strict=True)],
        "spans": [
            {
                "id": p.pack,
                "first": float(p.time[0]) if len(p.time) else None,
                "last": float(p.time[-1]) if len(p.time) else None,
                "rows": len(p.time),
            }
            for p in packs
        ],
    }
    assert {"result": got} == case["expect"]
