"""Sensor packs in the runner and the alignment function (decision record 0007)."""

from typing import Any

import numpy as np
from embarjo_helper import Chunk, Context, Descriptor, Result, align, run_models
from embarjo_helper.align import nearest
from embarjo_helper.loader import Model
from embarjo_helper.runner import Table, chunk_spans
from embarjo_helper.testing import chunk_invariance, synthetic_table

T0 = 1_767_225_600.0


def model(name: str, process: Any, scope: str = "pack", inputs: list[str] | None = None) -> Model:
    d = Descriptor.from_dict(
        {
            "name": name,
            "version": "1",
            "inputs": inputs if inputs is not None else ["temperature"],
            "outputs": [{"name": "out", "unit": ""}],
            "annotations": ["mark"],
            "seed": 0,
            "scope": scope,
        }
    )
    return Model(d, process)


def test_nearest_within_tolerance_earlier_on_tie() -> None:
    """[FR-23] [VV-03] nearest reading within the tolerance; a tie goes to the earlier one."""
    source = np.array([10.0, 11.0, 12.0, 20.0])
    target = np.array([10.5, 11.2, 15.0, 19.6, 9.4, 21.0])
    assert nearest(target, source, 0.5).tolist() == [0, 1, -1, 3, -1, -1]
    assert nearest(np.array([12.5]), source, 0.5).tolist() == [2]  # at exactly the tolerance


def test_align_matches_packs_to_the_timeline_pack() -> None:
    """[FR-23] [VV-03] align: packs starting late, gaps and offsets; gaps stay empty."""
    time = np.array([T0, T0 + 0.5, T0 + 1, T0 + 1.5, T0 + 2, T0 + 3])
    pack = np.array(["a", "b", "a", "b", "a", "a"], dtype=object)
    temp = np.array([1.0, 10.0, 2.0, 20.0, 3.0, 4.0])
    mode = np.array(["x", "y", "x", "z", "x", "x"], dtype=object)
    chunk = Chunk(time, time * 0, time * 0, {"temperature": temp, "mode": mode}, pack=pack)
    al = align(chunk)
    assert al.timeline == "a"
    assert al.time.tolist() == [T0, T0 + 1, T0 + 2, T0 + 3]
    assert al["a", "temperature"].tolist() == [1.0, 2.0, 3.0, 4.0]
    b = al["b", "temperature"]
    # T0: b's first reading is 0.5 s later (a tie with nothing earlier): matched.
    # T0+1: 0.5 s either side: the earlier (10.0) wins. T0+3: nothing within 0.5 s.
    assert b[:3].tolist() == [10.0, 10.0, 20.0]
    assert np.isnan(b[3])
    assert al["b", "mode"].tolist() == ["y", "y", "z", None]


def test_chunks_cut_by_time_hold_every_pack_for_the_span() -> None:
    """[FR-22] chunks are cut by time; at most chunk_rows rows of any one pack."""
    table = synthetic_table({"temperature": "continuous"}, rows=25, packs=("a", "b"))
    spans = list(chunk_spans(table, 10))
    assert [(a, b) for a, b in spans] == [(0, 20), (20, 40), (40, 50)]
    late = synthetic_table({"temperature": "continuous"}, rows=10, packs=("a", "b"), pack_offset=5)
    for a, _b in chunk_spans(late, 4):
        # a span never splits one time between chunks
        assert a == 0 or late.time[a] != late.time[a - 1]


