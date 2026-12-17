# Reference data

Three kinds of reference data ship with the system and can be replaced by scientists
through the command-line tool: the **parameter mapping** (what each measured column is),
the **climatology** (expected monthly values, for anomalies) and the **basemap** (land
and coastline). This slice covers their formats, validation, versions and how they are
served. How a build uses them is in [import](../import/README.md); how a change marks
datasets stale is in [catalogue](../catalogue/README.md) (CAT-11).

Traces to FR-12, FR-16 to FR-18.

## Parameter mapping

- **REF-01 [Required]** The mapping is a UTF-8 CSV file with the header
  `parameter,display_name,unit,kind,climatology_variable,unit_conversion,definition` and
  one row per measured parameter. `kind` is one of `continuous`, `circular`,
  `categorical`, `text`. `climatology_variable` names a climatology variable to compare
  against (or is empty). `unit_conversion` (or empty) converts the climatology's unit to
  the parameter's. Quoted fields may contain commas; `\r\n` reads as `\n`.
- **REF-02 [Required]** Validation reports `{line, reason}` per bad row (the header is
  line 1; blank lines are skipped but counted). A wrong header is the only error and
  stops validation. A row is refused, with one reason, when: it has the wrong number of
  fields; its `parameter` breaks the naming rule (unchanged by `normaliseName`, API-12);
  the parameter is listed again (the first row wins); `kind` is unknown; a `continuous`
  parameter has no unit (whether a `circular` one needs a unit is **[Open]**, OQ-21);
  the conversion does not match REF-03. Which reason is given when a row has several
  problems is **[Incidental]**.
- **REF-03 [Required]** A unit conversion has the form `a*x+b`: a signed decimal number,
  `*`, the letter `x`, then optionally `+` or `-` and a decimal number, spaces allowed
  between the parts. Whether exponents (`1e3`) and a leading point (`.5`) are allowed is
  **[Open]** (OQ-22). The conversion is validated but not yet applied (OQ-12).
- **REF-04 [Required]** The mapping version is `"map-"` followed by the first 12
  hexadecimal digits of the SHA-256 of the file's text (UTF-8).
- **REF-05 [Required]** `mapping-update` (command line only, JOB-03) with `mapping` (the
  file's text) answers `{ok: false, errors}` and changes nothing if any row is refused,
  otherwise installs it and answers `{ok: true, version}`. Installing a new version
  makes every built dataset stale (CAT-11); nothing is rebuilt by itself.

The default mapping, for the synthetic demo sensors:

| parameter | display_name | unit | kind | climatology_variable | definition |
|---|---|---|---|---|---|
| `ctd_temperature` | Temperature (CTD) | °C | continuous | temperature | In-situ sea water temperature measured by the CTD |
| `ctd_conductivity` | Conductivity (CTD) | mS/cm | continuous | | Electrical conductivity of sea water |
| `ctd_pressure` | Pressure (CTD) | dbar | continuous | | Sea water pressure |
| `nav_heading` | Heading | ° | circular | | Vehicle heading relative to true north |
| `nav_speed` | Speed | m/s | continuous | | Speed over ground |
| `nav_depth` | Depth | m | continuous | | Vehicle depth below the surface |
| `nav_mode` | Mode | | categorical | | Vehicle operating mode |

No row has a unit conversion.

## Climatology

- **REF-06 [Incidental]** Until the scientists' climatology file is installed, a
  synthetic climatology stands in (version `synthetic-clim-1`), with variables
  `temperature` (°C) and `salinity` (unit `1`). For latitude φ, longitude λ and month m
  (1 to 12), on the 1° cell centres φc = ⌊φ⌋ + 0.5 and λc = ⌊λ⌋ + 0.5, with
  s = cos(2π (m − 8) / 12) × (1 if φ ≥ 0 else −1):

  ```text
  temperature = round3(max(−1.8, 28 − 0.3 |φc| + 2.5 s + 0.4 sin(π λc / 60)))
  salinity    = round3(34.5 + 0.6 cos(π φc / 90) + 0.1 s)
  round3(x)   = ⌊1000 x + 0.5⌋ / 1000
  ```

  Any other variable has no value. The month of a time is its UTC calendar month.
- **REF-07 [Required]** `GET /collections/climatology` describes an OGC API EDR
  collection: `id`, `title`, the whole globe as its extent, the 12 month times
  (`2000-MM-15T00:00:00Z`) as its temporal values, `x-uuv-climatology-version`,
  `data_queries` `position`, `area` and `cube`, `parameter_names` (each with its unit
  symbol and title) and `output_formats: ["CoverageJSON"]`.
- **REF-08 [Required]** Queries answer CoverageJSON with one range per requested
  parameter (`parameter-name`, comma-separated; default all; unknown → 400
  `InvalidParameter`):
  - `position?coords=POINT(lon lat)`: a `PointSeries` with axes `x`, `y` and `t`, range
    axis `t`.
  - `area?coords=POLYGON((lon lat, …))`: the polygon's bounding box as for `cube`.
  - `cube?bbox=west,south,east,north`: a `Grid` whose `x` values run from ⌊west⌋ + 0.5 in
    steps of 1 while at most east + 0.5, and `y` likewise from south to north; range
    axes `t`, `y`, `x`, values in that order.
  Malformed `coords` or `bbox` → 400 `InvalidParameter`; more than 500 000 cells
  (columns × rows × months) → 400 `TooLarge`.
- **REF-09 [Required]** `datetime` selects months: absent, all 12; one time, its month;
  an interval `a/b`, the months from a's to b's, wrapping past December, at most 12; an
  open start (`..` or empty) is January and an open end December. A value that is not a
  time → 400 `InvalidParameter`.
- **REF-10 [Required]** `climatology-install` (command line only) with `path` answers
  `{ok: false, reasons}` today for every file: a non-NetCDF name or a missing file says
  so, and a real NetCDF is refused until the scientists' variable list is agreed. The
  synthetic climatology stays in use.

## Basemap

- **REF-11 [Required]** `GET /collections/ne-land/items` and
  `/collections/ne-coastline/items` return the Natural Earth 1:110 m land polygons and
  coastlines (public domain) as one GeoJSON feature collection each, unpaged, with
  coordinates rounded to 4 decimals and properties reduced to `featurecla`. The
  graticule is drawn by the client.

## Fixtures

| File | Operation |
|---|---|
| [parse-mapping.json](fixtures/parse-mapping.json) | `parseMapping(text)`: `parameters` accepted in file order, `errorLines` the lines reported |
| [mapping-version.json](fixtures/mapping-version.json) | `mappingVersion(text)` |
| [climatology.json](fixtures/climatology.json) | `climatologyValue(variable, lat, lon, month)`, null for no value |
| [http.json](fixtures/http.json) | `httpExchange` (as in the [HTTP API](../api/README.md)) |
| [scenarios.json](fixtures/scenarios.json) | `httpScenario` ([conventions](../conventions.md#http-scenarios)) |
