"""Front detector: |change| of surface-equivalent temperature over 300 s above 0.6 °C (demo model).

Tuned to the SYNTHETIC demo trips. Uses only the past (FR-22): a trailing window kept in
state across chunks, so results do not depend on chunk size.
"""

from collections import deque

import numpy as np
from embarjo_helper import Annotation, Chunk, Context, Result

LOOKBACK = 300.0
THRESHOLD = 0.6
HYSTERESIS = 120.0

DESCRIPTOR = {
    "name": "front_detector",
    "version": "1.0.0",
    "inputs": ["surface_temp__temperature"],
    "outputs": [{"name": "gradient", "unit": "°C/min", "kind": "continuous"}],
    "annotations": ["front"],
    "seed": 0,
}


def _close(o: dict) -> Annotation:
    lo_lat, hi_lat = min(o["lat"]), max(o["lat"])
    lo_lon, hi_lon = min(o["lon"]), max(o["lon"])
    ring = [
        [lo_lon, lo_lat],
        [hi_lon, lo_lat],
        [hi_lon, hi_lat],
        [lo_lon, hi_lat],
        [lo_lon, lo_lat],
    ]
    return Annotation(
        time_start=o["start"],
        time_end=o["end"],
        type="front",
        geometry={"type": "Polygon", "coordinates": [ring]},
        note=(
            f"Front: surface-equivalent temperature changed by {o['peak']:.2f} °C "
            f"over {LOOKBACK:.0f} s"
        ),
    )


def process(chunk: Chunk, state: dict, ctx: Context) -> Result:
    window: deque = state.setdefault("window", deque())
    temp = chunk["surface_temp__temperature"]
    gradient = np.full(len(chunk), np.nan)
    found: list[Annotation] = []
    for i in range(len(chunk)):
        t, v = float(chunk.time[i]), float(temp[i])
        if np.isnan(v):
            continue
        while window and window[0][0] < t - LOOKBACK:
            window.popleft()
        d = v - window[0][1] if window else 0.0
        if window:
            gradient[i] = d / max(t - window[0][0], 1.0) * 60
        window.append((t, v))
        open_front = state.get("open")
        if abs(d) > THRESHOLD:
            centre = t - LOOKBACK / 2
            if open_front is None:
                open_front = state["open"] = {
                    "start": centre,
                    "end": centre,
                    "lat": [],
                    "lon": [],
                    "peak": d,
                }
            open_front["end"] = centre
            open_front["lat"].append(float(chunk.lat[i]))
            open_front["lon"].append(float(chunk.lon[i]))
            if abs(d) > abs(open_front["peak"]):
                open_front["peak"] = d
        elif open_front is not None and t - LOOKBACK / 2 - open_front["end"] > HYSTERESIS:
            found.append(_close(open_front))
            state["open"] = None
    return Result(outputs={"gradient": gradient}, annotations=found)


def finish(state: dict, ctx: Context) -> list[Annotation]:
    return [_close(state["open"])] if state.get("open") else []
