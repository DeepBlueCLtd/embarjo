# Models

Scientists extend the system with *models*: functions that read the trip's rows (one per
sensor pack reading) in time-ordered chunks and produce derived parameters and model annotations. Models run only
inside a build (import, rebuild, cold start), never during replay or view-time
enrichment. This slice covers the model interface, registration, the registry, the
chunked runner, the pack alignment rule and run variants.

Traces to FR-19 to FR-28, FR-47, AR-04, NFR-06, NFR-07.

```mermaid
flowchart LR
  subgraph Scientist
    S[Script + descriptor] -->|command-line tool| REG
  end
  REG[model-register: checks + trial run] --> R[(Registry)]
  R -->|active models at build start| RUN[Chunked runner in the build worker]
  T[(One row per pack reading)] --> RUN
  RUN --> D[Derived parameters]
  RUN --> A[Model annotations]
```

## The model interface

- **MOD-01 [Required]** A model is a script that defines a **descriptor**, a `process`
  function and optionally a `finish` function. The descriptor
  ([descriptor.schema.json](schemas/descriptor.schema.json)) holds `name`, `version`
  (set by the scientist), `inputs` (parameter names), `outputs` (each `name`, `unit`,
  `kind` of `continuous`, `circular` or `categorical`, default `continuous`), `annotations`
  (the annotation types it may emit), `seed` (an integer) and `scope` (`pack` or `multi`,
  default `pack`; MOD-22). Inputs are unprefixed parameter names: a measured parameter is
  the same name in every pack.
