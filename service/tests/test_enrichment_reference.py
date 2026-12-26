"""The enrichments' Python reference results (SRD V-03) are what NumPy gives today.

``contracts/vectors/enrichments.json`` holds SYNTHETIC golden inputs and expected answers
for the browser enrichments. The client is tested against the file; this test keeps the
file honest, by working it out again with ``tools/reference/enrichments.py``.
"""

from __future__ import annotations

import importlib.util
import json
import math
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]


def alike(a: Any, b: Any, where: str = "") -> None:
    if isinstance(a, dict):
        assert isinstance(b, dict) and list(a) == list(b), where
        for k in a:
            alike(a[k], b[k], f"{where}/{k}")
    elif isinstance(a, list):
        assert isinstance(b, list) and len(a) == len(b), where
        for i, (x, y) in enumerate(zip(a, b, strict=True)):
            alike(x, y, f"{where}[{i}]")
    elif isinstance(a, float) and isinstance(b, int | float):
        # Another platform's maths library may differ in the last bits.
        assert math.isclose(a, b, rel_tol=1e-11, abs_tol=1e-11), (where, a, b)
    else:
        assert a == b, (where, a, b)


def test_the_reference_file_is_what_the_python_script_gives() -> None:
    """[FR-72] [FR-43] the golden inputs and every expected answer, worked out again with
    NumPy, are those the client is tested against."""
    spec = importlib.util.spec_from_file_location(
        "enrichment_reference", ROOT / "tools" / "reference" / "enrichments.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    fresh = json.loads(module.text())
    stored = json.loads((ROOT / "contracts" / "vectors" / "enrichments.json").read_text("utf-8"))
    alike(fresh, stored)
    assert len(stored["time"]) == 600 and stored["columns"]["glitch"][300] > 1e36
    assert stored["descriptive"]["temperature"]["excluded"] > 60
