"""A deliberately bad model: never returns, to show the hang limit (FR-25, V-05)."""

import time

from embarjo_helper import Chunk, Context, Result

DESCRIPTOR = {
    "name": "bad_hang",
    "version": "1.0.0",
    "inputs": ["ctd_temperature"],
    "outputs": [{"name": "value", "unit": "°C", "kind": "continuous"}],
    "annotations": [],
    "seed": 0,
}


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    while True:
        time.sleep(1)
