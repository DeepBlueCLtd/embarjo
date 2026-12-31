"""Write a SYNTHETIC monthly climatology as NetCDF, for the verification environment.

    uv run python tools/pyodide/synthetic_netcdf.py <out.nc>
    uv run python tools/pyodide/synthetic_netcdf.py --depth <out.nc>

It samples the service's own synthetic field on its 1° grid over the area of the demo
trips, so that the file a viewer inspects (and can install) agrees with the values the
service serves before any file is installed. Not real data.

With ``--depth`` the file has depth levels as well (time, depth, lat, lon). Its top level
is the surface file's values; below, each value follows a formula of the surface value
and the depth (:func:`at_depth`), and north of 60° N nothing is given below 100 m, as
over a shallow sea. The shape of the file (a coordinate named ``depth`` in metres,
positive down, on unevenly spaced levels) is our guess at what a real file will hold.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from embarjo_service.climatology import SYNTHETIC

#: Cell centres covering every demo trip (synth/src/demo.ts), with room around them.
LAT = np.arange(30.5, 85.0, 1.0)
LON = np.arange(-45.5, 16.0, 1.0)
MONTHS = np.arange(1, 13)
UNITS = {"temperature": "degC", "salinity": "1"}
#: Depth levels of the file with depths, in metres below the surface: unevenly spaced.
DEPTHS = np.array([0.0, 5.0, 10.0, 20.0, 30.0, 50.0, 75.0, 100.0, 150.0, 200.0, 300.0, 500.0])
#: North of this latitude the file with depths holds nothing below SHELF_DEPTH metres.
SHELF_LAT, SHELF_DEPTH = 60.0, 100.0


def at_depth(name: str, surface: np.ndarray, depth: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """The SYNTHETIC value at a depth, from the surface value: temperature falls towards
    4 °C with a 200 m scale, salinity rises by up to 0.3 with a 300 m scale; rounded to
    three decimals. No value below the shelf depth north of the shelf latitude."""
    if name == "temperature":
        v = 4.0 + (surface - 4.0) * np.exp(-depth / 200.0)
    else:
        v = surface + 0.3 * (1.0 - np.exp(-depth / 300.0))
    v = np.floor(v * 1000 + 0.5) / 1000
    return np.where((lat > SHELF_LAT) & (depth > SHELF_DEPTH), np.nan, v)


def dataset_with_depth() -> xr.Dataset:
    month, depth, lat, lon = np.meshgrid(MONTHS.astype(float), DEPTHS, LAT, LON, indexing="ij")
    ds = xr.Dataset(
        {
            name: (
                ("time", "depth", "lat", "lon"),
                at_depth(name, SYNTHETIC.value(name, lat, lon, month), depth, lat).astype(
                    "float32"
                ),
                {"units": unit, "long_name": f"SYNTHETIC monthly mean {name} at depth"},
            )
            for name, unit in UNITS.items()
        },
        coords={
            "time": pd.to_datetime([f"2001-{m:02d}-15" for m in MONTHS]),
            "depth": DEPTHS,
            "lat": LAT,
            "lon": LON,
        },
        attrs={"title": "SYNTHETIC climatology with depth levels for the embarjo verification"},
    )
    ds.lat.attrs["units"] = "degrees_north"
    ds.lon.attrs["units"] = "degrees_east"
    ds.depth.attrs.update({"units": "m", "positive": "down", "axis": "Z"})
    ds.attrs["comment"] = "SYNTHETIC: generated from a formula; not real data"
    return ds


def dataset() -> xr.Dataset:
    month, lat, lon = np.meshgrid(MONTHS.astype(float), LAT, LON, indexing="ij")
    ds = xr.Dataset(
        {
            name: (
                ("time", "lat", "lon"),
                SYNTHETIC.value(name, lat, lon, month).astype("float32"),
                {"units": unit, "long_name": f"SYNTHETIC monthly mean {name}"},
            )
            for name, unit in UNITS.items()
        },
        coords={
            "time": pd.to_datetime([f"2001-{m:02d}-15" for m in MONTHS]),
            "lat": LAT,
            "lon": LON,
        },
        attrs={"title": "SYNTHETIC climatology for the embarjo verification environment"},
    )
    ds.lat.attrs["units"] = "degrees_north"
    ds.lon.attrs["units"] = "degrees_east"
    ds.attrs["comment"] = "SYNTHETIC: generated from a formula; not real data"
    return ds


def main() -> int:
    args = [a for a in sys.argv[1:] if a != "--depth"]
    out = Path(args[0])
    out.parent.mkdir(parents=True, exist_ok=True)
    if "--depth" in sys.argv:
        ds = dataset_with_depth()
        packed = {name: {"zlib": True, "complevel": 5} for name in UNITS}
        ds.to_netcdf(out, engine="netcdf4", encoding=packed)
    else:
        dataset().to_netcdf(out, engine="netcdf4")
    print(f"{out}: {out.stat().st_size} bytes (SYNTHETIC)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
