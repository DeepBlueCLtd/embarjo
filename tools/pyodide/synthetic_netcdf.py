"""Write a SYNTHETIC monthly climatology as NetCDF, for the verification environment.

    uv run python tools/pyodide/synthetic_netcdf.py <out.nc>

It samples the service's own synthetic field on its 1° grid over the area of the demo
trips, so that the file a viewer inspects (and can install) agrees with the values the
service serves before any file is installed. Not real data.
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
    out = Path(sys.argv[1])
    out.parent.mkdir(parents=True, exist_ok=True)
    dataset().to_netcdf(out, engine="netcdf4")
    print(f"{out}: {out.stat().st_size} bytes (SYNTHETIC)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
