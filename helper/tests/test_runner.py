from pathlib import Path

import numpy as np
from embarjo_helper import Annotation, Chunk, Context, Descriptor, Result, run_models
from embarjo_helper.loader import Model, load_model
from embarjo_helper.runner import Table
from embarjo_helper.testing import chunk_invariance, synthetic_table


def front_table(rows: int = 20_000) -> Table:
    """Synthetic CTD data with a planted 2 °C front at row 8000."""
    t = 1_767_225_600.0 + np.arange(rows, dtype=np.float64)
    temp = np.where(np.arange(rows) < 8000, 10.0, 12.0) + np.sin(np.arange(rows) / 50) * 0.05
    temp[100] = np.nan
    pressure = np.full(rows, 5.0)
    lat = (50 + np.arange(rows) * 1e-5).astype(np.float64)
    lon = (-10 + np.arange(rows) * 1e-5).astype(np.float64)
    return Table(t, lat, lon, {"ctd_temperature": temp, "ctd_pressure": pressure})


def test_example_models_find_the_planted_front(examples: Path) -> None:
    """[FR-22] [FR-23] [FR-47] chained models; derived outputs and a model annotation."""
    models = [load_model(examples / "front_detector.py"), load_model(examples / "surface_temp.py")]
    res = run_models(front_table(), models)
    assert [o.outcome for o in res.outcomes] == ["ok", "ok"]
    assert set(res.outputs) == {"surface_temp__temperature", "front_detector__gradient"}
    assert np.isnan(res.outputs["surface_temp__temperature"][100])  # NaN in, NaN out
    fronts = [a for a in res.annotations if a.annotation.type == "front"]
    assert len(fronts) == 1
    start = fronts[0].annotation.time_start - 1_767_225_600.0
    assert 7700 <= start <= 8000
    assert fronts[0].model == "front_detector"
    assert fronts[0].version == "1.0.0"


def test_results_do_not_depend_on_chunk_size(examples: Path) -> None:
    """[FR-22] [VV-03] the same answers at several chunk sizes."""
    models = [load_model(examples / "surface_temp.py"), load_model(examples / "front_detector.py")]
    assert chunk_invariance(models, front_table(), sizes=(997, 4000, 10_000)) == []
    turn = [load_model(examples / "turn_rate.py")]
    table = synthetic_table({"nav_heading": "circular"}, rows=15_000)
    assert chunk_invariance(turn, table, sizes=(997, 10_000)) == []


def test_a_crashing_model_fails_alone_and_dependents_are_skipped(examples: Path) -> None:
    """[FR-25] [V-05] a model that raises fails alone; its outputs are dropped."""
    crash = load_model(examples / "bad_crash.py")
    dep = Model(
        Descriptor.from_dict(
            {
                "name": "after_crash",
                "version": "1",
                "inputs": ["bad_crash__value"],
                "outputs": [{"name": "x", "unit": ""}],
                "annotations": [],
                "seed": 0,
            }
        ),
        lambda c, s, ctx: Result(outputs={"x": np.zeros(len(c))}),
    )
    good = load_model(examples / "surface_temp.py")
    res = run_models(front_table(30_000), [crash, dep, good])
    out = {o.name: o for o in res.outcomes}
    assert out["bad_crash"].outcome == "failed"
    assert "ZeroDivisionError" in (out["bad_crash"].message or "")
    assert out["after_crash"].outcome == "skipped"
    assert out["surface_temp"].outcome == "ok"
    assert "bad_crash__value" not in res.outputs
    assert "surface_temp__temperature" in res.outputs


def test_wrong_output_length_and_unknown_annotation_type_fail_the_model() -> None:
    """[FR-23] [FR-47] outputs must have one value per row; annotation types are declared."""

    def short(c: Chunk, s: dict[str, object], ctx: Context) -> Result:
        return Result(outputs={"x": np.zeros(len(c) - 1)})

    d = {
        "name": "short",
        "version": "1",
        "inputs": [],
        "outputs": [{"name": "x", "unit": ""}],
        "annotations": [],
        "seed": 0,
    }
    res = run_models(front_table(200), [Model(Descriptor.from_dict(d), short)])
    assert res.outcomes[0].outcome == "failed"
    assert "shape" in (res.outcomes[0].message or "")

    def undeclared(c: Chunk, s: dict[str, object], ctx: Context) -> Result:
        return Result(outputs={"x": np.zeros(len(c))}, annotations=[Annotation(0, 1, "n", "eddy")])

    res = run_models(front_table(200), [Model(Descriptor.from_dict(d), undeclared)])
    assert res.outcomes[0].outcome == "failed"
    assert "annotation type" in (res.outcomes[0].message or "")
    assert res.annotations == []


def test_progress_heartbeat_and_seeded_rng() -> None:
    """[FR-25] [FR-19] the runner reports progress per chunk; ctx.rng is seeded."""
    seen: list[tuple[str, int, int]] = []
    draws: list[float] = []

    def rnd(c: Chunk, s: dict[str, object], ctx: Context) -> Result:
        draws.append(float(ctx.rng.random()))
        return Result(outputs={"x": np.zeros(len(c))})

    d = {
        "name": "rnd",
        "version": "1",
        "inputs": [],
        "outputs": [{"name": "x", "unit": ""}],
        "annotations": [],
        "seed": 7,
    }
    run_models(
        front_table(25_000),
        [Model(Descriptor.from_dict(d), rnd)],
        on_progress=lambda *a: seen.append(a),
    )
    assert seen == [("rnd", 1, 3), ("rnd", 2, 3), ("rnd", 3, 3)]
    first = draws[0]
    draws.clear()
    run_models(front_table(200), [Model(Descriptor.from_dict(d), rnd)])
    assert draws[0] == first


def test_chunk_as_pandas_frame() -> None:
    """[FR-23] models may take the chunk as a pandas DataFrame indexed by UTC time."""
    table = front_table(200)
    chunk = Chunk(table.time, table.lat, table.lon, dict(table.columns))
    frame = chunk.frame()
    assert list(frame.columns) == ["lat", "lon", "ctd_temperature", "ctd_pressure"]
    assert str(frame.index.dtype) == "datetime64[ns, UTC]"
    assert frame.index[0].isoformat() == "2026-01-01T00:00:00+00:00"
