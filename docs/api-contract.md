# UUV Display Retrofit — API contract (draft v0.18)

**Status:** Draft, 10 December 2026. Implemented by our own FastAPI service (see decision
record 0001) and by the browser mock backend; one shared contract-test suite runs
against both. **The climatology EDR collection keeps the shape of pygeoapi 0.24's xarray
provider but is served by our own code reading the installed NetCDF with xarray
(decision record 0006, the fallback decision record 0001 allowed for); all other paths are
our own implementation too.** The
contract describes behaviour, not implementation. Any change is a versioned change to
this document. Requirement IDs refer to `docs/srd.md` v1.1.
**Base URL:** `http://127.0.0.1:8743/` (fixed origin). All responses JSON unless stated.
**API version:** reported in the landing page as `x-uuv-api-version: 0.18`.

Items marked **[vendor]** are our extensions beyond the OGC standards; everything else
is standard OGC API behaviour. Items marked **[verify]** are details to confirm in the
first contract tests.

---

## 1. Common resources

| Path | Purpose |
|---|---|
| `GET /` | Landing page; links; `x-uuv-api-version`; `x-uuv-verification` **[vendor]** (§9) |
| `GET /conformance` | Declared conformance classes (the Filter Builder reads this, §6) |
| `GET /openapi` | OpenAPI document |
| `GET /collections` | All collections below |
| `GET /collections/{id}/queryables` | Filterable properties with type and unit (§3) |

Errors use the OGC exception shape `{ "code": "...", "description": "..." }`. An
unsupported CQL2 operator returns **400** naming the operator.

**Local-request guard (NFR-11):** requests whose `Host` is not `127.0.0.1:8743` are
rejected with **421**; state-changing requests (POST, PUT, DELETE) that carry an
`Origin` other than `http://127.0.0.1:8743` are rejected with **403**. Requests without
an `Origin` header (the command-line tool) are accepted.

---

## 2. Collections (OGC API – Features unless stated)

### 2.1 `datasets` — the catalogue
One feature per imported trip; geometry = track bounding box (or null before the first
build completes).

| Property | Type | Notes |
|---|---|---|
| `id` | string | Derived from the sorted set of source file hashes (FR-03) |
| `label` | string | Analyst-given trip label, editable |
| `source_folder` | string | Folder the trip was imported from (file names do not identify the trip) |
| `sources_present` | boolean | False if a source file is missing or changed (FR-07) |
| `files` | array | Per sensor pack, in pack id order: `{pack, files: [{name, hash, rows}]}`, files in time order |
| `quarantined` | array | File name, line number and reason per quarantined row (FR-06); dropped exact repeats listed separately |
| `time_start`, `time_end` | timestamp (UTC) | Earliest start and latest end over all packs |
| `packs` | array | Per pack, in id order: `id`, `time_start`, `time_end`, `rows` |
| `status` | enum | `building` · `ready` · `partial` · `failed` · `deleted_annotations_retained`. While a rebuild runs, `status` is that of the previous version |
| `stale` | boolean | Independent of `status` (FR-11) |
| `job` | string or null | Id of a running or queued job for this dataset |
| `build_kind` | enum or null | `import` · `rebuild` · `cold-start`, while `job` is set |
| `pending_resolution` | boolean | True while a build with model failures awaits keep/discard (FR-10) |
| `models` | array | Per model: name, version, code hash, outcome (`ok` · `failed` · `skipped`) |
| `variants` | array | Run variants: `id`, `label`, `start_time`, window, `created` (FR-28) |
| `format_version` | string | Dataset file format version (OPS-04) |
| `climatology_version`, `mapping_version` | string | Reference data used |
| `size_bytes` | integer | Disk usage |

Read-only through Features; changed only through processes (§4).

### 2.2 `observations` — raw rows
One feature per **sensor pack reading** (FR-05, decision record 0007): rows are unique by
(`pack`, `time`) and ordered by time, then pack id. Geometry: Point (WGS84 lon/lat), the
pack's own position. Feature id `{dataset}:{pack}:{time}`.

- Properties: `dataset`, `time` (UTC), `pack`, then one property per parameter.
- Packs are selected by CQL2 on `pack` (e.g. `pack IN ('pack1','pack2')`); without one,
  all packs are returned. Rows of different packs are never joined by the service.
