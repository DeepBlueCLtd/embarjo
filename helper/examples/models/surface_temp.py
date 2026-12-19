"""Surface-equivalent temperature: removes the SYNTHETIC demo thermocline (demo model)."""

import numpy as np
from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "surface_temp",
    "version": "1.0.0",
    "inputs": ["temperature", "pressure"],
    "outputs": [{"name": "temperature", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    t = chunk["temperature"]
    p = chunk["pressure"]
    # NaN in, NaN out: missing values are never filled.
    return Result(outputs={"temperature": t + 3 * (1 - np.exp(-p / 1.0094 / 80))})
