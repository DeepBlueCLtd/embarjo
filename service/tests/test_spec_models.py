"""[FR-22] [FR-23] [FR-25] The helper's model runner against the system specification's
fixtures (docs/spec/models/fixtures/). The mock runs them in
tools/tests/spec/models.test.mjs. Fixture behaviours are implemented here natively."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from embarjo_helper.align import align, nearest
from embarjo_helper.chunk import Annotation, Chunk, Context, Result
from embarjo_helper.descriptor import Descriptor, DescriptorError, order_models
from embarjo_helper.loader import Model
from embarjo_helper.runner import Table, chunk_spans, run_models

from .spec_fixtures import cases, rounded

DIVERGES_ORDER: dict[str, str] = {}
DIVERGES_RUN: dict[str, str] = {}


def _descriptor(raw: dict[str, Any]) -> Descriptor:
    return Descriptor.from_dict({k: v for k, v in raw.items() if k != "behaviour"})


def _model(raw: dict[str, Any]) -> Model:
    d = _descriptor(raw)
    behaviour = raw["behaviour"]
    out = d.outputs[0].name
    chunk_no = 0

    def process(chunk: Chunk, state: dict[str, Any], _ctx: Context) -> Result:
        nonlocal chunk_no
        chunk_no += 1
        x = np.asarray(chunk[d.inputs[0]], dtype=float)
        zeros = np.zeros(len(chunk))
        kind = behaviour["kind"]
        if kind == "scale":
            return Result(outputs={out: x * behaviour["factor"]})
        if kind == "cumsum":
            o = state.get("sum", 0.0) + np.cumsum(x)
            if len(o):
                state["sum"] = float(o[-1])
            return Result(outputs={out: o})
        if kind == "fail":
            if chunk_no == behaviour["atChunk"]:
                raise RuntimeError("fixture failure")
            return Result(outputs={out: zeros})
        if kind == "packSum":
            al = align(chunk)
            total = np.zeros(len(al))
            for p in al.packs:
                v = np.asarray(al[p, d.inputs[0]], dtype=float)
                total += np.where(np.isfinite(v), v, 0.0)
            return Result(outputs={out: total})
        if kind == "annotate":
            return Result(
                outputs={out: zeros},
                annotations=[Annotation(0, 0, "", behaviour["type"])],
            )
        raise AssertionError(f"unknown fixture behaviour {kind}")

    return Model(descriptor=d, process=process)


@pytest.mark.parametrize("case", cases("models", "orderModels", DIVERGES_ORDER))
def test_order_models(case: dict[str, Any]) -> None:
    """[FR-22] dependency order (MOD-06)."""
    descriptors = [
        Descriptor.from_dict(
            {
                "name": m["name"],
                "version": "1",
                "inputs": m["inputs"],
                "outputs": [{"name": o, "unit": "", "kind": "continuous"} for o in m["outputs"]],
                "annotations": [],
                "seed": 0,
            }
        )
        for m in case["given"]["models"]
    ]
    try:
        got: dict[str, Any] = {"result": [d.name for d in order_models(descriptors)]}
    except DescriptorError as e:
        assert "cycle" in str(e)
        got = {"error": "cycle"}
    assert got == case["expect"]


@pytest.mark.parametrize("case", cases("models", "runModels", DIVERGES_RUN))
def test_run_models(case: dict[str, Any]) -> None:
    """[FR-23] [FR-25] the chunked runner (MOD-07 to MOD-09)."""
    g = case["given"]
    rows = g["rows"]
    table = Table(
        time=np.array(rows["time"], dtype=float),
        lat=np.array(rows["lat"], dtype=float),
        lon=np.array(rows["lon"], dtype=float),
        columns={k: np.array(v, dtype=float) for k, v in rows["columns"].items()},
        **({"pack": np.array(rows["pack"], dtype=object)} if "pack" in rows else {}),
    )
    r = run_models(table, [_model(m) for m in g["models"]], chunk_rows=g["chunkRows"])
    annotations: dict[str, int] = {}
    for a in r.annotations:
        annotations[a.model] = annotations.get(a.model, 0) + 1
    got = {
        "outputs": {
            k: [float(x) if np.isfinite(x) else None for x in v] for k, v in r.outputs.items()
        },
        "outcomes": [[o.name, o.outcome] for o in r.outcomes],
        "annotations": annotations,
    }
    assert rounded({"result": got}) == rounded(case["expect"])


@pytest.mark.parametrize("case", cases("models", "nearest"))
def test_nearest(case: dict[str, Any]) -> None:
    """[FR-23] the alignment rule (MOD-24): nearest within tolerance, earlier on a tie."""
    g = case["given"]
    got = nearest(
        np.array(g["target"], dtype=float), np.array(g["source"], dtype=float), g["tolerance"]
    )
    assert [None if i < 0 else int(i) for i in got] == case["expect"]["result"]


@pytest.mark.parametrize("case", cases("models", "chunkSpans"))
def test_chunk_spans(case: dict[str, Any]) -> None:
    """[FR-23] chunks cut by time, at most chunkRows rows of any one pack (MOD-07)."""
    rows = case["given"]["rows"]
    n = len(rows["time"])
    table = Table(
        time=np.array(rows["time"], dtype=float),
        lat=np.zeros(n),
        lon=np.zeros(n),
        columns={},
        pack=np.array(rows["pack"], dtype=object),
    )
    got = [[a, b] for a, b in chunk_spans(table, case["given"]["chunkRows"])]
    assert got == case["expect"]["result"]