- A pack is identified by the lower-cased file-name prefix before the sequence number
  (`PACK1_0001.csv` → `pack1`), assumed until real files arrive.
- **Property naming rule:**
  - Measured: `{column}`, the CSV column name converted to lower case, with letters
    transliterated to plain ASCII (accents removed, `ß`→`ss` and similar), then any run
    of non-alphanumeric characters replaced by a single underscore. Example:
    `Température` → `temperature`. Every pack shares the same names.
  - Derived: `{model}__{output}` (double underscore), same normalisation.
  - Display names, units and kinds come from the **mapping file** and are published
    through queryables, never inferred from the name.
  - A collision after normalisation is an import error naming both columns
    (`ParameterNameClash`, 400 at preview and import).
- Query parameters: `datetime` (interval, required in practice), `dataset` (required),
  `variant` (optional run variant id; default the full run), `properties` (column
  selection), `limit` (≤ 200 000, counted across packs), `offset`, `sortby=time` (then
  `pack`; `sortby=time,pack` is accepted).
- **Filtering:** `POST /collections/observations/items` with a CQL2-JSON body
  (`filter-lang=cql2-json`) **[verify content type]**; GET with CQL2-text `filter=` is
  accepted for debugging only. Logic is SQL three-valued: a comparison with a missing
  value is unknown, `not` keeps unknown unknown, and only true rows match. `and` and `or`
  need at least two arguments, and `<`, `<=`, `>`, `>=` and `between` apply to numbers and
  times only, never text; otherwise 400 `InvalidFilter`.
- **Formats:** `f=json` (GeoJSON, slow above ~50k rows); **`f=arrow` [vendor]**
  (Apache Arrow IPC, columnar, the client's default; columns `time`, `pack`, `lon`,
  `lat`, then the parameters).
- The server serialises queries: the client sends one at a time.

### 2.3 `observations-10s`, `-1m`, `-10m`, `-1h` — overview levels [vendor semantics]
Same query parameters (including `variant`) and formats as §2.2. Built **per pack**: one
feature per pack per time bucket, ordered by bucket start then pack id; feature id
`{dataset}:{pack}:{seconds}:{bucket_start}`. Levels cover measured and derived
parameters (built after models run).

- Properties: `dataset`, `bucket_start`, `pack`, `bucket_seconds`, `n` (rows in bucket), and per
  parameter, by kind (AR-05):
  - continuous: `{name}_min`, `{name}_max`, `{name}_mean`;
  - circular: `{name}_cmean` (circular mean), `{name}_cspread` (circular spread);
  - categorical: `{name}_mode`, `{name}_counts` (value → count).
- Geometry: Point at the pack's mean position in the bucket.
- **Filter semantics:** a predicate on parameter `p` is evaluated against the bucket's
  envelope (continuous: `p_min`…`p_max`; categorical: the values present). A bucket is
  kept if any value in it **could** satisfy the predicate, so results **over-include**.
  An area (`s_intersects`) keeps every bucket: a bucket stores only its mean position,
  and its rows may lie anywhere. On rows, the edge of a box or polygon is inside it and
  a polygon's holes are left out.
  Responses carry `"x-uuv-filter-mode": "bucket"`.
- **`raw-filter=true` [vendor]:** filter raw rows first, then aggregate. Exact, only for
  windows ≤ 31 days (else 400); an open or absent end of the window is the trip's own
  first or last row, so the whole of a shorter trip may be filtered. Responses carry
  `"x-uuv-filter-mode": "exact"`.

### 2.4 `annotations` — manual and model annotations (Features Part 4 transactions)

| Property | Type | Notes |
|---|---|---|
| `id` | string | |
| `dataset_key` | array of string | Source file hashes, so annotations survive dataset deletion |
| `orphaned` | boolean | True when no dataset contains all hashes in `dataset_key` (FR-03) |
| `variant` | string or null | Model annotations from a run variant |
| `time_start`, `time_end` | timestamp or null | Temporal extent (optional) |
| geometry | GeoJSON or null | Spatial extent (optional) |
| `note` | string | Free text |
| `tags` | array of string | Manual annotations only |
| `source` | enum | `manual` · `model` |
| `model`, `model_version` | string | Model annotations only |
| `pack` | string or null | The sensor pack of a per-pack model's annotation; null for manual and multi-pack model annotations |
| `created`, `modified` | timestamp | |

