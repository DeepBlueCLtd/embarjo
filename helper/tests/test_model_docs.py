"""Model documents (docs/models/): every demo model has one, it follows the template, and
its verification cases hold for the model. The cases' expected values were worked out by
hand from the documents, not recorded from the models."""

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from embarjo_helper import run_models
from embarjo_helper.loader import load_model
from embarjo_helper.runner import Table

DOCS = Path(__file__).resolve().parents[2] / "docs" / "models"
EXAMPLES = Path(__file__).resolve().parents[1] / "examples" / "models"
#: The deliberately bad models are test fixtures, not models to reimplement.
DOCUMENTED = sorted(p.stem for p in EXAMPLES.glob("*.py") if not p.stem.startswith("bad_"))
#: Chunk sizes each case is run at: the import's own, and small enough to split every case.
CHUNK_ROWS = (10_000, 3)


def _headings(path: Path) -> list[str]:
    return re.findall(r"^## (.+)$", path.read_text(encoding="utf-8"), flags=re.M)


def _cases(name: str) -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads((DOCS / "cases" / f"{name}.json").read_text("utf-8"))
    return loaded


def _numbers(values: list[Any]) -> np.ndarray[Any, np.dtype[np.float64]]:
    return np.array([np.nan if v is None else v for v in values], dtype=np.float64)


def _table(case: dict[str, Any], t0: float) -> Table:
    rows = case["rows"]
    columns = {}
    for name, values in rows.items():
        if name in ("time", "lat", "lon", "pack"):
            continue
        text = any(isinstance(v, str) for v in values)
        columns[name] = np.array(values, dtype=object) if text else _numbers(values)
    pack = np.array(rows["pack"], dtype=object) if "pack" in rows else None
    return Table(
        t0 + _numbers(rows["time"]), _numbers(rows["lat"]), _numbers(rows["lon"]), columns, pack
    )


def _bbox(geometry: dict[str, Any]) -> list[float]:
    ring = np.array(geometry["coordinates"][0], dtype=np.float64)
    return [ring[:, 0].min(), ring[:, 1].min(), ring[:, 0].max(), ring[:, 1].max()]


def test_every_demo_model_has_a_document() -> None:
    """[D-17] [V-14] each demo model has a model document and a verification case file."""
    assert DOCUMENTED == ["front_detector", "surface_temp", "turn_rate"]
    for name in DOCUMENTED:
        assert (DOCS / f"{name}.md").is_file(), name
        assert (DOCS / "cases" / f"{name}.json").is_file(), name


@pytest.mark.parametrize("name", DOCUMENTED)
def test_document_follows_the_template_and_names_the_model(name: str) -> None:
    """[D-17] a model document has the template's sections and the model's descriptor."""
    assert _headings(DOCS / f"{name}.md") == _headings(DOCS / "template.md")
    d = load_model(EXAMPLES / f"{name}.py").descriptor
    text = (DOCS / f"{name}.md").read_text(encoding="utf-8")
    assert f"| Name | `{d.name}` |" in text
    assert f"| Version | {d.version} |" in text
    for field in [*d.inputs, *(o.name for o in d.outputs), *d.annotations]:
        assert f"`{field}`" in text, field
    cases = _cases(name)
    assert (cases["model"], cases["version"]) == (d.name, d.version)
    listed = re.findall(r"^\| ([A-Z]{2}-\d{2}) \|", text, flags=re.M)
    assert listed == [c["id"] for c in cases["cases"]]


@pytest.mark.parametrize("chunk_rows", CHUNK_ROWS)
@pytest.mark.parametrize("name", DOCUMENTED)
def test_model_gives_the_documented_answers(name: str, chunk_rows: int) -> None:
    """[D-17] [FR-22] [FR-23] [FR-47] each documented case holds, whatever the chunk size."""
    model = load_model(EXAMPLES / f"{name}.py")
    doc = _cases(name)
    t0 = datetime.fromisoformat(doc["t0"].replace("Z", "+00:00")).timestamp()
    for case in doc["cases"]:
        res = run_models(_table(case, t0), [model], chunk_rows=chunk_rows)
        assert [o.outcome for o in res.outcomes] == ["ok"], case["id"]
        expect = case["expect"]
        for output, values in expect["outputs"].items():
            got = res.outputs[f"{name}__{output}"]
            if any(isinstance(v, str) for v in values):
                assert list(got) == values, f"{case['id']} {output}"
            else:
                np.testing.assert_allclose(
                    got.astype(np.float64),
                    _numbers(values),
                    rtol=0,
                    atol=expect["tolerance"][output],
                    equal_nan=True,
                    err_msg=f"{case['id']} {output}",
                )
        if "annotations" in expect:
            found = sorted(res.annotations, key=lambda a: a.annotation.time_start)
            assert len(found) == len(expect["annotations"]), case["id"]
            for got_a, want in zip(found, expect["annotations"], strict=True):
                a = got_a.annotation
                assert (got_a.model, got_a.version) == (doc["model"], doc["version"])
                assert a.type == want["type"]
                assert a.time_start - t0 == pytest.approx(want["time_start"], abs=1e-6)
                assert a.time_end - t0 == pytest.approx(want["time_end"], abs=1e-6)
                assert a.note == want["note"]
                assert a.geometry is not None
                assert _bbox(a.geometry) == pytest.approx(want["bbox"], abs=1e-9)
