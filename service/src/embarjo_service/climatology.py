"""SYNTHETIC climatology (FR-12, FR-16, contract §2.8).

A smooth function of latitude, longitude and month on a 1° grid, identical to the mock's
(mock/src/climatology.ts), standing in for the scientists' NetCDF until their variable
list arrives (R-01). Served as an EDR collection by our own code for now; pygeoapi takes
over once a real NetCDF is installed (decision recorded on the PR).
"""

from __future__ import annotations

import numpy as np
import numpy.typing as npt

VARIABLES: dict[str, dict[str, str]] = {
    "temperature": {"unit": "°C", "title": "Sea water temperature (synthetic monthly mean)"},
    "salinity": {"unit": "1", "title": "Practical salinity (synthetic monthly mean)"},
}

F64 = npt.NDArray[np.float64]


def _round(x: F64) -> F64:
    # JS Math.round(x * 1000) / 1000: half rounds up.
    return np.floor(x * 1000 + 0.5) / 1000


def value(variable: str, lat: F64, lon: F64, month: F64) -> F64:
    lat = np.asarray(lat, dtype=np.float64)
    la = np.floor(lat) + 0.5
    lo = np.floor(np.asarray(lon, dtype=np.float64)) + 0.5
    season = np.cos((np.asarray(month, dtype=np.float64) - 8) / 12 * 2 * np.pi) * np.where(
        lat >= 0, 1.0, -1.0
    )
    if variable == "temperature":
        t = 28 - 0.3 * np.abs(la) + 2.5 * season + 0.4 * np.sin(lo * np.pi / 60)
        return _round(np.maximum(-1.8, t))
    if variable == "salinity":
        return _round(34.5 + 0.6 * np.cos(la * np.pi / 90) + 0.1 * season)
    return np.full(np.shape(lat), np.nan)


def months_of(times: F64) -> F64:
    """UTC month (1-12) of each epoch-seconds time."""
    t = np.asarray(np.asarray(times, dtype=np.float64).astype("int64"), dtype="datetime64[s]")
    return (t.astype("datetime64[M]").astype(np.int64) % 12 + 1).astype(np.float64)