- `POST /collections/annotations/items`, `PUT …/items/{id}`, `DELETE …/items/{id}`:
  manual annotations only; model annotations return 403.
- Formats: `f=json` (GeoJSON export), `f=csv` (one row per annotation). The CSV columns
  are `id, source, model, model_version, pack, time_start, time_end, bbox_west,
  bbox_south, bbox_east, bbox_north, geometry_wkt, tags, note, dataset_key, created,
  modified`. `geometry_wkt` is the whole area as well-known text (`POLYGON ((lon lat,
  …))`, `POINT (lon lat)`, `LINESTRING (lon lat, …)`), empty when there is none; the
  `bbox_` columns are the box around it. Numbers are written in their shortest form,
  without an exponent and without a decimal point when whole (FR-77).
- Filters: CQL2 incl. temporal functions on `time_start`/`time_end`.

### 2.5 `tags` — tag vocabulary
One feature (null geometry) per distinct manual tag, with `usage_count`. Read-only;
rename and merge go through processes (§4). Matching is case-insensitive.

### 2.6 `models` — the model registry [vendor collection]
One feature (null geometry) per registered model version: `name`, `version`, `path`
(relative to the user data folder where possible), `code_hash` (script plus imported
local modules plus helper library version), `hash_matches` (false if any of these changed
since registration), `inputs`, `outputs` (with units), `annotations`, `seed`, `scope` (`pack`: run once per
pack; `multi`: sees every pack and its outputs follow the first pack in id order),
`state`
(`active` · `disabled` · `superseded`), `registered`. Read-only; changed through
processes (§4).

### 2.7 Basemap: `ne-coastline`, `ne-land`
Natural Earth, served as static GeoJSON features (no GDAL). The graticule is generated
client-side.

### 2.8 `climatology` — OGC API – EDR (our own code, decision record 0006)
- `GET /collections/climatology` lists parameters, units, the grid's extent, the monthly
  time axis and `x-uuv-climatology-version` **[vendor]**.
- Queries: `position`, `radius`, `area`, `cube`, `trajectory` (CoverageJSON). Time is
  month-of-year. Cells are those of the installed grid (the synthetic field's 1° grid
  until one is installed); a cell with no value (land) is `null`. Values are never
  interpolated: a place takes the value of the cell that holds it.

  | Query | Parameters | Answer |
  |---|---|---|
  | `position` | `coords=POINT(lon lat)` | `PointSeries`: the months at the place |
  | `radius` | `coords=POINT(lon lat)`, `within` (above zero), `within-units` (`km`, `m` or `nmi`) | `MultiPointSeries`: the cells whose centre is at most that far from the place along a great circle (sphere of radius 6 371 008.8 m), as `[x, y]` tuples south to north then west to east; values by month, then cell. It crosses the 180° meridian and the poles |
  | `area` | `coords=POLYGON((lon lat, …))` | `Grid`: the cells of the polygon's bounding box |
  | `cube` | `bbox=west,south,east,north` | `Grid`: the cells of the box |
  | `trajectory` | `coords=LINESTRINGM(lon lat seconds, …)`, each point with its time in epoch seconds (1970 to 2100), and no `datetime`; or `coords=LINESTRING(lon lat, …)` with `datetime` as one time | `Trajectory`: one value per point, as `[t, x, y]` tuples in the order given. A timed point takes its own UTC month and `t` is its time; an untimed path takes the one month and `t` is that month's time. Two points or more; nothing is worked out between points |

  `parameter-name` (default all) and, except as said for `trajectory`, `datetime`
  (default all 12 months) apply to each. A malformed or missing parameter is 400
  `InvalidParameter`; more than 500 000 values per parameter is 400 `TooLarge`.
