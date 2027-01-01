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
  `parameter,display_name,unit,kind,climatology_variable,definition` and one row per
  measured parameter. `kind` is one of `continuous`, `circular`, `categorical`, `text`.
  `climatology_variable` names a climatology variable to compare against (or is empty);
  the climatology is in the parameter's unit, so there is no unit conversion. Quoted
  fields may contain commas; `\r\n` reads as `\n`.
- **REF-02 [Required]** Validation reports `{line, reason}` per bad row (the header is
  line 1; blank lines are skipped but counted). A wrong header is the only error and
  stops validation. A row is refused, with one reason, when: it has the wrong number of
  fields; its `parameter` breaks the naming rule (unchanged by `normaliseName`, API-12);
  the parameter is listed again (the first row wins); `kind` is unknown; a `continuous`
  or `circular` parameter has no unit. Which reason is given when a row has several
  problems is **[Incidental]**.
- **REF-03** Withdrawn (unit conversion was dropped).
- **REF-04 [Required]** The mapping version is `"map-"` followed by the first 12
  hexadecimal digits of the SHA-256 of the file's text (UTF-8).
- **REF-05 [Required]** `mapping-update` (command line only, JOB-03) with `mapping` (the
  file's text) answers `{ok: false, errors}` and changes nothing if any row is refused
  or the mapping fails REF-15, otherwise installs it and answers `{ok: true, version}`. Installing a new version
  makes every built dataset stale (CAT-11); nothing is rebuilt by itself.
- **REF-17 [Required]** On every start, if the user data folder has no `mapping.csv`,
  the text of the mapping in force is written there for scientists to edit. An existing
  `mapping.csv` is never overwritten. Editing it changes nothing until it is installed
  with `mapping-update` (REF-05).

The default mapping, for the synthetic demo sensor packs (every pack carries these):

| parameter | display_name | unit | kind | climatology_variable | definition |
|---|---|---|---|---|---|
| `temperature` | Temperature | °C | continuous | temperature | In-situ sea water temperature measured by each sensor pack |
| `conductivity` | Conductivity | mS/cm | continuous | | Electrical conductivity of sea water |
| `pressure` | Pressure | dbar | continuous | | Sea water pressure |
| `heading` | Heading | ° | circular | | Vehicle heading relative to true north |
| `speed` | Speed | m/s | continuous | | Speed over ground |
| `depth` | Depth | m | continuous | | Vehicle depth below the surface |
| `mode` | Mode | | categorical | | Vehicle operating mode |

## Climatology

- **REF-06 [Incidental]** Until the scientists' climatology file is installed, a
  synthetic climatology stands in (version `synthetic-clim-2`), with variables
  `temperature` (°C) and `salinity` (unit `1`), and with depth levels (REF-21) at 0, 5,
  10, 20, 30, 50, 75, 100, 150, 200, 300 and 500 m. For latitude φ, longitude λ and
  month m (1 to 12), on the 1° cell centres φc = ⌊φ⌋ + 0.5 and λc = ⌊λ⌋ + 0.5, with
  s = cos(2π (m − 8) / 12) × (1 if φ ≥ 0 else −1), the surface values are:

  ```text
  temperature = round3(max(−1.8, 28 − 0.3 |φc| + 2.5 s + 0.4 sin(π λc / 60)))
  salinity    = round3(34.5 + 0.6 cos(π φc / 90) + 0.1 s)
  round3(x)   = ⌊1000 x + 0.5⌋ / 1000
  ```

  and the values at the level L metres down, from those surface values:

  ```text
  temperature(L) = round3(4 + (temperature − 4) e^(−L / 200))
  salinity(L)    = round3(salinity + 0.3 (1 − e^(−L / 300)))
  ```

  except that where φc > 60 there is no value at a level below 100 m, as over a shallow
  sea. Any other variable has no value. The month of a time is its UTC calendar month.
  The environment that stands in for the service in a browser holds the same field, so
  that it answers in the same shape.
- **REF-07 [Required]** `GET /collections/climatology` describes an OGC API EDR
  collection: `id`, `title`, the whole globe as its extent (and, where the climatology has
  depth levels, its vertical extent, REF-21), the 12 month times
  (`2000-MM-15T00:00:00Z`) as its temporal values, `x-uuv-climatology-version`,
  `data_queries` `position`, `radius`, `area`, `cube` and `trajectory`, in that order, `parameter_names` (each with its unit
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
  - `radius` and `trajectory`: REF-18 and REF-19.
  Malformed `coords` or `bbox` → 400 `InvalidParameter`; more than 500 000 cells
  (columns × rows × months) → 400 `TooLarge`. These are the shapes of a climatology
  without depth levels; one with levels, the synthetic field included, adds a `z` to
  each (REF-22).
- **REF-20 [Required]** A climatology without depth levels is surface only: an installed
  file without them (the synthetic field has levels, REF-06). Its collection describes no vertical
  extent, its answers have no `z` axis, and a query of any type that carries a `z`
  parameter, whatever its value (one level, a range, a list, or nothing), answers 400
  `InvalidParameter`; it is never answered with surface values. A `bbox` that is not
  exactly four numbers, six included, is always malformed (REF-08). The wording of the
  description is **[Incidental]**, save that it says the collection is surface only.
- **REF-21 [Required]** A climatology with depth levels (REF-13) has an ascending list of
  levels, each a depth in metres below the sea surface, positive down; they need not be
  evenly spaced. The **level for a depth** d is found so:

  1. d is missing, or greater than the deepest level: there is no level, and so no value;
  2. otherwise the level nearest d; if two are equally near, the deeper; a depth above
     the shallowest level (a negative one included) therefore takes the shallowest.

  Nothing is worked out between levels. Whether a depth just below the deepest level
  should take that level, and whether values should be interpolated between levels, are
  open (OQ-23).

  The collection lists `extent.vertical`: `interval` `[[shallowest, deepest]]`, `values`
  (every level, ascending) and `vrs`, a sentence saying the values are depths below the
  sea surface in metres, positive down (its wording **[Incidental]**).
- **REF-22 [Required]** On a climatology with depth levels, every query takes `z`:
  - one depth, or several separated by commas: the level for each depth (REF-21),
    without repeats, ascending;
  - `min/max`: the levels from min to max, both included;
  - absent: every level for `cube` and `area`; the shallowest level for `position`,
    `radius` and `trajectory`.

  400 `InvalidParameter` when a part is not a plain decimal number (an empty `z` and the
  repeating form beginning `R` included), a range has min above max or more than two
  parts or holds no level, a depth has no level, or more than one level results for
  `position`, `radius` or `trajectory`. The description lists the levels (its wording
  **[Incidental]**).

  `cube` and `area` answer a `Grid` with a `z` axis between `y` and `t`, range axes `t`,
  `z`, `y`, `x`, values in that order; the 500 000 limit of REF-08 counts columns × rows
  × months × levels. `position` adds a `z` axis holding its one level. `radius` tuples
  are `[x, y, z]` and `trajectory` tuples `[t, x, y, z]`, with coordinates named to
  match, z being the one level. Every value is the file's own at that level, month and
  cell, `null` where the file has none.
- **REF-18 [Required]** `radius?coords=POINT(lon lat)&within=d&within-units=u` answers
  the cells whose centre is at most the distance d from the place. `within` is a plain
  decimal number above zero; `within-units` is `km` (1000 m), `m` or `nmi` (1852 m);
  anything else, or either missing → 400 `InvalidParameter`. Distance is along a great
  circle on a sphere of radius 6 371 008.8 m:

  ```text
  a = sin²((φ2 − φ1) / 2) + cos φ1 · cos φ2 · sin²((λ2 − λ1) / 2)
  distance = 2 · 6 371 008.8 · asin(√min(1, a))
  ```

  A cell is taken when distance ≤ d. Every cell of the grid is a candidate, so a radius
  may cross the 180° meridian or hold a pole. The answer is a `MultiPointSeries`: axis `t`
  (the months, REF-09) and axis `composite` (`dataType: "tuple"`,
  `coordinates: ["x", "y"]`, one `[x, y]` cell centre per cell, south to north and within
  a row west to east); range axes `t`, `composite`, values in that order. No cell is an
  empty answer (shape `[months, 0]`), not an error. More than 500 000 values
  (cells × months) → 400 `TooLarge`. On the synthetic field the cells are the 1° cells
  with centres from −179.5 to 179.5 and −89.5 to 89.5.

  ```mermaid
  flowchart LR
    P["place, distance"] --> C{"each cell centre:<br/>great-circle distance ≤ d?"}
    C -- yes --> K["kept, in row order"]
    C -- no --> D["left out"]
    K --> V["value per month, per cell"]
  ```
- **REF-19 [Required]** `trajectory` answers one value per point of a path, in the order
  given, each the value at that point as for `position` (the cell holding it; never a
  value worked out between points). Two forms, two points or more, every number a plain
  decimal:
  - `coords=LINESTRINGM(lon lat s, …)`: each point carries its time s in seconds since
    1970-01-01T00:00:00Z, from 0 to 4 102 444 800; the point takes the UTC calendar month
    of ⌊s⌋. `datetime` must be absent.
  - `coords=LINESTRING(lon lat, …)`: `datetime` must be one time (not an interval, not
    absent); every point takes its month.

  Anything else → 400 `InvalidParameter`. The answer is a `Trajectory`: axis `composite`
  (`dataType: "tuple"`, `coordinates: ["t", "x", "y"]`), one `[t, x, y]` per point with x
  and y as given and t the point's own time (UTC, to the millisecond when not whole) or,
  for an untimed path, the month's time (`2000-MM-15T00:00:00Z`); range axis `composite`.
- **REF-09 [Required]** `datetime` selects months: absent, all 12; one time, its month;
  an interval `a/b`, the months from a's to b's, wrapping past December, at most 12; an
  open start (`..` or empty) is January and an open end December. A value that is not a
  time → 400 `InvalidParameter`.
- **REF-10 [Required]** `climatology-install` (command line only, JOB-03) with `path`
  (a NetCDF file; a relative path is inside the user data folder) answers
  `{ok: false, reasons}` and changes nothing when the name does not end `.nc` (any
  case), there is no file there, or the file fails REF-13; otherwise it installs the
  file (REF-14) and answers `{ok: true, version, variables}` (the served variable names,
  sorted). Installing a new version makes every built dataset stale (CAT-11); nothing is
  rebuilt by itself.
- **REF-12 [Required]** This collection is the only way models and the build's
  climatology comparison get climatology values; how a build reads it is in
  [models](../models/README.md) (MOD-20, MOD-21).
- **REF-13 [Required]** A climatology file is valid when all of these hold; every
  failure found is listed as a reason:
  - it opens as NetCDF;
  - it has a latitude coordinate (named `lat`, `latitude` or `nav_lat`, any case, or with
    units `degrees_north`) and a longitude coordinate (`lon`, `longitude`, `nav_lon`, or
    units `degrees_east`), one-dimensional, without missing values, latitudes within
    −90 to 90 and longitudes within −180 to 360;
  - after longitudes of 180 or more are moved down by 360 and both axes are sorted, each
    axis is evenly spaced with distinct values (a regular grid);
  - it has a `time` coordinate whose values decode to dates, or an integer `month`
    coordinate, holding the 12 calendar months once each (in any order, any year);
  - every climatology variable the mapping in force names is a numeric variable on
    exactly time (or month) × latitude × longitude, or, in a file with depth levels
    (below), on exactly those and depth, with a `units` attribute equal to the
    unit of each parameter naming it, where spellings in this table count as the same
    unit:

    | Unit | Also written |
    |---|---|
    | `°C` | `degC`, `deg_C`, `deg C`, `degree_C`, `degrees_C`, `degree_Celsius`, `degrees_Celsius`, `Celsius`, `celsius` |
    | `1` | `PSU`, `psu`, `PSS-78`, `pss-78`, `PSS78` |
  - it serves at least one variable, and its served variables hold at most 20 000 000
    values in all **[Open]** (OQ-24).

  A file **has depth levels** when it has a depth coordinate (named `depth`, `deptht`,
  `lev`, `level` or `z`, any case, or with attribute `axis` `Z` or `standard_name`
  `depth`) and at least one numeric variable on exactly time × depth × latitude ×
  longitude, in any order. Then it is valid only if, as well, the depth coordinate is
  one-dimensional, its `units` are metres (`m`, `meter`, `meters`, `metre`, `metres`),
  its attribute `positive` is not `up`, and its values are without missing values, none
  below zero and none repeated; they may be in any order and unevenly spaced. Depths are
  never converted or turned over. In such a file only the variables on all four
  dimensions are served; a mapped variable without the depth dimension is a reason for
  refusal. The names a depth coordinate may go by, and whether a file may mix variables
  with and without depth, are **[Open]** (OQ-23) until a real file is seen.

  Variables with other dimensions are not served. The wording of reasons is
  **[Incidental]**.
- **REF-14 [Required]** The version of an installed file is its name without extension,
  lower-cased with each run of characters other than `a`–`z` and `0`–`9` replaced by one
  `-` (trimmed; `climatology` if nothing is left), then `-` and the first 12 hexadecimal
  digits of the SHA-256 of its bytes. The same bytes under the same name install as the
  same version. The file is copied into the user data folder and served from the next
  request on, without a restart; the previous installed copy is removed. Served values
  are the file's own, at the stored cell centres, ordered as in REF-13 (months 1–12, axes
  ascending, depth levels ascending where the file has them): a lookup takes the nearest cell centre (a position exactly between two
  centres takes the larger coordinate), not-a-number (JSON `null`) where the file has no
  value or the position is more than half a cell beyond the grid. The collection's
  extent is the grid's outer cell edges; its title names the version; each parameter's
  unit symbol is the file's `units` attribute and its title the `long_name` (else
  `standard_name`, else the name). A `cube` or `area` box takes every cell whose centre
  lies within half a cell beyond the box (centre > west − half, ≤ east + half; likewise
  south and north).
- **REF-15 [Required]** A mapping is refused, with the line of the parameter, when a
  `climatology_variable` it names is not served by the climatology in force, or is
  served in a unit that is not the parameter's (REF-13 table).
- **REF-16 [Required]** If the installed file is missing, unreadable, or no longer has
  the content its version names when the service starts, the collection answers every
  request with 503 `ClimatologyUnavailable` (naming the file) and `system-status` lists
  it under `missing_paths` with `kind: climatology` and the version as `owner`. No other
  climatology is served in its place; installing a file again clears it.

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
