# Reference data shipped with the app

- `mapping.csv` — the default parameter mapping (SRD FR-17): measured parameter, display
  name, unit, kind, climatology variable, unit conversion, definition. Scientists edit a
  copy in the user data folder and install it with the helper's command-line tool. The
  parameter names follow the contract's naming rule for the synthetic sensors; they are
  replaced once the real CSV headers are known.
- `ne-land.geojson`, `ne-coastline.geojson` — Natural Earth 1:110m land and coastline
  (public domain, naturalearthdata.com), coordinates rounded to 4 decimals and properties
  reduced to `featurecla`. Served as the `ne-land` and `ne-coastline` collections (SRD
  FR-18, contract §2.7).