- **Depth levels.** A climatology may have depth levels: metres below the sea surface,
  positive down, unevenly spaced if the file is. The synthetic field has twelve, from
  the surface to 500 m, so that the shape is exercised before a real file arrives, and
  the mock holds the same field. The tables above give the answers of a climatology
  without levels; with levels each gains a `z`, as said here. The collection then lists
  them under `extent.vertical` (`interval`, `values`, and `vrs` saying how to read them),
  and every query takes the EDR parameter `z`:

  | `z` | Levels answered |
  |---|---|
  | one depth (`z=65`) or a list (`z=0,10,65`) | for each depth, the nearest level; a depth exactly between two levels takes the deeper, and a depth above the shallowest level takes the shallowest |
  | a range (`z=10/100`) | the levels from the first depth to the second, both included |
  | left out | `cube` and `area`: every level. `position`, `radius` and `trajectory`: the shallowest level |

  `cube` and `area` answer a `Grid` with a `z` axis, values by month, then level, then
  south to north, then west to east; the 500 000 limit counts levels too. `position`,
  `radius` and `trajectory` answer one level only, and name it: a `z` axis of one value
  for `position`, and a `z` as the last member of each tuple for the other two
  (`[x, y, z]`, `[t, x, y, z]`). A depth below the deepest level, a range holding no
  level, a malformed `z` (the repeating form `R…` included) or more than one level for a
  query that takes one is 400 `InvalidParameter`, and the description lists the levels.
  A depth is never answered with another level's values without the answer saying so.
- **Surface only.** A climatology without depth levels (an installed file without them)
  describes no vertical extent and answers no `z` axis. There a query of any type that
  carries `z`, in any form, is 400 `InvalidParameter` with a description saying the
  collection is surface only. A `bbox` of six numbers is always refused, as any other
  malformed box. The mock serves only the synthetic field, so it always has levels.
- Models and the ingest-time comparison read the same collection through `cube`, once
  per build (FR-27): one request for each month and, where it has levels, each level,
  so that no answer passes the limit however many levels there are. The comparison takes for
  each reading the level nearest the reading's own depth (its `depth` parameter, in
  metres), by the rule above; a reading below the deepest level, or with no depth, has
  no climatology value (FR-67).
- Reloaded after `climatology-install` without restarting the service (FR-16).
- `503 ClimatologyUnavailable` when the installed file is missing, unreadable or changed
  since it was installed; no other field is served in its place. `system-status` lists
  it under `missing_paths` (`kind: climatology`).

---

## 3. Queryables

`GET /collections/{id}/queryables` returns JSON Schema properties. Each parameter
carries **[vendor]** keywords, filled from the mapping file:

```json
"temperature": {
  "type": "number",
  "title": "Temperature",
  "x-uuv-unit": "°C",
  "x-uuv-kind": "continuous",
  "x-uuv-group": "measured"
}
```

Observation collections also list `pack` (`"type": "string"`, title "Sensor pack") with
an `enum` of the dataset's pack ids in id order.

`x-uuv-kind` ∈ `continuous` · `categorical` · `circular` · `text`. Derived parameters
add `x-uuv-group: "derived"`, `x-uuv-model`, `x-uuv-model-version`.

---

## 4. Processes (OGC API – Processes style; async via our job layer)

**Callers:** the analyst client calls the analyst processes. Model registry and
reference-data processes are called **only by the helper library's command-line tool**,
never by the analyst client (FR-20).