def test_per_pack_models_keep_separate_state() -> None:
    """[FR-22] [VV-03] a per-pack model is called once per pack with its own state."""

    def count(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        assert len(set(chunk.pack.tolist())) == 1  # type: ignore[union-attr]
        start = state.get("n", 0)
        state["n"] = start + len(chunk)
        return Result(outputs={"out": start + np.arange(len(chunk), dtype=np.float64)})

    table = synthetic_table({"temperature": "continuous"}, rows=30, packs=("a", "b", "c"))
    res = run_models(table, [model("count", count)], chunk_rows=7)
    out = res.outputs["count__out"]
    for p in ("a", "b", "c"):
        assert out[table.pack == p].tolist() == list(range(30))


def test_per_pack_annotations_carry_their_pack() -> None:
    """[FR-47] a per-pack model's annotations name the pack it saw."""
    from embarjo_helper import Annotation

    def mark(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        anns = [] if state.get("done") else [Annotation(chunk.time[0], chunk.time[0], "m", "mark")]
        state["done"] = True
        return Result(outputs={"out": np.zeros(len(chunk))}, annotations=anns)

    table = synthetic_table({"temperature": "continuous"}, rows=5, packs=("a", "b"))
    res = run_models(table, [model("mark", mark)])
    assert sorted(a.pack or "" for a in res.annotations) == ["a", "b"]


def test_multi_pack_model_aligns_and_writes_the_timeline_pack() -> None:
    """[FR-22] [FR-23] a multi-pack model sees all packs (with an overlap at chunk edges),
    aligns them with align, and its outputs land on the first pack's rows."""

    def diff(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        al = align(chunk)
        return Result(outputs={"out": al["b", "temperature"] - al["a", "temperature"]})

    table = synthetic_table(
        {"temperature": "continuous"}, rows=50, packs=("a", "b"), pack_offset=0.5
    )
    multi = model("diff", diff, scope="multi")
    res = run_models(table, [multi], chunk_rows=7)
    out = res.outputs["diff__out"]
    a_rows = table.pack == "a"
    assert np.isnan(out[~a_rows]).all()
    ta = table.columns["temperature"]
    a_t, b_t = ta[a_rows], ta[~a_rows]
    # b runs 0.5 s behind a: every a reading ties between b's previous and next reading,
    # so the earlier one is used; a's first reading matches b's first (0.5 s later).
    expected = np.concatenate([[b_t[0]], b_t[:-1]]) - a_t
    assert np.allclose(out[a_rows], expected, equal_nan=True)
    # the overlap at chunk edges makes the answer the same at any chunk size
    assert chunk_invariance([multi], table, sizes=(1, 7, 50)) == []


def test_results_do_not_depend_on_the_number_of_packs_or_chunk_size() -> None:
    """[VV-03] per-pack state is kept apart with 1, 2 and 3 packs, at several chunk sizes."""

    def running_mean(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        v = chunk["temperature"]
        s, k = state.get("s", 0.0), state.get("k", 0)
        out = np.empty(len(v))
        for i, x in enumerate(v):
            if np.isfinite(x):
                s, k = s + x, k + 1
            out[i] = s / k if k else np.nan
        state["s"], state["k"] = s, k
        return Result(outputs={"out": out})

    m = model("rm", running_mean)
    single = run_models(synthetic_table({"temperature": "continuous"}, rows=60), [m])
    for packs in (("a",), ("a", "b"), ("a", "b", "c")):
        table = synthetic_table({"temperature": "continuous"}, rows=60, packs=packs)
        assert chunk_invariance([m], table, sizes=(1, 997, 10_000)) == []
        res = run_models(table, [m], chunk_rows=13)
        first = res.outputs["rm__out"][table.pack == packs[0]]
        assert np.allclose(first, single.outputs["rm__out"], equal_nan=True)


def test_table_without_packs_is_one_pack() -> None:
    """[FR-05] data without a pack column is treated as one pack."""
    t = Table(np.array([T0, T0 + 1]), np.zeros(2), np.zeros(2), {})
    assert t.packs == ["pack1"]


def test_a_run_fed_in_slices_cuts_the_same_chunks() -> None:
    """[FR-22] [NFR-03] [VV-03] fed a slice at a time, a run cuts the chunks of the whole
    table and gives the same outputs, for per-pack and multi-pack models."""
    from embarjo_helper.runner import ModelRun

    seen: list[tuple[float, float, int]] = []

    def record(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        seen.append((float(chunk.time[0]), float(chunk.time[-1]), len(chunk)))
        start = state.get("n", 0)
        state["n"] = start + len(chunk)
        return Result(outputs={"out": start + chunk["temperature"]})

    def both(chunk: Chunk, state: dict[str, Any], ctx: Context) -> Result:
        al = align(chunk)
        seen.append((float(chunk.time[0]), float(chunk.time[-1]), len(chunk)))
        total = sum(al[p, "temperature"] for p in al.packs)
        return Result(outputs={"out": np.asarray(total, dtype=np.float64)})

    table = synthetic_table({"temperature": "continuous"}, rows=95, packs=("a", "b"), pack_offset=7)
    models = [model("record", record), model("both", both, scope="multi")]
    whole = run_models(table, models, chunk_rows=10)
    assert [o.message for o in whole.outcomes] == [None, None]
    whole_seen, seen[:] = list(seen), []
    for size in (1, 13, 64, 500):
        run = ModelRun(models, table.packs, chunk_rows=10)
        pieces = []
        for a in range(0, len(table), size):
            b = min(a + size, len(table))
            part = Table(
                table.time[a:b], table.lat[a:b], table.lon[a:b],
                {k: v[a:b] for k, v in table.columns.items()},
                table.pack[a:b],  # type: ignore[index]
            )  # fmt: skip
            pieces += run.feed(part)
        pieces += run.close()
        assert [o.message for o in run.result().outcomes] == [None, None]
        assert seen == whole_seen
        seen[:] = []
        spans = [(a, b) for a, b in chunk_spans(table, 10)]
        assert [len(p.table) for p in pieces] == [b - a for a, b in spans]
        for name, want in whole.outputs.items():
            got = np.concatenate([p.outputs[name] for p in pieces])
            np.testing.assert_array_equal(got, want)
