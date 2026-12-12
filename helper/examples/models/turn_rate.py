"""Turn rate from heading, wrapped at ±180°, plus a categorical manoeuvre (demo model)."""

import numpy as np
from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "turn_rate",
    "version": "1.0.0",
    "inputs": ["nav_heading"],
    "outputs": [
        {"name": "rate", "unit": "°/s", "kind": "continuous"},
        {"name": "manoeuvre", "unit": "", "kind": "categorical"},
    ],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    h = chunk["nav_heading"]
    rate = np.full(len(chunk), np.nan)
    manoeuvre = np.full(len(chunk), None, dtype=object)
    for i in range(len(chunk)):
        v = float(h[i])
        if np.isnan(v):
            continue
        if "last" in state:
            d = (v - state["last"] + 180) % 360 - 180
            rate[i] = d / max(float(chunk.time[i]) - state["last_t"], 1.0)
            manoeuvre[i] = "turning" if abs(rate[i]) > 0.015 else "straight"
        state["last"], state["last_t"] = v, float(chunk.time[i])
    return Result(outputs={"rate": rate, "manoeuvre": manoeuvre})
