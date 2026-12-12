"""A deliberately bad model: raises on its third chunk, to show a model fails alone (V-05)."""

import numpy as np
from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "bad_crash",
    "version": "1.0.0",
    "inputs": ["ctd_temperature"],
    "outputs": [{"name": "value", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    state["calls"] = state.get("calls", 0) + 1
    if state["calls"] == 3:
        raise ZeroDivisionError("division by zero (deliberately bad model)")
    return Result(outputs={"value": np.zeros(len(chunk))})