- **MOD-02 [Required]** `process(chunk, state, context) → result`. The chunk holds `time`
  (seconds since 1970, UTC, ascending), `pack`, `lat`, `lon` and one column per requested
  input (numbers with not-a-number for missing; categorical as text or null), for one
  time span (never later rows). For a per-pack model every row is the same pack's; a
  multi-pack model also gets `core` (true for rows inside the span, false for overlap
  rows) and `timeline` (the timeline pack's id; MOD-23). `state` is a mutable map kept for the model across chunks
  of one run. `context` holds the `seed`, a random generator seeded with it, the unit of
  every parameter, and a climatology lookup `climatology(variable, lat, lon, time)`
  (MOD-20). The
  result holds one value per output row (MOD-22) for every declared output, and a list of
  annotations, each with `time_start`, `time_end`, `note`, `type` (one of the declared
  types) and an optional GeoJSON geometry.
- **MOD-03 [Required]** `finish(state, context) → annotations` runs once after the last
  chunk, for annotations that span chunks.
- **MOD-04 [Required]** A derived parameter is named `derivedName(model, output)` (API-12)
  and titled "<output> (<model> <version>)", grouped as derived, with the output's unit
  and kind.
- **MOD-05 [Required]** Models are deterministic: identical inputs, seed and code give
  identical outputs (NFR-07).

## The runner

- **MOD-06 [Required]** Order: a model runs after every model whose outputs it takes as
  input. Models are visited in order of name, each after its dependencies
  (depth-first); names compare by Unicode code point (so `a0` before `a_b`), never by locale. A
  dependency cycle is an error, and a model that reads its own output is a cycle. Two models producing one output are refused at registration
  (MOD-11), so the runner never sees them.
- **MOD-07 [Required]** The rows are cut **by time** into consecutive chunks: starting at
  the first row not yet in a chunk, a chunk takes rows until taking the next would give it
  more than 10 000 rows of any one pack; it is then cut at the first row of that next
  row's time, so a time is never split and all packs' rows for a span travel together.
  With one pack this is plain row-count chunking (the last chunk shorter). An empty trip
  has no chunks. For each chunk in turn, each model in order is given that chunk (once per
  pack for a per-pack model, MOD-22):
  1. A model that has failed or been skipped is passed over.
  2. If any input is produced by a model that has failed or been skipped, the model is
     *skipped* ("skipped: depends on <model>").
  3. If an input is neither a column of the trip nor an earlier model's output, the model
     fails.
  4. `process` is called. It fails if it raises, if an output is missing or has the wrong
     length, or if it emits an annotation of a type its descriptor does not declare.
  5. Its outputs are written into its output rows; its annotations are kept, each with the
     pack of a per-pack model's call (none for a multi-pack model).
- **MOD-08 [Required]** After the last chunk, `finish` runs for each model that has not
  failed or been skipped (for a per-pack model, once per pack with that pack's state); raising, or emitting an annotation of an undeclared type, fails
  it.
- **MOD-09 [Required]** Outcome per model, in run order: `ok`, `failed` (with the error
  message) or `skipped`. The outputs and annotations of a model that did not end `ok` are
  discarded entirely, including chunks it had completed. Other models are unaffected.
- **MOD-10 [Required]** After each chunk of each model, the runner reports progress; the
  hosting worker treats a model that reports nothing for 120 s (proposed) as hung
  (JOB-11). Chunk size 10 000 is **[Incidental]**.

## Sensor packs

- **MOD-22 [Required]** Scope. A **per-pack** model (`pack`) is called once per pack for
  each chunk, with that pack's rows only and separate state per pack; its outputs have one
  value per row given and land on those rows. A **multi-pack** model (`multi`) is called
  once per chunk with every pack's rows (MOD-23); its outputs have one value per
  timeline-pack row inside the span and land on those rows. Rows of other packs keep a
  missing value for a multi-pack model's outputs. Descriptors never name a pack: pack ids
  differ between trips.
- **MOD-23 [Required]** Multi-pack chunks. The timeline pack is the first pack in id
  order. A multi-pack model's chunk also holds, as overlap rows, every row of any pack
  within the alignment tolerance before the span's first time and after its last time;
  `core` marks the span's own rows. Overlap rows let readings just across a chunk edge be
  matched, so outputs do not depend on the chunk size (NFR-07).
- **MOD-24 [Required]** Alignment. Models match packs only through one alignment
  function, `align(chunk, tolerance)`, tolerance 0.5 s **[proposed]**. For each
  timeline-pack core row it gives, for every pack, the values (including `lat` and `lon`)
  of that pack's reading nearest in time within the tolerance; when two readings are
  equally near, the **earlier** one; where none is within the tolerance, missing values.
  Matching is on time only (packs share a vehicle); nothing is interpolated. One reading
  may match more than one timeline row.
- **MOD-25 [Required]** Trips of any length. The runner may be given the rows a slice at
  a time, in time order, so that it never holds the whole trip
  ([import](../import/README.md), IMP-21). The chunks of MOD-07 and the extra rows of
  MOD-23 are then exactly those of the whole table: a chunk is run only once its end is
  known (some pack holds more rows than the chunk size, or the rows have ended) and the
  rows within the tolerance after it have arrived. Outputs, state, annotations and
  outcomes are those of a run over the whole table. A failed or skipped model's outputs
  are left out of what is stored, as in MOD-09.

## Registration and the registry

- **MOD-11 [Required]** `model-register` (command line only) takes `path` (relative to
  the user data folder, or absolute) and `descriptor`. Checks, in order, each reported as
  `{check, ok, reason}`; registration stops at the first group that fails:

  1. `script exists`; `required fields` (all six descriptor fields present).
  2. `descriptor fields`: name is lower-case letters, digits and single underscores
     (unchanged by `normaliseName` and without `__`); version a non-empty string; inputs a
     list of strings; at least one output; each output has a name that the naming rule
     leaves unchanged, a known kind and a string unit; no output listed twice;
     annotations a list; seed an integer (not a boolean).
  3. `inputs exist` (measured parameters in the mapping, or outputs of other active
     models); `units known` (units in the mapping, or one of `""`, `1`, `°C`, `°C/min`,
     `°`, `°/s`, `m`, `m/s`, `dbar`, `mS/cm`, `kg/m3`, `s`, `count`); `no duplicate
     outputs` against other active models; `no dependency cycles` with them.
  4. `trial run`: the runner runs it with the other active models on a synthetic chunk of
     10 000 rows (proposed) in a separate worker under the hang limit; it must end `ok`.

  A path outside `models/` adds the warning that the script is not covered by backup or
  upgrade. The result is `{ok, checks, warnings, entry?, stale?}`.
- **MOD-12 [Required]** A registry entry ([registry-entry.schema.json](schemas/registry-entry.schema.json))
  holds the descriptor, `path`, `code_hash`, `hash_matches`, `state` (`active`, `disabled`
  or `superseded`) and `registered`. Registering a new version of a name supersedes the
  previous ones; registering the same name and version again replaces that entry.
- **MOD-13 [Required]** `code_hash` is `"sha256:"` + the SHA-256 of: the line
  `embarjo-helper <helper version>\n`, then for the script and every local module it
  imports (recursively, found next to the script; standard and third-party modules are
  not), in order of their path relative to the script's folder, the line `--- <relative
  path>\n` followed by the file's bytes. `hash_matches` is recomputed on every read: false
  if the script or a local module changed or vanished.
- **MOD-14 [Required]** `model-disable` / `model-enable` set the current (not superseded)
  version's state; `model-remove` deletes every version; `model-revert` with `version`
  makes that version `active` and every other version `superseded`. Unknown model or
  version → 404 `NotFound`; enabling or disabling with no current version → 409
  `NoCurrentVersion`. Each answers `{name, registry, stale}`.
- **MOD-15 [Required]** The `models` collection lists every entry (read-only), with
  `hash_matches` as of the request.
- **MOD-16 [Required]** A build runs the **active** models only. If any active model's
  `hash_matches` is false the build fails: "model X changed since registration;
  re-register or revert".
- **MOD-17 [Required]** Staleness: a dataset records the fingerprint it was built with:
  the sorted list `name@version#code_hash` of active models, the mapping version, the
  climatology version and the dataset format version. A built dataset is stale when its
  mapping, climatology or format version differs from the current one; when a model it
  was built with is no longer active with the same version and code hash (changed,
  disabled or removed); or when a model it was not built with is now active and every
  one of that model's inputs is a parameter of the dataset. Any other registry change
  leaves it alone.

## Run variants (cold start)

- **MOD-18 [Required]** `cold-start-run` with `dataset`, `start_time`, `window` `[start,
  end]` and `label` runs every active model from a reset state over the dataset's rows in
  `[start_time, window end]`, from the measured columns only, and stores the result as a
  *variant* `{id, label, start_time, window, created}` of the dataset with its own
  derived parameters, levels and model annotations; the climatology comparison is copied
  from the full run. Models that did not end `ok` are named in the job message. A
  variant is deleted by `variant-delete`, and all variants are removed when their dataset
  is rebuilt or deleted.

## Command-line tool

- **MOD-19 [Required]** The helper's command-line tool runs a model locally through the
  same runner (`test`, with a trip or synthetic data), prints a script's code hash
  (`hash`), registers (`register`), lists the registry (`list`) and calls
  disable/enable/remove/revert, climatology install (`climatology-install <file>`, sent
  as a full path unless asked to keep it relative to the user data folder) and mapping
  update (`mapping-install [file]`, by default the user data folder's `mapping.csv`,
  REF-17; refused rows are printed as "line N: reason") on the running service, without
  an `Origin` header. It is pure Python plus packages also available in
  a browser Python (Pyodide).

## Reference data for models

- **MOD-20 [Required]** Models reach the climatology only through the climatology EDR
  collection of the running service (REF-07 to REF-09), never by reading a climatology
  file. The lookup is built once per build, worker run or command-line test: on its
  first use it reads the collection description, then one `cube` query per calendar
  month that the run's times cover (`datetime` set to that month's time from the
  description, `bbox` the west, south, east and north of the run's finite positions,
  `parameter-name` every listed parameter; and, where the description lists depth
  levels, one such query for each level in turn, `z` set to that level, so that no
  answer grows with the number of levels), keeps the answers, and serves every later
  lookup from them. A run in which nothing asks for climatology still reads it for the
  climatology comparison of a build ([import](../import/README.md), IMP-18), from the
  same copy.
  `climatology(variable, lat, lon, time)` returns, for each row, the value of the grid
  cell whose centre is nearest to the position (a position exactly between two centres
  takes the larger coordinate) for the UTC calendar month of the time; positions more
  than half a cell outside the grid, months not read, unknown variables and missing
  values answer not-a-number. Values are never filled or interpolated.
  Where the climatology has depth levels the read holds every level, and the function
  takes a fifth argument, `depth` (metres below the surface, one per row): each row then
  takes the level for its depth ([reference data](../reference-data/README.md), REF-21),
  not-a-number where there is none. Without the fifth argument every row takes the
  shallowest level. A climatology without levels takes no notice of it.
- **MOD-21 [Required]** If the description's `x-uuv-climatology-version` is not the
  version the build started with, or the collection cannot be read, the read fails and
  is not retried within the run. A model whose lookup fails fails alone (MOD-07, MOD-09);
  a build whose climatology comparison cannot be read fails with a message
  starting "climatology unavailable" that names the address. No stand-in values are
  used.

## Fixtures

| File | Operation |
|---|---|
| [order.json](fixtures/order.json) | `orderModels(models)`: each `{name, inputs, outputs}`; `result` is the names in run order, or `error: "cycle"` |
| [run.json](fixtures/run.json) | `runModels(rows, chunkRows, models)`: `rows` may give each row's `pack` (default one pack); each model has a descriptor and a `behaviour` (below); `result` holds `outputs` by derived name (`null` for missing), `outcomes` as `[name, outcome]` and `annotations` as the count kept per model |
| [chunks.json](fixtures/chunks.json) | `chunkSpans(rows, chunkRows)`: `rows` gives `time` and `pack`; `result` is the chunks as `[first, end)` row index pairs (MOD-07) |
| [align.json](fixtures/align.json) | `nearest(target, source, tolerance)`: the alignment rule for one pack (MOD-24); `result` is one index into `source` or `null` per target |

Fixture behaviours, which a runner implements natively: `scale` (`output = input ×
factor`), `cumsum` (running sum of `input` across chunks, kept in state), `fail` (raises
in chunk number `atChunk`, counting from 1, otherwise outputs zeros), `annotate` (outputs
zeros and emits one annotation of type `type` per chunk), `packSum` (a multi-pack model:
for each timeline row, the sum of every pack's aligned `input`, missing values skipped).