| Process | Caller | Mode | Inputs | Result |
|---|---|---|---|---|
| `fs-list` | client | sync | `path` (or none: configured roots and recent folders) | Folders and files at path, its `parent`, plus `roots`, `drives` (the PC's filesystem roots) and `recent`. Any folder on the PC may be listed; an unreadable one gives 403 `NotReadable` |
| `trip-preview` | client | sync | `folder` | A quick look: only the first and last timed line of each file is read. `packs`: per pack in id order its `id`, files in order, `time_start`, `time_end` and `estimated_rows` (each file's span at the 1 Hz recorder interval); `boundaries`: gaps and overlaps in seconds between one file's last time and the next file's first; estimated size, free disk space, `low_disk_warning` (free space after the import would be under 2 GB), Quarantined rows and exact repeats are not reported here: the import finds them (§2.1 `quarantined`, `dropped_repeats`). Any number of packs. 400 `PackColumnsDiffer` (packs without the same columns, naming both packs and the columns) `ParameterNameClash`, or `NotUtf8` (a file whose header line is not UTF-8 text or holds U+FFFD, naming the file); `trip-import` refuses the same folders. A data line that is not UTF-8 is quarantined by the import, never read with changed characters. **Already imported:** after those refusals the files are hashed, and if the file set is a dataset whose status is not `deleted_annotations_retained`, the response is only `{folder, existing_dataset: {id, status}}`: no row is read and every other field is left out. Otherwise (a new file set, or a deleted dataset) the quick look is returned and `existing_dataset` is null or the deleted dataset |
| `trip-import` | client | async | `folder`, `label`, `on_existing` (`open` · `rebuild`) | Dataset id |
| `dataset-rebuild` | client | async | `dataset` | Dataset id |
| `build-resolve` | client | sync | `dataset`, `choice` (`keep` · `discard`) | New status |
| `dataset-delete` | client | sync | `dataset` | Status `deleted_annotations_retained` |
| `dataset-relabel` | client | sync | `dataset`, `label` | — |
| `cold-start-run` | client | async | `dataset`, `start_time`, window, `label` | Variant id |
| `variant-delete` | client | sync | `dataset`, `variant` | — |
| `tags-rename` | client | sync | `from`, `to` | Updated counts |
| `tags-merge` | client | sync | `from[]`, `to` | Updated counts |
| `system-status` | client | sync | — | Server up, running job and progress, queued jobs, recent model failures, disk space, `missing_paths` (registered scripts, trip folders and the installed climatology whose paths no longer exist, FR-15) |
| `model-register` | command line | sync | `path`, descriptor | Registry entry, or a list of failed checks; affected datasets marked stale |
| `model-disable` · `model-enable` · `model-remove` | command line | sync | `name` | Registry state; affected datasets marked stale |
| `model-revert` | command line | sync | `name`, `version` | Registry state; affected datasets marked stale |
| `climatology-install` | command line | sync | `path` (a NetCDF; relative paths are in the user data folder) | `{ok: true, version, variables}`, or `{ok: false, reasons}`; datasets marked stale |
| `mapping-update` | command line | sync | `mapping` (the file's text) | `{ok: true, version}`, or `{ok: false, errors: [{line, reason}]}` (including climatology variables not served, or in another unit); datasets marked stale |

- Async jobs: `POST /processes/{id}/execution` with `Prefer: respond-async` → `201` and
  `Location: /jobs/{jobId}`.
- `GET /jobs/{jobId}`: `status` (`accepted` · `queued` · `running` · `successful` ·
  `failed` · `dismissed`) and `progress` (0–100) with a `message`.
- `DELETE /jobs/{jobId}`: **cancels** a running or queued job; the previous dataset
  version stays intact.
- **One build at a time:** a further import, rebuild or cold start is accepted with
  status `queued`. A queued build of a dataset with `pending_resolution` true waits for
  `build-resolve`; other queued builds proceed.
- A build in which models failed ends with the dataset's `pending_resolution` true; the
  client asks the analyst and calls `build-resolve`.
- A build that needs a model whose `hash_matches` is false fails with a message naming
  the model (FR-19).
- A rebuild of a dataset whose `sources_present` is false is refused, naming the missing
  or changed files (FR-07).
- If free disk space falls below the configured threshold during a job, the job ends
  `failed` with a disk-space message and its partial files are removed.
- An import whose quarantined rows exceed the threshold (FR-06) ends `failed`, with the
  quarantine list in the job message.

---

## 5. Conformance declared

- OGC API – Features: Core, GeoJSON, Queryables, Filter (Part 3), Create/Replace/Delete
  (Part 4, `annotations` only).
- CQL2: Basic, Advanced Comparison, Basic Spatial Functions (+ spatial literals),
  Property–Property, Arithmetic, Temporal Functions (`annotations` only), CQL2-JSON
  (CQL2-text for debugging).
- OGC API – EDR: Core, CoverageJSON (`climatology`).
- OGC API – Processes: Core, JSON, Job list, Dismiss, async execution.

Not declared: case/accent-insensitive comparison, array functions, functions.

---

## 6. Rules for clients and the mock

1. The client offers only what `/conformance` and queryables declare.
2. The client sends one data query at a time.
3. The client uses raw `observations` if the window holds at most 200 000 rows counted
   across the packs requested, otherwise the finest overview level whose bucket count
   across those packs is at most 200 000.
4. The mock implements every path, parameter, header and status code above, including
   queued jobs, `build-resolve`, run variants, quarantine, 400 naming operators, bucket
   filter mode and async progress. Its data is synthetic demo trips, labelled as
   synthetic. Mock-only instrumentation for the stakeholder view (holding a job between
   stages) is documented in the mock's README and is not part of this contract.
5. JavaScript models in the mock use the same descriptor and chunk interface as the
   Python models; Pyodide replaces them later without contract changes.

## 7. Changes

- **v0.4** (10 December 2026): `system-status` gains `missing_paths` (FR-15).
- **v0.5** (17 December 2026), the owner's answers to the specification's open
  questions: three-valued filter logic; `and`/`or` arity and no ordering on text
  (`InvalidFilter`); 31-day exact-filter limit confirmed; naming rule transliterates
  accented letters; `trip-preview` and `trip-import` refuse more than two sensors
  (`TooManySensors`) and name clashes (`ParameterNameClash`); `low_disk_warning` when
  under 2 GB would be left; quarantined rows never fail an import; the mapping file loses
  its `unit_conversion` column; registry changes mark only affected datasets stale; a tag
  rename or merge into another case of an existing tag keeps the existing spelling.

- **v0.6** (18 December 2026): the trip picker browses anywhere on the PC, as FR-01
  says (owner's choice): `fs-list`, `trip-preview` and `trip-import` no longer refuse a
  folder outside the configured data folders (`OutsideDataRoots` withdrawn); `fs-list`
  gains `drives` and gives a `parent` up to the filesystem root; a folder the service
  cannot read gives 403 `NotReadable`.

- **v0.7** (19 December 2026): `climatology-install` installs a validated NetCDF instead
  of always refusing (FR-16); the EDR collection serves the installed grid, with `null`
  for cells without a value, and answers `503 ClimatologyUnavailable` if the installed
  file goes missing; `system-status` lists a missing installed climatology;
  `mapping-update` also rejects a mapping naming a climatology variable that is not
  served or is in another unit (FR-17).

- **v0.8** (19 December 2026, implemented). Decision record 0007, one row per sensor pack (SRD v1.1):
  - **Naming rule (§2.2):** measured parameters lose the sensor prefix: `{column}`
    (normalised as today, e.g. `temperature`); all packs share them. Derived
    `{model}__{output}` is unchanged. Queryables drop `x-uuv-sensor`.
  - **`observations` (§2.2):** one feature per pack reading, geometry the pack's own
    position; properties gain `pack`; rows are unique by (`pack`, `time`); `limit`
    (≤ 200 000) counts across packs; `sortby=time` then `pack`. Packs are selected by
    CQL2 on `pack` (e.g. `pack IN ('A','B')`); without one, all packs are returned. Rows
    of different packs are never joined by the service (a later `align=` option is
    foreseen).
  - **Overview levels (§2.3):** built per pack: one feature per pack per bucket, with
    `pack`; geometry the pack's mean position in the bucket.
  - **Catalogue (§2.1):** `files` are per pack; `sensors` is replaced by `packs` (per
    pack: `id`, `time_start`, `time_end`, `rows`); `time_start`/`time_end` are the
    earliest start and latest end over all packs. The pairing offset goes.
  - **Queryables (§3):** `pack` is a string queryable whose `enum` lists the dataset's
    pack ids.
  - **Models (§2.5):** gain `scope` (`pack` · `multi`); a multi-pack model's outputs follow
    the first pack in id order.
  - **Processes (§4):** `trip-preview` reports packs found, files per pack and spans per
    pack; any number of packs is accepted (`TooManySensors` withdrawn); a folder whose
    packs do not share the same columns is refused (`PackColumnsDiffer`). A pack is
    identified by the file-name prefix before the sequence number (assumed until real
    files arrive).
  - **Client rules (§6 rule 3):** raw rows if the window holds at most 200 000 rows across
    the packs requested, otherwise the finest level whose bucket count across those packs
    is at most 200 000.
  - **Annotations (§2.4):** gain `pack` (a per-pack model's annotations carry their pack;
    manual and multi-pack model annotations carry null). Arrow columns put `pack` right
    after `time` / `bucket_start`. Dataset files move to format version 2, so existing
    datasets are rebuilt (never migrated).

- **v0.9** (19 December 2026). Decision record 0008: the **verification extension**
  (§9, all **[vendor]**): trace events at `GET /_trace` and read-only inspect routes
  under `/_inspect/`, present only when the service is started with it. The landing page
  gains `x-uuv-verification`. Nothing else changes, and a backend started without the
  extension differs from v0.8 only in that landing-page field.

- **v0.11** (21 December 2026). `trip-preview` answers a file set that is already
  imported (and not deleted) from its file hashes alone, with only `folder` and
  `existing_dataset`; the whole preview is no longer computed for it. Clients tell the
  two answers apart by whether `packs` is present. (v0.10 was not issued.)

- **v0.12** (21 December 2026): `trip-preview` becomes a quick look, so that previewing a
  long trip no longer costs as much as importing it (owner's request). It reads only the
  first and last timed line of each file. Per pack, `rows` is replaced by
  `estimated_rows`; `boundaries` come from file end and start times only and lose
  `exact_repeats` (an overlap's `seconds` is now a time, not a count of rows);
  `dropped_repeats` and `quarantined` are removed from the preview. The import still
  finds, records and reports them. The v0.11 short answer for a file set already
  imported is unchanged. SRD FR-02 and FR-06 are reworded to match.

## 8. Open points

- `[verify]` items are confirmed by the first contract tests.

## 9. Verification extension [vendor]

For verifying the system with synthetic data (SRD FR-58, decision record 0008). The
analyst client never uses it.

**Off unless started with it.** The service serves this section only when started with
`EMBARJO_VERIFICATION=1`; the mock, when created with `verification: true`. The landing
page reports `x-uuv-verification: true` or `false`. When off, every path below is an
unknown path (404 `NotFound`) and nothing is recorded. The local-request guard (§1)
stands in front of every path here and is the only protection: **the extension must
never be enabled on a backend that holds real data and can be reached from a network.**

### 9.1 `GET /_trace` — trace events

Returns `{ "events": [...], "next": n, "dropped": n }`, oldest first.

| Parameter | Meaning | Default | Range (else 400 `InvalidParameter`) |
|---|---|---|---|
| `since` | Events with a greater `seq` | 0 | whole number ≥ 0 |
| `limit` | Most events returned | 1000 | 1–1000 |
| `wait` | Seconds to wait for a first event when there is none | 0 | 0–25 |

- `seq` starts at 1 when the backend starts and rises by 1. `next` is the last `seq`
  returned (or `since` if none): pass it as the next `since`.
- The newest 5000 events are kept. `dropped` counts events after `since` that are gone.
- A `since` beyond the newest `seq` counts as 0 (the reader last read an earlier run).
- With `wait`, a read with nothing to return answers as soon as an event is recorded.

Every event has `seq`, `time` (UTC), `source` (`service` · `worker`) and `kind`. Readers
ignore kinds and fields they do not know. Events are summaries: sizes, counts and
statistics, never result sets.

### 9.2 Event kinds

| Kind | Source | When | Fields |
|---|---|---|---|
| `http` | service | Each request, once answered; the guard's refusals included; this section's own paths excluded | `method`, `path`, `query`, `ms`; `request`: `headers` (those present of `host`, `origin`, `accept`, `content-type`, `prefer`), `bytes`, `body`; `response`: `status`, `headers` (`content-type`, `location`, `x-uuv-filter-mode`), `bytes`, `body`. A `body` is the text when it is JSON or text of at most 16 384 bytes, else `null` |
| `job` | service | Each job state change and progress report | `job`, `process`, `dataset`, `status`, `progress`, `message`, `stage` (or `null`), `queue_position` (place among jobs not yet started, from 1; 0 once started) |
| `pipe` | service | Each line between the service and a build worker | `direction` (`to-worker` · `from-worker`), `line` |

`pipe` lines:

- `to-worker`: the job handed over: `kind` (`build` · `variant` · `trial`), `folder`,
  `out`, `models` (names, in run order), `exclude`, `climatology_version`.
- `from-worker`: `{progress, message, stage}` per stage; an import reports `read`,
  `packs`, `models`, `climatology`, `levels`, `store`, in that order.
- **Service only** (the mock builds in-process and has no such lines): `{beat, phase}`
  around each model call, and the final `{result: {outcomes, annotations, packs,
  quarantined}}` (counts) or `{error}`.

**Service only**, source `worker`, what a build read, computed and wrote:

| Kind | Fields |
|---|---|
| `file` | `pack`, `name`, `sha256`, `rows` |
| `quarantine` | `rows`, `dropped_repeats`, `first` (at most 20 entries) |
| `packs` | `packs` (id, time span, rows), `rows` |
| `model-chunk` | `model`, `rows`, `time_start`, `time_end`, `inputs`, `outputs` (per column `{n, nan, min, max}` or `{n, distinct}`), `annotations` |
| `climatology` | `version`, `url` |
| `levels` | `levels`: per level `seconds`, `buckets` |
| `stored` | `path`, `bytes`, `rows` |

### 9.3 Inspect routes (read-only)

Files are addressed by `root` and a `path` inside it. No route reaches outside a root:
unknown root → 404 `NoSuchRoot`; a path leaving its root → 400 `OutsideRoot`; a missing
path → 404 `NoSuchFile` (checked in that order).

| Route | Answer |
|---|---|
| `GET /_inspect/files` | `{roots: [{id, label, path}]}`: `user` (the user data folder), `trips-1`… (configured trip folders), then `dataset-{id}` per catalogued trip (its source folder) |
| `GET /_inspect/files?root=&path=` | `{root, path, entries: [{name, path, kind, size}]}`, folders first, then by name; `size` in bytes, `null` for a folder. A file → 400 `NotAFolder` |
| `GET /_inspect/file?root=&path=&offset=&limit=` | Part of a UTF-8 text file: `{root, path, size, sha256, offset, length, text, eof}`. `offset` and `limit` are bytes (`limit` default 65 536, at most 1 048 576); only whole characters are returned, so `offset` and `length` say what was. Folder → 400 `NotAFile`; not text → 400 `NotText` |
| `POST /_inspect/sql` | Body `{root, path, sql, limit?}`: one statement on an SQLite file opened read-only → `{columns, rows, truncated}`; `limit` default and at most 1000; a binary value is `{"bytes": n}`. Not SQLite → 400 `NotSqlite`; a failing, changing, multiple or over-long (5 s) statement → 400 `InvalidSql` |
| `GET /_inspect/netcdf?root=&path=` | `{root, path, size, dimensions, variables: [{name, dimensions, shape, dtype, attributes}], attributes}`. Not NetCDF → 400 `NotNetcdf` |
| `…&variable=&index=dim:i,…` | Adds `slice`: `{variable, index, dimensions, shape, coordinates, values}`; at most 2 remaining dimensions and 100 000 cells, else 400 `SliceTooLarge`; unknown variable → 404 `NoSuchVariable` |

A backend serves the files it has. The mock holds trip files and the mapping file as
text and no SQLite or NetCDF file, so there `sql` and `netcdf` can answer only
`NoSuchFile`, `NotSqlite` or `NotNetcdf`.

- **v0.13** (25 December 2026, owner's decision): the annotation CSV export gains two
  columns, `pack` after `model_version` and `geometry_wkt` after `bbox_north`, so that it
  carries everything the GeoJSON export does (FR-77). Bounding-box numbers are written
  without a decimal point when whole (`48`, not `48.0`), the same on every backend.
- **v0.14** (26 December 2026, owner's choice): the climatology collection answers two
  more EDR query types, `radius` and `trajectory` (§2.8), and lists them in
  `data_queries`. Nothing in the analyst client uses them yet. The details of each (the
  units accepted, great-circle distance to cell centres, one value per point with no
  interpolation, an untimed path needing one month) are proposals awaiting sign-off.
- **v0.15** (27 December 2026, proposed, awaiting sign-off): text that is not UTF-8 is
  reported instead of being read with changed characters (FR-69). `trip-preview` and
  `trip-import` refuse a folder in which a file's header line is not UTF-8, or holds the
  replacement character U+FFFD, with 400 `NotUtf8` naming the file; a build of such a
  folder fails with the same message. A data line of that kind is quarantined with the
  reason "line is not UTF-8 text" and the import carries on.
- **v0.16** (31 December 2026, owner's choice): a climatology query that carries `z` is
  refused with 400 `InvalidParameter` instead of being answered with surface values as
  though the depth had been applied (§2.8). The collection is stated to be surface only.
- **v0.17** (31 December 2026, owner's choice; the details are proposals awaiting
  sign-off and the scientists' file): a climatology may have depth levels (§2.8).
  `climatology-install` accepts a file whose variables lie on a depth coordinate as well;
  the collection lists the levels, every query type takes `z`, and a build compares each
  reading with the level nearest its depth. A climatology without levels behaves as in
  v0.16.
- **v0.18** (31 December 2026, the owner asked for depth levels in the mock; that the
  service's synthetic field has them too is a proposal awaiting sign-off): the synthetic
  field, in the service and in the mock alike, has twelve depth levels from the surface
  to 500 m (version `synthetic-clim-2`), so its collection lists a vertical extent, its
  answers carry `z`, and builds on it compare each reading at its own depth. Only an
  installed file without levels is surface only now. A build reads the collection one
  level at a time.
