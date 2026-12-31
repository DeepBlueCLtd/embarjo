# Software Requirements Document
## UUV Display Retrofit — Version 1.2 (draft)

**Status:** Founding draft for the repository, 10 December 2026; v1.1, 19 December 2026,
applies decision record 0007 (one row per sensor pack; models align packs). FR-58 added
19 December 2026 (decision record 0008, awaiting sign-off). FR-13, FR-29, FR-30, FR-32,
FR-33 and FR-35 reworded 22 December 2026 for the screen layout of decision record 0009
(accepted by the owner). FR-35 reworded 23 December 2026: Timeline and Scatter plot
(decision record 0010, accepted by the owner). 24 December 2026: requirements the owner
had decided in discussion but the document did not state were added or reworded (CON-08,
FR-59 to FR-61; FR-02, FR-11, FR-15, FR-19, FR-20, FR-22, FR-30, FR-32, FR-34, FR-35,
FR-37, FR-46; AR-01, C-03, C-08 and NFR-12 brought in line with decision record 0006),
awaiting sign-off. The same day, at the owner's choice, every other gap found was added
as a requirement marked [proposed] (sections 5.13 and 5.14, NFR-15, V-13, V-14).
25 December 2026: the owner answered each of those in turn. Confirmed: FR-62 to FR-66,
FR-68, FR-70, FR-71, FR-78, V-13, V-14. Withdrawn: FR-79, NFR-15. The rest stay
[proposed], each saying who or what it waits for; the 31 days of FR-34 are reopened.
v1.2, 26 December 2026: section 11 gives every functional, non-functional and operational
requirement a **[proposed] priority** (must, should, could), regraded the same day from
the owner's answers in an interview, and its **source**; screen
design that FR-13, FR-29, FR-30, FR-32, FR-33 and FR-35 had fixed moved to
`docs/design-notes.md`, leaving the need in the requirement. No behaviour changed.
Awaiting sign-off.
Pre-contract.
**Owner:** project tech lead.
**Related documents:** API contract `docs/api-contract.md` (v0.17);
decision records `docs/decisions/`; delivery plan `docs/delivery-plan.md`;
verification and validation strategy `docs/vv-strategy.md`; design notes
`docs/design-notes.md` (how the screen meets the requirements); `CONTRIBUTING.md`.
Pre-1.0 history is summarised in `docs/history.md`; after that, see the git log.

**ID rules.** Requirement IDs are permanent. Within each section they appear in ID order.
A withdrawn requirement keeps its ID, marked "withdrawn"; IDs are never reused. Tests
cite these IDs (`docs/vv-strategy.md`, VV-08). Values marked **[proposed]** are first
proposals awaiting the owner's confirmation. Requirements that rest on a research spike
are tagged **[S n]** (spike results: `docs/delivery-plan.md` §6).

---

## 1. Purpose

A desktop analysis environment in which scientists **load recorded UUV sensor data,
replay it, explore it, and compare it with climatology**, and in which they can **add
their own analysis models** without the supplier in the loop.

Two purposes, in priority order:

1. **Analyst capability** — find and characterise features of interest (e.g. ocean
   fronts) in recorded data, faster and more reliably than with the legacy display.
2. **Scientist extensibility** — new derived parameters and detections are added as
   Python models and become first-class data, without code changes to the application.

A secondary, internal purpose: the project is a **lightweight learning case for a larger
environmental-data platform programme**: an OGC-shaped backend, a legacy-data façade,
replay, and a scientist model route at small scale. This purpose may justify a choice but
may never override purposes 1 and 2.

### 1.1 What this is not

- Not a live system: there is no live sensor feed. "Live" exists only as replay.
- Not multi-user, not networked, not secured: single analyst at a single PC.
- Not a full-resolution year-scale tool: long windows are shown as overview levels.
- Not a place where analysis results are silently changed: derived data changes only
  through an explicit rebuild (after a model, climatology or mapping change) or a
  cold-start variant.

---

## 2. Context and constraints

- **CON-01** Target: one or a few **Windows 10** laptops in a **laboratory environment**:
  **offline**, **not locked down** (no application-blocking policies), input CSV files
  already on the machine. Windows 10 is past Microsoft end of support.
- **CON-02** Users: analysts (repeated tasks; three identified) and scientists (write
  models; trusted). Handover is to these users; the supplier maintains platform,
  runtime, packaging and display under a support contract; scientists maintain their
  models.
- **CON-03** Input: **per sensor pack, a sequence of CSV files** (currently two packs;
  more are expected). Every pack carries the **same instruments** (the same columns), and
  all packs are mounted on the **same vehicle**. The recorder closes a file at a maximum
  size, opens the next, repeats the header and carries on, so files are sequentially
  numbered. A **trip** is the set of file sequences for all packs from one outing. **File names do not identify the trip**: a trip is identified
  by the folder the analyst picks at import and the label they give it. Each row holds
  time, WGS84 lat/lon and all of that pack's measurements at 1 Hz (fixed for this
  system; faster recorders may come later and the design should not rule them out, but
  need not support them). **Recorder
  timestamps are UTC.** The packs' clocks **do not drift** but may **start at different
  times**. A year is ~31.5M rows per pack. The data is computer-generated and expected
  to be clean; rows that cannot be read are quarantined (FR-06). Real headers, the file
  numbering format and how a pack is identified are still to be confirmed (§9). A **dataset** is the processed, queryable
  form of one imported trip (one catalogue entry).
- **CON-04** Reference data: climatology NetCDF, ~1°/½°, monthly means; temperature,
  salinity and other variables. Natural Earth (low detail) as basemap.
- **CON-05** Data may extend to the far North.
- **CON-06** **A modern browser is specified**: Chromium-based Chrome or Edge, version
  [110 or later, proposed]. IE11 and Edge Legacy are not supported. Each analyst uses one
  browser and one profile for the app (browser-held data is per profile).
- **CON-07** Typical display: a **2K external monitor (2560×1440)** beside the laptop.
- **CON-08 Real data stays off the Internet.** Real recorded data is never, without
  exception, placed on a backend that is hosted on or reachable from the Internet.
  Hosted demonstrations, previews and the project site use synthetic data only.

---

## 3. Architecture

Three parts on one PC, one origin:

```
 Browser client (React/TS)          Our OGC-shaped service (FastAPI)            Files
 ─────────────────────────          ────────────────────────────────            ─────
 panels · contexts · replay   ⇄    Features + CQL2 (datasets, observations, ⇄   App folder (replaceable)
 JS enrichment (Web Worker)         overview levels, annotations, tags,          User data folder:
 IndexedDB (presets, layouts,       models, basemap) · Part 4 transactions       models/, user.sqlite,
  saved queries, prefs)             Processes-style jobs (fs, import, …)         datasets/, mapping,
                                    └ climatology EDR (own reader)               climatology, logs/
                                        │                                      CSV trip folders (retained)
                                        └── worker process (imports, rebuilds, model runs)
 Scientist: Python model source files ── helper library command-line tool ──▶ service API
```

- **AR-01 Backend** (decision record 0001). A **thin FastAPI service of our own**
  implements the API contract: Features with CQL2 (our own CQL2→SQL translator), Part 4
  transactions for annotations, Processes-style jobs (our job layer: one build at a time,
  queue, cancel, crash recovery), the columnar `f=arrow` format and overview-level
  collections. The **climatology EDR collection** under `/collections/climatology/**` is
  served by the same service, reading the installed NetCDF directly with xarray: Spike 8
  showed that stock pygeoapi could not meet the contract, so the fallback of decision
  record 0001 was taken and pygeoapi is not used (decision record 0006, awaiting
  sign-off). Contract tests are the conformance evidence. **[S 1, 2, 4, 8]**
- **AR-02 Re-validation.** Spikes 1, 2 and 4 were measured on code hosted in pygeoapi.
  Before the real-service phase is accepted, they are re-run against our service and their
  thresholds become contract-test or performance-test assertions.
- **AR-03 Disposable derived store.** Each dataset is a SQLite file built from (trip CSV
  files + active registered models + reference data), keyed by the files' content hashes,
  and records the format version that wrote it. It is rebuilt, never migrated. Rebuilds
  read the source CSVs, which must be retained (FR-07).
- **AR-04 Two places for derived data.** *Ingest-time models* (Python, full resolution,
  stored, versioned) and *view-time enrichment* (plain JS in the browser, on the loaded
  window, temporary). Promotion is one-way, by reimplementation in Python.
- **AR-05 Raw rows and overview levels.** Overview levels at **10 s, 1 min, 10 min and
  1 h** are built after models run, for measured and derived parameters alike. Per bucket
  they hold **min, max and mean** for continuous parameters; **circular mean and spread**
  for circular parameters (e.g. direction); and **most common value with counts** for
  categorical parameters, **per pack and per bucket**. Raw rows are used if the window
  holds at most **200 000 rows per context, counted across all packs requested** (about
  55 h at 1 Hz for one pack, 28 h for two); otherwise the finest overview level whose
  bucket count (across packs) is at most 200 000. **[S 3]**
- **AR-06 Storage split.** Server (user data folder): dataset files; `user.sqlite`
  holding the **dataset catalogue**, manual annotations, tags and the model registry;
  scientists' model scripts; the editable parameter mapping; installed climatology;
  logs. The catalogue can be rebuilt by scanning dataset files. Browser (IndexedDB):
  presets, layouts, saved queries, data-of-interest records, UI preferences, session
  restore and tour progress, with export/import as the safeguard (FR-15, FR-49).
- **AR-07 Software and user data are separate.** The shipped app folder is replaceable.
  An upgrade changes the user data folder only through the `user.sqlite` migration in
  OPS-04, always preceded by a backup.
- **AR-08 One query at a time.** The server serialises queries; builds run in a separate
  worker process. Adequate for one analyst. **[S 2, 4]**
- **AR-09 Mock backend.** A browser-only mock implements the **whole** API contract over
  synthetic demo trips, for the project site and PR previews. Its import, rebuild and
  cold-start processes behave as the real ones (background job, progress, cancel, queue)
  and run models in a **Web Worker** against an in-browser store. Models are first
  written in JavaScript with the same descriptor and chunk interface as the Python ones;
  later **Pyodide** runs the real helper library and Python models in that worker, loaded
  only when needed. The helper library is therefore pure Python plus Pyodide-available
  packages, and its tests run under both CPython and Pyodide. The same contract tests run
  against the mock and the real service.
- **AR-10 Backend-driven file access.** The browser never uploads CSVs: the service
  lists folders on the PC and reads trip files in place.

---

## 4. Components

| ID | Component | Responsibility | Spike |
|---|---|---|---|
| C-01 | Client shell | Dockable panels, contexts, presets, status footer, status panel, themes, shortcuts, help and tours | 6 |
| C-02 | Data layer | Queries the service one at a time; holds each context's window (raw or level) | 2 |
| C-03 | Panels | Timeline (uPlot), Scatter plot (own raster scatter/lasso), Map (OpenLayers), Annotations Gantt, Data table, Parameter slider panel, Statistics | 6, 7, 9 |
| C-04 | Enrichment engine | simple-statistics, ml-matrix, ml-kmeans in a Web Worker; own rolling statistics | 9 |
| C-05 | Client persistence | IndexedDB, versioned migrations, export/import | 10 |
| C-06 | OGC-shaped service | FastAPI: Features + CQL2, transactions, columnar output, overview levels, catalogue, tags, model registry | 1, 2, 3 |
| C-07 | Annotations | Manual and model annotations; CSV/GeoJSON export | 1 |
| C-08 | Climatology EDR | Served by C-06, reading the installed NetCDF with xarray (decision record 0006) | 8 |
| C-09 | Basemap | Natural Earth shipped with the app; own clipping, densifying and graticule | 7 |
| C-10 | Job layer | Folder listing, trip preview, import, rebuild, build resolution, delete, cold start, model registry changes, reference-data install, tag rename/merge, system status | 4 |
| C-11 | Worker / model runner | File sequencing per pack, row quarantine, time-based chunking, chunked streaming models, overview levels, isolation | 3, 5 |
| C-12 | Model helper library and command-line tool | Scientist API for Python model source files, including the pack alignment function (FR-23); registration and registry changes; same runner as ingest | 5 |
| C-13 | Portable app folder + launcher | Embedded Python and dependencies, launcher, user-data migration, rotating logs | 10 |
| C-14 | Mock backend | Browser implementation of the whole API contract over synthetic demo trips | — |

---

## 5. Functional requirements

### 5.1 Importing trips

- **FR-01 Choosing a trip.** The analyst chooses a **trip folder** through a **folder
  picker drawn by the app and served by the backend** (browsing configured data folders or
  anywhere on the PC), or by **pasting a path** copied from Windows Explorer, and gives
  the trip a label. The picker opens on the most recently used folder. No upload or
  drag-and-drop.
- **FR-02 Trip preview.** Before import the app shows: packs found, files per pack and
  their order, time span and estimated row count per pack, gaps or overlaps in time at
  file boundaries, estimated dataset size and free disk space, with a **warning if free space after the import would be below
  2 GB**. The preview is a quick look: it reads only the start and end of each file, so it answers
  quickly however long the trip; rows to be quarantined and exact repeats are found and
  reported by the import (FR-06). The analyst confirms before the import starts. Any
  number of packs is accepted. A
  folder whose packs do not all have the same columns, or with two columns that get the
  same parameter name, is refused at preview and import with a message naming the cause.
  So is a folder with a file whose header line is not UTF-8 text (FR-69).
  Parameter names are made from the column headers with accented letters converted to
  plain letters ("Température" becomes `temperature`), so two headers that differ only by
  accent clash and are refused.
- **FR-03 Trip identity and duplicates.** A dataset's id is derived from the sorted set
  of its source file hashes. Importing a file set already in the catalogue offers "open
  existing" or "rebuild" instead of creating a duplicate, whatever the folder or label. If
  the matching entry is "deleted, annotations retained", the import proceeds as a new
  import of that file set and the retained annotations reattach. A different file set
  (files added or removed) creates a new dataset. Retained manual annotations reattach
  when every hash in their dataset key is present in the new dataset; otherwise they are
  listed as orphaned, with their source folder and label.
- **FR-04 Import pipeline.** Import groups and orders each pack's file sequence, checks
  time continuity across file boundaries, quarantines unreadable rows (FR-06), stores one
  row per pack reading (FR-05), runs all **active** registered models (generating derived values and
  model annotations), then builds overview levels (AR-05). One build at a time, as a
  background job with progress. **[S 4]**
- **FR-05 Sensor packs** (decision record 0007; replaces sensor pairing). Each dataset
  stores **one row per pack reading**, keyed by pack id and time, with the pack's own
  position and the shared instrument columns; derived values are keyed the same way.
  Import does **not** match packs to each other: matching is done by models that need it
  (FR-23). Adding a pack adds rows, never columns. The catalogue lists each pack with its
  time span. **[S 5]**
- **FR-06 Row quarantine.** A row that cannot be parsed, or that breaks time order, is
  **quarantined**: skipped, recorded with file name and line number, and listed in the
  import summary. Within a pack's sequence, time must strictly
  increase. At a file boundary, rows that exactly repeat the previous file's last rows are
  dropped and reported, not quarantined. An empty latitude or longitude quarantines the
  row. Quarantined rows never fail the import, however many there are. Nothing is
  silently patched.
- **FR-07 Source retention.** The source CSV files must remain at their imported location
  for the dataset's lifetime, because rebuilds read them. When a rebuild is asked for, and
  after each build, the service checks that a dataset's source files are present and unchanged
  (by hash); if not, the dataset stays viewable but rebuilds are refused with a message
  naming the missing or changed files.
- **FR-08 Completion never takes the screen.** When an import finishes, the status footer
  shows "new dataset ready"; clicking it opens an import summary (including quarantined
  rows) with a choice of preset. A failed import is flagged the same way.
- **FR-09 Job control.** The analyst can **cancel** a running or queued import or
  rebuild; the previous state stays. Starting another build while one runs **queues** it,
  and the status panel names the running job and the queue. Disk-space checks count both
  dataset versions during a rebuild. If free disk space falls below [2 GB, proposed]
  during a job, the job fails cleanly, its partial files are removed, and the failure is
  flagged as in FR-08.
- **FR-10 Builds and partial builds.** A build (import or rebuild) is written to a new
  dataset version. A build in which every model succeeded replaces the previous version
  automatically. If a model fails, models that do not depend on it continue and its
  dependants are skipped; at the end the analyst either **keeps the partial build**
  (marked partial; failed and skipped models listed in the catalogue) or **discards it**
  (the previous version stays; for a first import, discard deletes the dataset). A build
  awaiting this choice survives a restart and is offered again when the dataset is next
  opened; queued builds of other datasets proceed meanwhile, and a queued build of the
  same dataset waits for the choice.
- **FR-11 Stale datasets.** Datasets built with superseded models, climatology, parameter
  mapping or dataset format are marked **stale** and **stay viewable** with a stale badge,
  shown independently of "partial". On opening one, the analyst is offered **"rebuild
  now" or "later"**; nothing is rebuilt silently. Rebuilds queue behind a running job.
  A model registry change marks stale **only the datasets it affects**: those built with
  a model that was changed, disabled, removed or reverted, and those that hold every
  input of a newly active model. Other datasets stay current.
- **FR-12 Climatology comparison.** Climatology value and anomaly along the track are
  derived at ingest for each measured parameter with a climatology counterpart. **[S 8]**

### 5.2 Data management

- **FR-13 Dataset catalogue.** Lists each imported trip: label, source folder, files,
  packs and their time spans, models (name, version and code hash) and reference-data versions, state
  (ready, partial, stale, building, failed, deleted with annotations retained) and disk
  usage. Analysts can view one dataset or several at once (one per context). The
  catalogue is shown in a **Datasets browser**, apart from the analysis panels: choosing
  data is separate from analysing it (decision record 0009; design note DN-01).
  Each dataset is also **loaded** or **not loaded** for the session; only loaded datasets
  are offered in a context's dataset list, and the loaded list is saved with the view.
- **FR-14 Relabel and delete.** Analysts can relabel and delete datasets. Deleting removes
  the dataset file but **keeps its manual annotations** (keyed by source file hashes),
  shown as "deleted, annotations retained"; they reattach if the trip is re-imported
  (FR-03).
- **FR-15 Backup and restore.** With the app closed, the analyst copies the user data
  folder. Before backing up, they use one **"export all"** action to export all
  browser-held data (presets, layouts, saved queries, data-of-interest records, UI
  preferences and tour progress; session restore excluded) into that folder. Restore is
  the reverse: copy the folder back, then import the browser data. Paths inside the user
  data folder are stored relative to it; on start, the service reports registered scripts
  and trip folders whose paths no longer exist. This start-up report is about paths only:
  whether a dataset's source files are present and unchanged is checked when FR-07 says,
  not at start.

### 5.3 Reference data

- **FR-16 Climatology.** A new climatology is dropped into the user data folder and
  installed with the helper library's command-line tool; it is **validated** (expected
  variables, units, grid) and rejected with reasons if wrong. Installing it reloads the
  EDR collection without restarting the service, and marks datasets built on the old one
  stale. **[S 8]**
- **FR-17 Parameter mapping.** The mapping (measured parameter ↔ climatology variable,
  definition, display name, units, kind) ships as a default; no unit conversion is
  needed, since sensors and climatology share units. Continuous and circular parameters
  need a unit; scientists
  edit a copy in the user data folder that upgrades never overwrite, and install it with
  the command-line tool. An edited mapping is **validated** and rejected with line and
  reason if invalid, leaving the previous mapping in force. A valid edit marks datasets
  stale.
- **FR-18 Basemap.** The Natural Earth basemap ships with the app.

### 5.4 Models (scientist extensibility)

**How models are integrated.** Scientists write models as Python functions in **Python
source files**, in their own editor, and manage them with the helper library's
**command-line tool**. Models run **only when a dataset is built**: at import, at rebuild
and for a cold-start variant; **never during replay** (replay shows stored results) and
never for view-time enrichment (AR-04). All models for a build run together in one worker
process, fed time-ordered chunks of the pack readings; their outputs become derived
parameters and model annotations in the dataset. The mock reproduces the same lifecycle
in the browser (AR-09). Model changes are **never triggered from the analyst client**;
the client only shows their consequences.

- **FR-19 Model descriptor and provenance.** A model is a Python function plus a
  descriptor (name, manual version, **scope** (FR-22), inputs, outputs with units,
  annotations produced, seed). A **code hash** is recorded over the script and every local module it imports,
  together with the helper library version. While a registered model's hash does not
  match, builds that need it do not start: the job fails with "model X changed since
  registration; re-register or revert", shown in the status panel. Each dataset records,
  per model, the name, version and code hash it was built with. The descriptor is binding
  at run time: a model that emits an annotation of a type its descriptor does not declare
  fails (FR-10 then applies).
- **FR-20 Registration and registry changes.** A scientist registers a model with the
  command-line tool by giving the **path to the script plus its descriptor**; the tool
  calls the running service. Models are **disabled, enabled, removed or reverted** to a
  previously registered version with the same tool. Scripts are expected in `models/` in
  the user data folder; a path outside it is accepted with a warning that the script is
  not covered by backup or upgrade. Registration checks the descriptor (required fields,
  inputs that exist, units known to the mapping, no dependency cycles, no duplicate
  outputs; a model that lists one of its own outputs as an input is refused as a cycle) and runs the model on a synthetic chunk of [10 000 rows, proposed] within
  [60 s, proposed]; each failed check is reported with its reason. Each change marks
  affected datasets stale (FR-11).
- **FR-21 Registration isolation and timing.** The registration trial run executes in a
  separate worker process under the FR-25 hang limit; a crash or hang fails registration
  and does not affect the service. A running build uses the registry as it stood when the
  build started; a registry change during it marks the dataset stale afterwards. Queued
  builds use the registry as it stands when they start.
- **FR-22 Chunked execution and scope.** Models receive time-ordered chunks, keep their
  own state, never see the future, may consume other models' outputs, and are ordered by
  dependency (cycles and duplicate outputs rejected). Models that do not depend on each
  other run in plain character order of their names (digits, then underscore, then
  letters), the same on every machine. A model declares its **scope**:
  - `pack` (default): the runner calls it once per pack stream, with separate state per
    pack; its outputs land on that pack's rows.
  - `multi`: it receives every pack's rows for the same time span and aligns them itself
    (FR-23). Its outputs follow the timeline of the **first pack in id order** (owner's
    choice; pack ids differ between trips, so descriptors never name one).
  The runner cuts chunks **by time**, not row count, so all packs' rows for a span arrive
  together; multi-pack models also get an overlap of ±the alignment tolerance at each
  chunk edge.
- **FR-23 Data passing and alignment.** The runner passes each model chunks of about
  10 000 rows per pack as NumPy/pandas columns, with `pack` and `time` columns. Models
  request inputs by parameter name, using the API contract's naming rule (measured
  `{column}`, derived `{model}__{output}`). Multi-pack models match packs only with the
  helper library's **`align(chunk, tolerance)`**: nearest reading within [±0.5 s,
  proposed], on time only (packs share a vehicle), leaving gaps empty; where two readings
  are equally near, the earlier one is used (owner's choice). Models do not write their own
  alignment. Numeric outputs
  are written to the dataset's derived tables; detected features become model annotations
  carrying model name and version (FR-47). Units and parameter metadata come from the
  mapping, passed to models by the runner.
- **FR-24 When models run.** (1) Trip import; (2) rebuild after a model is registered,
  changed, disabled, enabled, removed or reverted, or after a climatology, mapping or
  dataset-format change (FR-11); (3) cold start (FR-28). One build at a time; further
  builds queue.
- **FR-25 Isolation.** All models for a build run in one worker separate from the server;
  a crashing or hanging model kills only that build. A model making no progress for
  [120 s, proposed] is treated as hung. No mandatory code review. **[S 5]**
- **FR-26 Model development.** Scientists develop models as Python source files in their
  own editor, using the helper library, and test them from the command line through the
  same chunked runner the import uses.
- **FR-27 Reference data for models.** Models reach **climatology** only through the EDR
  interface, fetched once per build and cached by the helper library; units and
  parameter metadata come from the mapping via the runner (FR-23).
- **FR-28 Cold start.** Models can be rerun from a chosen time with state reset, over the
  selected window, stored as a **run variant** with label, start time and window.
  Variants are listed under their dataset in the catalogue, selected with a `variant`
  parameter on observation and overview-level queries, deletable by the analyst, and
  removed when their dataset is rebuilt or deleted.

### 5.5 Exploration and display

- **FR-29 Contexts.** Contexts hold dataset, time window, filters, selection and run
  variant. A context's whole state is shown **in one place**, and every panel is bound to
  one context and **shows which** (decision record 0009; design note DN-02). Colour
  inside a panel stays free for data (packs, a colour scale). Contexts are
  absolute or relative (absolute parent only).
- **FR-30 Time window.** Time is the window, not a filter: chosen with a zoomable range
  slider, typed times or a saved data-of-interest record. The overview strip shows
  coverage and annotations, with an optional parameter. Every context's window is shown
  on one **time strip**, where the window and the current time can also be moved
  **directly, by dragging and with the mouse wheel**; replay is controlled in one place,
  because one clock drives every context (FR-41). Which gesture does what is design
  note DN-03. When a window changes so that the
  current time falls outside it, the current time is moved to the nearer end of the
  window.
- **FR-31 Resolution display.** Panels state their resolution (raw or overview level) and
  keep the y-axis range when switching.
- **FR-32 Filter Builder.** Graphical CQL2 builder (decision record 0005). Each
  context's current filter is **always visible while its context is shown**, part by part
  (parameter, operator, value, AND/OR/NOT), and each part can be edited or removed. A
  filter may hold **groups** to any depth, each with its own AND/OR and NOT. How the
  filter is drawn and edited (chips and a popup) is design note DN-04.
  Results are a **mask**; lines are never drawn across excluded data. On overview levels
  a filter selects whole buckets and may over-include, and the panel says so. **[S 1, 3]**
  A comparison with a **missing value never matches**, and NOT does not turn it into a
  match (as in SQL): `NOT temperature > 15` leaves out rows with no temperature. Invalid
  filters are **refused with a clear error**, never guessed at: an AND or OR of fewer
  than two conditions, a value list with an empty entry, and less-than or greater-than
  comparisons on text (text is compared with equals and lists only).
- **FR-33 Parameter slider panel.** A panel holding **any number of range sliders**.
  Each slider has a
  parameter drop-down, a small histogram of that parameter and a remove button. Sliders
  combine with AND; dragging a slider updates its own part of the context's filter
  (FR-32). OR and other logic stay in the full builder. The panel's shape, and the
  sliders' second home beside the context, are design note DN-05.
- **FR-34 Exact filtering on overview levels.** Exact filtering (contract `raw-filter`,
  in SQLite) is offered for windows up to 31 days; beyond that the panel
  states that bucket filtering is in use.
- **FR-35 Panels.** Any number of panels of each type, linked selection by default.
  The app opens with **no analysis panels**: a start screen offers each panel type and
  the stored layouts, and adding a panel is always one action away.
  Actions on the selection (zoom to it, annotate it, clear it) are offered by every
  panel of that context. Where a panel's settings, tools and these actions sit is design
  note DN-06.
  - **Timeline:** everything plotted against time. Each parameter is a lane with its own
    y-axis, stacked on one shared time axis and cursor; error bars on overview levels;
    lines coloured by pack or, across all lanes, by a chosen third parameter (Z);
    thin lanes for where data is present and where annotations lie. Time has a panel of
    its own because it is the one axis every pack, model and annotation shares
    (decision record 0010).
  - **Scatter plot:** one parameter against another, colour by pack, Z or cluster.
  - In both, parameter selectors are inside the panel, as a **searchable pop-up**
    grouped into measured and derived, with recently used parameters first. A **pack
    selector** chooses which packs are shown; colour by pack is the default. Plotting
    one pack against another uses a multi-pack model's outputs.
  - **Map:** runtime-switchable
    projections incl. polar; drawing an area (FR-45); track; climatology heatmap as polygons; annotations;
    basemap; canvas fallback without WebGL. **[S 7]**
  - **Annotations Gantt** with a list for non-temporal annotations.
  - **Data table:** exact values, linked selection, a pack column and pack selector.
  - **Statistics:** one browser enrichment at a time (FR-43) over chosen parameters of
    the data in view, for one chosen pack.
- **FR-36 Derived parameters.** Derived parameters appear automatically, grouped apart
  from measured ones and labelled with model and version.
- **FR-37 Display conventions.**
  - Light and dark themes, switchable; perceptual, colour-blind-safe colour scales
    (e.g. viridis) that read on both, with PNG exports checked on both.
  - Times stored in UTC, **displayed in UTC by default** with a switch to local time;
    the zone in force is shown in the status footer. A time typed or sent **without a
    zone is read as UTC**, everywhere.
  - **Standard oceanographic units**, fixed per parameter and declared in the mapping
    (e.g. °C, dbar, practical salinity), including derived parameters.
  - Shipped presets are designed for 2560×1440 and checked on the laptop's own screen at
    [1920×1080, 125 % scaling, proposed].
- **FR-38 Undo.** Undo covers changes held only in the browser (filters, layouts, panel
  settings). Changes sent to the server (annotation create, edit, delete) are not
  undoable; deleting asks for confirmation.
- **FR-39 Keyboard shortcuts** for common actions (play/pause, step the cursor, next
  annotation and similar), with a cheat sheet in the in-app help.
- **FR-40 Guided walkthroughs.**
  - An **app-wide tour** of the main areas starts automatically the **first time** the
    app is opened, and can be **restarted at any time from the help menu**.
  - Each panel has its own **short tour**, started from that panel's help button.
  - Tours teach and do not depend on live data; on a fresh system with an empty
    catalogue, the app-wide tour leads into importing a first trip.
  - A test fails if a panel has no tour, or a tour step points at something that no
    longer exists.

### 5.6 Replay

- **FR-41 Replay.** Replay runs inside the selected window from stored results; it never
  reruns models. One master clock in elapsed time drives every context's cursor.
- **FR-42 Replay display.** Speed adjustable; each panel shows either data up to the
  cursor or the whole window with a cursor mark.

### 5.7 Enrichment

- **FR-43 Browser enrichments.** Generic view-time enrichments run in the browser
  (descriptive and rolling statistics, regression, correlation matrix, k-means): settings
  saved, results not; k-means initial centroids saved. Point budgets apply ([50 000 for
  k-means and the correlation matrix, 200 000 for the others, proposed]), with "n of N
  points" shown when down-sampled, and a written NaN contract. **[S 9]**
- **FR-44 Contiguous runs.** Time-dependent enrichments are computed per contiguous run,
  never across excluded data.

### 5.8 Annotation

- **FR-45 Creating annotations.** Analysts create annotations **from a selection in any
  panel**: a time range on a timeline or the slider, an area drawn on the map, or both.
  Stored server-side through Features transactions, keyed by source file hashes and
  time/space bounds, never by row. **[S 1]**
- **FR-46 Notes and tags.** An annotation carries a **free-text note** and **one or more
  tags**. Tags are chosen from a drop-down of existing tags or created new; matching is
  case-insensitive as the analyst types, and tags can be **renamed or merged**. Renaming
  or merging into a tag that already exists in another case joins it and keeps the
  existing spelling ("edge" renamed to "FRONT" where "front" exists becomes "front").
- **FR-47 Model annotations** carry model name and version instead of tags, are
  regenerated on rebuild, and **cannot be edited or deleted by analysts**; an analyst who
  disagrees adds their own annotation.

### 5.9 Presets and persistence

- **FR-48 Presets** bundle layout, panel settings, parameters, filters and contexts.
  Three shipped presets (read-only) cover the repeated analysis tasks; analysts "save as"
  their own.
- **FR-49 Browser persistence.** Presets, layouts, saved queries and data-of-interest
  records persist in browser IndexedDB, survive upgrades, and can be **exported and
  imported**.
- **FR-59 Saved queries (favourites).** The analyst can save a context's current filter
  under a name and later load it into any context, replacing that context's filter. On
  starting the app the analyst is offered their saved queries and stored layouts.
- **FR-60 Data-of-interest records.** The analyst can save a labelled time window of a
  dataset and return to it later (FR-30).
- **FR-61 Session restore.** Reopening the app in the same browser profile brings back
  the last view: loaded datasets, contexts, windows, filters and layout. Session restore
  is not part of "export all" (FR-15).

### 5.10 Status, feedback and diagnostics

- **FR-50 Status footer.** Always shows the app version, dataset, window, context, preset
  and time zone. It **changes colour when something needs attention** (failed import or
  model, new dataset ready, build awaiting keep/discard).
- **FR-51 Status panel.** Opened from the footer: whether the server is up, the running
  job and its progress, queued jobs, recent model failures and disk space.
- **FR-52 Server logs.** Log files in the user data folder, **rotating at [10 MB per
  file, 5 files, proposed]**, each starting with the app version and settings. To report a
  problem the analyst zips the log folder.
- **FR-53 Client errors.** Browser errors stay in the browser console, but every client
  error also shows a **visible error notice** with a short message the analyst can paste
  into the **feedback table** (the document of screenshots and observations used during
  dogfooding; `docs/delivery-plan.md`).
- **FR-54 Copy state.** "Copy state" puts a string on the clipboard that restores the full
  session: datasets, contexts, windows, filters, layout and replay position, on the same
  or another installation holding the same datasets.

### 5.11 Export

- **FR-55 Panel images.** Each panel offers **save as PNG**, with the status footer burned
  in.
- **FR-56 Annotation export** as **CSV** and **GeoJSON**, each carrying source (manual /
  model) and, for model annotations, model name and version.
- **FR-57 No observation export.** Export of observation data is not required.

### 5.12 Verification support

- **FR-58 Trace events and inspect routes.** When, and only when, the service is started
  with its verification setting, it records an ordered stream of **trace events** (each
  request and response, each job state change, each line between the service and the
  build worker, and the worker's own summaries of what it read, computed and wrote) and
  serves **read-only inspect routes** over the user data folder, the trip folders and
  each trip's source folder: folder listings, text files, read-only SQL on SQLite files,
  and NetCDF metadata and slices (API contract §9, decision record 0008). The setting is
  **off by default**, cannot be set from the launcher's settings file, and is never set
  by the product. Events carry summaries, never observation values. The extension is for
  verification with synthetic data: **it is never enabled on a backend that holds real
  data and can be reached from a network.**

### 5.13 Definitions of correct answers

Each requirement in this section states today's behaviour, taken from the system
specification. The owner went through them on 25 December 2026: those without a mark
are confirmed; those still marked **[proposed]** say who or what they wait for and are
not settled until the mark is removed.

- **FR-62 Window bounds.** A time window includes both its start instant and its end
  instant. On an overview level a window selects every bucket that overlaps it, so a
  window lying inside one bucket selects that bucket.
- **FR-63 Overview buckets.** Buckets are aligned to the epoch (a bucket starts at a
  whole multiple of its length since 1970-01-01T00:00:00Z). Each bucket holds its row
  count. Missing values are ignored in its statistics; a bucket with no value for a
  parameter has missing statistics for it.
- **FR-64 Bucket position.** A bucket's position is the arithmetic mean of its
  latitudes and the circular mean of its longitudes, so a track across ±180° does not
  average to 0°.
- **FR-65 Circular and categorical statistics.** For directions d in degrees, with
  S = Σ sin d, C = Σ cos d and R = √(S² + C²) / n: the mean is atan2(S, C) brought into
  [0, 360) and the spread is 1 − R, both rounded to 6 decimals. The most common value of
  a categorical parameter ignores missing and empty values; a tie goes to the value that
  sorts first in plain character order.
- **FR-66 Bucket filtering.** On an overview level a filter keeps a bucket when its
  minimum-to-maximum range could hold a matching value; a circular parameter's bucket is
  always kept when it has a value; a categorical parameter's bucket is tested against
  the values present in it. Bucket filtering may over-include but **never leaves out a
  bucket that holds a matching row**. This holds for "value is missing" too: a
  bucket is kept when any of its rows lacks the value.
- **FR-67 Climatology lookup and anomaly.** **[proposed]** The climatology value for a row is that
  of the grid cell whose centre is nearest the row's position, for the calendar month of
  the row's UTC time, with no interpolation in space or time. The anomaly is the
  measured value minus the climatology value. Where the climatology has depth levels, the
  value is that of the level nearest the row's depth (a depth exactly between two levels
  takes the deeper; a row below the deepest level, or with no depth, has no value), with
  no interpolation in depth; a climatology without levels is taken as it is, whatever the
  row's depth.
  _For the scientists to confirm (owner, 25 December 2026)._
- **FR-68 Gaps.** At a file boundary, any step other than exactly the recorder
  interval (1 s) is reported as a gap (longer) or an overlap (shorter). In panels and
  enrichments, a step longer than 1.5 times the median step starts a new contiguous run
  (FR-32, FR-44).
- **FR-69 Trip file layout.** **[proposed]** _A working assumption until real files arrive, for the
  customer to confirm (owner, 25 December 2026)._ Trip files are UTF-8 text with LF or CRLF line ends
  and one header line. Columns are taken by position: time, latitude, longitude, then
  one column per parameter. Time is an ISO 8601 UTC timestamp ending in `Z`
  (`YYYY-MM-DDTHH:MM:SS`, optional fraction); any other form quarantines the row (FR-06),
  as does a latitude beyond ±90 or a longitude beyond ±180. An empty measurement is a
  missing value, never 0. Text that is not UTF-8 is never read with changed characters:
  a header line that is not UTF-8, or that holds the replacement character U+FFFD (the
  mark an earlier tool leaves for a character it could not read), refuses the folder at
  preview and import with a message naming the file; a data line of that kind is
  quarantined (FR-06) _(added 27 December 2026, awaiting sign-off)_. To be replaced by
  the real layout when it is known (§9).
- **FR-70 Resolution of last resort.** If even the 1 h overview level holds more
  than 200 000 buckets for a window (AR-05), the 1 h level is used all the same.
- **FR-71 Alignment details.** In `align` (FR-23) a reading exactly at the tolerance
  counts as within it, and one reading may be matched to more than one row of the
  timeline pack.
- **FR-72 Enrichment definitions.** **[proposed]** For the enrichments of FR-43:
  - Missing values: each enrichment leaves out rows where a value it uses is missing,
    reports how many it left out, and never fills values in; a result that cannot be
    computed is missing, never 0.
  - Descriptive statistics: count, mean, sample standard deviation (divisor n − 1),
    minimum, 5th percentile, median, 95th percentile, maximum; quantiles by linear
    interpolation between order statistics.
  - Rolling mean: over a trailing time window, [600 s by default], within one contiguous
    run.
  - Regression: ordinary least squares of y on x, with slope, intercept and R².
  - Correlation matrix: Pearson, over the rows where both parameters are present.
  - k-means: each parameter standardised; saved centroids if present, otherwise
    k-means++ with a fixed seed; at most 100 iterations; [k = 3 by default].
  _All of this is for the scientists to confirm (owner, 25 December 2026)._
- **FR-73 Size limits.** **[proposed]** A climatology holds at most [20 000 000] values across its
  served variables; one climatology query returns at most [500 000] cells; a context's
  window is at least [60 s] long.
  _To review once real data and
  the lab hardware are available (owner, 25 December 2026)._
- **FR-74 Measuring the exact-filter limit.** **[proposed]** The 31 days of FR-34 are measured from
  the window's start to its end; a window with an open end is measured to the end of the
  trip.
  _Stays proposed while the 31 days
  themselves are reopened (FR-34, section 9)._

### 5.14 Checks and housekeeping not yet discussed

None of these describes built behaviour unless it says so. The owner went through them
on 25 December 2026: FR-78 is confirmed, FR-79 is withdrawn, and those still marked
**[proposed]** say what they wait for.

- **FR-75 Checking the clock assumption.** **[proposed]** CON-03 assumes the packs' clocks do not
  drift. The import summary reports when the offset between two packs' readings changes
  over the trip by more than the alignment tolerance, so a broken assumption is seen.
  Nothing is corrected.
  _Waits for real data to show whether the clocks drift (owner, 25 December
  2026)._
- **FR-76 Implausible positions.** **[proposed]** A position that implies a speed above [limit to
  be set] from the previous reading is reported in the import summary. The row is kept:
  only unreadable or out-of-range positions are quarantined (FR-69).
  _Waits for real data (owner, 25 December
  2026)._
- **FR-77 Annotation content.** **[proposed]** An annotation holds: id, the dataset's source file
  hashes, time start and end (UTC) or none, an area or none, note, tags, source (manual
  or model), model name and version, pack (FR-47, §9), created and modified times. The
  CSV and GeoJSON exports (FR-56) carry all of these; the CSV gives the area both as its
  bounding box and whole, as well-known text (owner's choice, 25 December 2026). Built
  so. _Still waits for the analysts to say what an export needs (owner, 25 December
  2026)._
- **FR-78 Local time.** "Local time" (FR-37) is the time zone of the PC, with the
  offset in force at each instant shown, so a day with a clock change shows both offsets.
  (Built wherever a time is written out in full. Not yet: the tick labels of a
  Timeline's time axis show the time of day alone.)
- _Withdrawn:_ **FR-79** (25 December 2026, owner). It was proposed and never
  confirmed: a statement on saved images and exports leaving the lab. CON-08 and the
  offline rule stand as they are.
- **FR-80 Housekeeping.** **[proposed]** There is no limit on the number of datasets. The Datasets
  browser shows total disk use and free space. Deleting a dataset frees its file at
  once. Removing the app means deleting the app folder and, if wanted, the user data
  folder; nothing else is left on the PC.
  _Waits until the lab PC's disk and typical dataset sizes are known (owner, 25 December
  2026). Built today: each dataset shows its size and deleting frees its file; total disk
  use and free space are not shown._

---

## 6. Non-functional requirements

- **NFR-01 Reference configuration.** Reference hardware [CPU, RAM, SSD to be set once a
  representative laptop is available], Windows 10, the specified browser (CON-06);
  reference model set = the example models shipped with the scientist guide.
- **NFR-02 Window performance.** With up to [4] contexts of [4] panels each, every panel
  shows its data **within 5 s** of a window change on the reference configuration: raw
  rows up to 200 000 per context (across packs), overview levels beyond. **[S 1, 2, 3, 6]**
- **NFR-03 Import performance.** Import of one year of data ([two] packs) with the
  reference model set completes in **under 30 min** on the reference configuration.
  **[S 3, 5]**
- **NFR-04 Offline portable install.** Runs **fully offline** on Windows 10 from a
  **portable app folder** (embedded Python, no installer, no admin rights), with no GDAL.
  **[S 10]**
- **NFR-05 User data survives upgrades:** server data by migration with backup (OPS-04);
  browser data by fixed origin (`127.0.0.1:8743`), `persist()` and export/import.
- **NFR-06 Model resilience.** The service survives a bad scientist model; the model is
  reported.
- **NFR-07 Determinism.** Models are deterministic (fixed seeds); identical inputs,
  models and code hashes give identical datasets.
- **NFR-08 Browser support.** Supports the specified browser; WebGL optional with canvas
  fallback.
- **NFR-09 Local binding.** The server binds to **127.0.0.1 on a fixed port** (8743).
- **NFR-10 Port in use.** If the fixed port is in use by another program, the launcher
  reports the port and the owning process and exits; it never falls back to another port
  (which would orphan browser-held data).
- **NFR-11 Local-request guard.** The service rejects requests whose `Host` is not
  `127.0.0.1:8743`, and state-changing requests that carry an `Origin` other than that
  origin, so other web pages open in the same browser cannot drive it. Requests without
  an `Origin` (the command-line tool) are accepted. Accepted residual risk: no
  authentication.
- **NFR-12 Pinned dependencies.** Third-party versions are pinned and hash-locked
  (uPlot vendored).
- **NFR-13 Runtime lifetime.** The embedded Python runtime is upgraded within the support
  contract term [N years, to be set] (Python 3.14 Windows binaries end around Oct 2027).
- **NFR-14 Performance as a tracked risk.** Until reference hardware is available,
  NFR-02 and NFR-03 are tracked using performance-test trends; they become release gates
  once it is.
- _Withdrawn:_ **NFR-15** (25 December 2026, owner). It was proposed and never
  confirmed: a timed comparison with the legacy display. Speed is judged by NFR-02 and
  NFR-03.
- **NFR-16 Panel resilience.** **[proposed]** A panel that fails while drawing does not
  take the rest of the screen with it: its frame stays and says that the panel could not
  be drawn, why, and that the other panels are unaffected, and offers another try. The
  other panels, the filter bar and the time bar carry on working. _Added 27 December
  2026 after a test showed one panel's failure emptied the whole screen; for the owner
  to confirm._

---

## 7. Operational requirements

- **OPS-01 Portable app folder.** Named by version (e.g. `app-1.4.0`), copied onto each
  laptop; no installer.
- **OPS-02 User data folder** in `%LOCALAPPDATA%` by default, overridable in a settings
  file. Layout: `models/`, `user.sqlite`, `datasets/`, mapping, climatology, `logs/`.
- **OPS-03 Launcher.** Starts the service on 127.0.0.1 at the fixed port and opens the
  browser named in the settings file ([Edge, proposed]) with the analyst's normal profile;
  if the service is already running, it only opens the browser.
- **OPS-04 Upgrade and rollback.** Upgrade by hand, side by side with the old folder for
  rollback; first start backs up `user.sqlite`, then migrates it. **Rollback:** close the
  new version, restore the pre-migration `user.sqlite` backup (launcher option), start the
  old folder. The old version's launcher option "reset browser data" deletes the app's
  IndexedDB database, after which the pre-upgrade export is imported. A version that finds
  a dataset written in an unknown format marks it stale and offers a rebuild.

---

## 8. Verification requirements

How verification and validation are organised is in `docs/vv-strategy.md`. These are
the requirements on testing:

- **V-01 Merge gates (all blocking):** lint and formatting; type checks (Python: Ruff plus
  strict mypy or Pyright for our code and the helper library, warnings only for
  scientists' model scripts; TypeScript: strict mode plus ESLint); unit tests; Playwright
  end-to-end tests of the business processes; contract tests against the mock; tour
  completeness (FR-40). **Contract tests against the real service** are blocking for
  each contract area the service implements, from the first real-service PR; areas not
  yet implemented are skipped and reported, and the list of skipped areas only shrinks.
- **V-02 Coverage** is reported, not enforced; the trend per PR is watched.
- **V-03 Enrichment correctness.** JS enrichments are tested against golden datasets
  with Python reference results.
- **V-04 Ingest.** A synthetic generator matching the real layout ([N] packs with per-pack file
  sequences, offset starts, file boundaries, UTC timestamps, quarantinable rows) drives
  ingest tests and rebuild determinism (NFR-07). The `align` function is tested as a
  component, including readings at chunk edges, ties and packs starting late.
- **V-05 Model resilience.** Deliberately bad models (hang, crash, leak, wrong shape,
  cycle and the other behaviours from Spike 5).
- **V-06 End-to-end journeys** include: first run with an empty catalogue, the first-run
  tour and a trip import; import with quarantined rows; open a dataset and preset;
  explore, filter, replay and select; annotate and export; compare two contexts;
  register a model and rebuild; a changed-but-unregistered model blocking a build; cold
  start; delete and re-import a trip; import a duplicate trip; cancel an import; back up
  and restore; upgrade and roll back. The three task presets are acceptance tests;
  planted demo features must be found.
- **V-07 Performance.** Year-sized runs weekly on CI and before each release, read as a
  trend; a check on a real laptop before each release.
- **V-08 Upgrade:** side-by-side folder upgrade, `user.sqlite` backup and migration,
  browser storage migration, rollback (OPS-04).
- **V-09 Export:** annotation CSV and GeoJSON round-trip; PNG export includes the footer.
- **V-10 Scientist material.** Example model source files and the training script run in
  CI against the helper library and its command-line tool.
- **V-11 Journeys outside the browser** (command-line registration, backup and restore,
  upgrade and rollback) are scripted end-to-end tests that drive the launcher, the
  command-line tool and the file system, then Playwright. They run on a Windows runner
  [windows-2022, proposed] weekly and before each release; real-service contract tests run
  on Linux and Windows.
- **V-12 Release evidence.** Each release produces a **release report** tied to the build
  hash, listing every current requirement with its verification method and links to the
  evidence that its tests passed in that build, and flagging any requirement verified by
  test with no test or a failing or skipped test; plus a **software bill of materials** and a **licence scan** of all dependencies.
- **V-13 Independent expected answers.** Numeric answers (stored rows, overview
  levels, filters, climatology comparison, alignment, enrichments) are verified against
  expected values worked out independently of the implementation, not recorded from it.
  Not yet covered this way (`docs/vv-strategy.md`, VV-15): models other than the
  example models (V-14).
- **V-14 Example model reference results.** Each example model shipped with the
  scientist guide has stated reference inputs, expected outputs and tolerances, and a
  test that checks them (`docs/vv-strategy.md`, VV-02 to VV-04).

---

## 9. Open questions

- Real CSV headers per pack, how a pack is identified in its files or folder (assumed
  for now, by the owner's choice: the file-name prefix before the sequence number names
  the pack), and how file sequence numbers are written in the names
  (used to order files within a trip).
- Sensor packs (decision record 0007): whether a manual annotation can belong to one
  pack or always to all (built: manual annotations carry no pack [proposed]); whether
  model annotations from per-pack models carry their pack (built: they do [proposed]);
  whether a filter may ever compare packs (today a filter tests one row, so it cannot).
- Climatology variables and definitions, from the scientists, before Spike 8.
- Climatology depth: the owner expects analysts to ask for horizontal slices through the
  ocean on the map. From 31 December 2026 a climatology with depth levels is accepted,
  served by level and compared by nearest level (FR-67, decision record 0012), built
  ahead of the scientists' file on a synthetic one. The map's climatology overlay draws
  the level the analyst chooses. The file's real shape and the lookup rule are still to settle with the scientists.
- Still [proposed] after the owner's review of 25 December 2026: for the scientists,
  FR-67 and FR-72; for the customer once real files arrive, FR-69; for real data and
  hardware, FR-73, FR-75, FR-76 and FR-80; for the analysts, FR-77.
- **The 31 days of FR-34 are reopened** (owner, 25 December 2026): a single trip is
  expected to be several months long, so an exact filter cannot cover a whole trip.
  FR-74 stays proposed until this is settled. Built today: only the part of the window
  inside the trip is measured, and exactly 31 days is allowed.
  Until the owner decides, 31 days stays the working limit and FR-34 is unchanged.
  Measured on synthetic data, an 8-month dataset with two packs
  (`docs/spikes/import-performance.md`; decision record 0011): exact filtering over 31
  days took 10.5 s, against the 5 s of NFR-02, and a filter over the raw rows of the
  whole trip took 78 s. So the limit as it stands already misses NFR-02 on a
  long trip, and lifting it would miss by more.
- FR-50 names one dataset, window and context in the status footer; with several
  contexts the app shows the first. To decide which is right.
- Whether the three repeated tasks can all be expressed as presets: walkthrough with
  analysts.
- Relative-context chains: deferred.
- All [proposed] values to be confirmed by the owner; reference hardware (NFR-01) and
  support term (NFR-13) to be set.
- Traceability to sources: section 11 names each requirement's source. Requirements
  whose only source is the founding draft are still to be confirmed with an analyst or a
  scientist, and every priority there is [proposed].

## 10. Deliberate exclusions

Live ingest; security and authentication; multi-user access; full-resolution display of
long windows; server-side storage of view-time enrichment results; mandatory review or
sandboxing of scientist models (scientists are trusted); GDAL; DuckDB; segment sets
(deferred); an installer, Windows service, tray app or automatic updates; export of
observation data; IE11 and Edge Legacy; CSV upload or drag-and-drop import; a
diagnostics-bundle button; capturing browser errors into server logs; analysts editing
model annotations; automatic backups.

---

## 11. Priorities and sources

**Every priority in this section is [proposed]** until the owner signs it off. None has
been reviewed by an analyst or a scientist. The section covers the functional,
non-functional and operational requirements. Constraints (CON) are given, architecture
items (AR) are design decisions traced to decision records and spikes, and verification
requirements (V) are about how the work is checked; none of those is prioritised here.

| Priority | Meaning | Count |
|---|---|---|
| Must | Without it an analyst cannot find and characterise features in a trip, a scientist cannot add a model, or data could be wrong or lost | 65 |
| Should | Clear value, but the work can go on without it; the first place to simplify | 28 |
| Could | Convenience or polish; a candidate to remove if it costs upkeep | 4 |

**What the owner said** (interview, 26 December 2026). The priorities were first
proposed without the owner, then regraded from five answers:

1. Analysts doing real work, scientists running models, the whole path end to end and
   the company trusting the result are **all essential** for the first release.
2. Presets, saved queries, data-of-interest records and session restore are **all
   wanted**; none is to be given up for another.
3. Asked what they would be least sorry to lose, the owner chose the **demonstration
   tools**, over onboarding and polish, and over analysis in the browser.
4. On months of data, **speed comes first**: bucket filtering is enough for long
   periods, and exact filtering keeps its 31-day limit.
5. Models change **a few times a year**: versions and checks before a model is accepted
   are essential; partial builds are not.

The trend: **the owner values the features.** Savings are to be found in demonstration
tools, simpler code, documents and tests, and not by removing what analysts and
scientists use. The "Basis" column says how far each priority rests on those answers:

| Basis | Meaning | Count |
|---|---|---|
| Owner, answer n | The answer speaks to this requirement | 11 |
| Follows the owner's trend | Not asked about, but graded as the answers point: a feature a user would use is at least Should | 7 |
| Proposed | The author's judgement alone | 79 |

A requirement that bundles parts of different priority takes the priority of its main
part, and the note names the part that differs. Such requirements are candidates to
split; a split adds new IDs and keeps the old one.

**Sources.** "Founding draft" is version 1.0 of this document (10 December 2026), written
from design work and two reviews before any analyst or scientist had used the software
(`docs/history.md`). A requirement whose only source is the founding draft **has not been
traced to a user**: 46 of the 97 below are in that position, and 5 more
came from a review for gaps and were raised by no user. "Owner" is a dated decision of the project owner.
"System specification" means the behaviour was first written down in `docs/spec/` from
what the software did. Spikes are in `docs/delivery-plan.md` §6.

| ID | Requirement | Priority | Basis of the priority | Source | Note |
|---|---|---|---|---|---|
| FR-01 | Choosing a trip | Must | Proposed | Founding draft; Owner, 18 December 2026 (browse anywhere on the PC) |  |
| FR-02 | Trip preview | Must | Proposed | Founding draft; Owner, 21 December 2026 (quick look) | The size estimate and the free-space warning are Should. |
| FR-03 | Trip identity and duplicates | Must | Proposed | Founding draft |  |
| FR-04 | Import pipeline | Must | Proposed | Founding draft; Spike 4 |  |
| FR-05 | Sensor packs | Must | Proposed | Decision record 0007 (owner) |  |
| FR-06 | Row quarantine | Must | Proposed | Founding draft |  |
| FR-07 | Source retention | Must | Proposed | Founding draft |  |
| FR-08 | Completion never takes the screen | Should | Proposed | Founding draft | The need is to learn that an import ended; how it is announced is free. |
| FR-09 | Job control | Must | Proposed | Founding draft | Cancel is Must for long trips. Queuing a second build is Should. |
| FR-10 | Builds and partial builds | Should | Owner, answer 5 | Founding draft | Models change a few times a year. |
| FR-11 | Stale datasets | Must | Proposed | Founding draft; Owner, 24 December 2026 (which datasets a registry change marks) | Follows from "nothing is changed silently". |
| FR-12 | Climatology comparison | Must | Proposed | Founding draft; Spike 8 | Named in the purpose. |
| FR-13 | Dataset catalogue | Must | Proposed | Founding draft; Decision record 0009 (owner) | Loaded or not loaded is Should. |
| FR-14 | Relabel and delete | Must | Proposed | Founding draft | Keeping annotations of a deleted dataset is Should. |
| FR-15 | Backup and restore | Must | Proposed | Founding draft; Owner, 24 December 2026 |  |
| FR-16 | Climatology | Must | Proposed | Founding draft; Spike 8 | Reload without a restart is Could. |
| FR-17 | Parameter mapping | Should | Proposed | Founding draft; Owner, 17 December 2026 (no unit conversion) | The owner expects sensors and media to change little, so editing the mapping will be rare. |
| FR-18 | Basemap | Must | Proposed | Founding draft |  |
| FR-19 | Model descriptor and provenance | Must | Owner, answer 5 | Founding draft; Owner, 24 December 2026 | Versions and checks before a model is accepted. |
| FR-20 | Registration and registry changes | Must | Owner, answer 5 | Founding draft; Owner, 24 December 2026 | Reverting to an earlier registered version is Could (proposed): re-registering the old script does the same. |
| FR-21 | Registration isolation and timing | Must | Owner, answer 5 | Founding draft |  |
| FR-22 | Chunked execution and scope | Must | Proposed | Founding draft; Decision record 0007 (owner) |  |
| FR-23 | Data passing and alignment | Must | Proposed | Decision record 0007 (owner) |  |
| FR-24 | When models run | Must | Proposed | Founding draft | Cold start as a trigger follows FR-28. |
| FR-25 | Isolation | Must | Proposed | Founding draft; Spike 5 |  |
| FR-26 | Model development | Must | Proposed | Founding draft |  |
| FR-27 | Reference data for models | Should | Proposed | Founding draft | Models must reach climatology. That it is through the EDR interface is a design choice. |
| FR-28 | Cold start | Could | Proposed | Founding draft | Not covered by the interview. With models changing a few times a year, rerunning from a chosen time will be rare. It is the widest optional feature: the variant runs through queries, the catalogue, jobs and every panel. |
| FR-29 | Contexts | Must | Proposed | Founding draft; Decision record 0009 (owner) | Relative contexts are Could: chains are already deferred, and a second absolute context covers most comparisons. |
| FR-30 | Time window | Must | Proposed | Founding draft; Decision record 0009 (owner); Owner, 24 December 2026 (gestures) | Typed times and the slider are Must. Wheel and drag gestures are Should. |
| FR-31 | Resolution display | Must | Proposed | Founding draft | An analyst must know when values are summaries. |
| FR-32 | Filter Builder | Must | Proposed | Founding draft; Decision record 0005 and Decision record 0009 (owner); Owner, 24 December 2026 (missing values, invalid filters); Spikes 1 and 3 | Groups to any depth are Should. |
| FR-33 | Parameter slider panel | Should | Proposed | Founding draft; Decision record 0009 (owner) | A quicker way to do what FR-32 already does. |
| FR-34 | Exact filtering on overview levels | Should | Owner, answer 4 | Founding draft; Owner, 24 December 2026; reopened by the owner, 25 December 2026 | Speed first: bucket filtering is enough for long periods, and exact filtering keeps its 31-day limit. |
| FR-35 | Panels | Must | Proposed | Founding draft; Decision record 0009 and Decision record 0010 (owner); Spike 7 | Timeline, Scatter plot, Map, Data table and Annotations are Must. Statistics follows FR-43. Canvas fallback is Could. |
| FR-36 | Derived parameters | Must | Proposed | Founding draft | Named in the purpose: models become first-class data. |
| FR-37 | Display conventions | Should | Follows the owner's trend | Founding draft; Owner, 24 December 2026 (zone-less times are UTC) | Units and UTC are Must. |
| FR-38 | Undo | Should | Follows the owner's trend | Founding draft |  |
| FR-39 | Keyboard shortcuts | Should | Follows the owner's trend | Founding draft |  |
| FR-40 | Guided walkthroughs | Should | Follows the owner's trend | Founding draft | The completeness test makes every panel change touch a tour; that test is a candidate to simplify, the tours are not. |
| FR-41 | Replay | Must | Proposed | Founding draft | Named in the purpose. |
| FR-42 | Replay display | Should | Proposed | Founding draft |  |
| FR-43 | Browser enrichments | Should | Follows the owner's trend | Founding draft; Spike 9 |  |
| FR-44 | Contiguous runs | Must | Proposed | Founding draft | A correctness rule wherever FR-43 exists. |
| FR-45 | Creating annotations | Must | Proposed | Founding draft; Spike 1 |  |
| FR-46 | Notes and tags | Must | Proposed | Founding draft; Owner, 24 December 2026 (tag case) | Rename and merge are Could. |
| FR-47 | Model annotations | Must | Proposed | Founding draft |  |
| FR-48 | Presets | Should | Owner, answer 2 | Founding draft | The owner wants presets, saved queries, data-of-interest records and session restore all kept. Whether the three tasks fit presets is still open (section 9). |
| FR-49 | Browser persistence | Must | Proposed | Founding draft | Export and import are the only backup of browser-held work. |
| FR-50 | Status footer | Should | Proposed | Founding draft | What it shows with several contexts is open (section 9). |
| FR-51 | Status panel | Must | Proposed | Founding draft | The only view of a long build. |
| FR-52 | Server logs | Must | Proposed | Founding draft |  |
| FR-53 | Client errors | Should | Proposed | Founding draft |  |
| FR-54 | Copy state | Should | Follows the owner's trend | Founding draft | A fifth way to keep a view, beside the four of FR-48. |
| FR-55 | Panel images | Should | Proposed | Founding draft |  |
| FR-56 | Annotation export | Must | Proposed | Founding draft | The only way results leave the app. One of the two formats would do. |
| FR-57 | No observation export | Must | Proposed | Founding draft | A boundary, not a feature. |
| FR-58 | Trace events and inspect routes | Could | Owner, answer 3 | Decision record 0008 (awaiting sign-off); Owner, 19 December 2026 | The owner ranks demonstration tools lowest. Serves demonstration and review, not analysis. |
| FR-59 | Saved queries (favourites) | Should | Owner, answer 2 | Owner, 24 December 2026 (decided in discussion) | See FR-48. |
| FR-60 | Data-of-interest records | Should | Owner, answer 2 | Owner, 24 December 2026 (decided in discussion) | See FR-48. |
| FR-61 | Session restore | Should | Owner, answer 2 | Owner, 24 December 2026 (decided in discussion) | See FR-48. |
| FR-62 | Window bounds | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-63 | Overview buckets | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-64 | Bucket position | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-65 | Circular and categorical statistics | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-66 | Bucket filtering | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-67 | Climatology lookup and anomaly | Must | Proposed | System specification; waits for the scientists |  |
| FR-68 | Gaps | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-69 | Trip file layout | Must | Proposed | System specification; waits for real files |  |
| FR-70 | Resolution of last resort | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-71 | Alignment details | Must | Proposed | System specification; confirmed by the owner, 25 December 2026 |  |
| FR-72 | Enrichment definitions | Should | Proposed | System specification; waits for the scientists | Follows FR-43, part by part. |
| FR-73 | Size limits | Should | Proposed | System specification; waits for real data and hardware |  |
| FR-74 | Measuring the exact-filter limit | Should | Owner, answer 4 | System specification; waits for FR-34 | Follows FR-34. |
| FR-75 | Checking the clock assumption | Should | Proposed | Gap review, 24 December 2026 (not raised by a user); waits for real data | Not built. |
| FR-76 | Implausible positions | Could | Proposed | Gap review, 24 December 2026 (not raised by a user); waits for real data | Not built. |
| FR-77 | Annotation content | Must | Proposed | Gap review, 24 December 2026 (not raised by a user); Owner, 25 December 2026 (area in the CSV); waits for the analysts |  |
| FR-78 | Local time | Should | Follows the owner's trend | Gap review, 24 December 2026 (not raised by a user); confirmed by the owner, 25 December 2026 | Not built. Follows the local-time switch of FR-37. |
| FR-80 | Housekeeping | Could | Proposed | Gap review, 24 December 2026 (not raised by a user); waits for the lab PC | Partly built. |
| NFR-01 | Reference configuration | Must | Proposed | Founding draft |  |
| NFR-02 | Window performance | Must | Proposed | Founding draft; Spikes 1, 2, 3 and 6 |  |
| NFR-03 | Import performance | Must | Proposed | Founding draft; Spikes 3 and 5 | Written for a year in one trip; the owner now expects trips of several months. |
| NFR-04 | Offline portable install | Must | Proposed | Founding draft; Spike 10 |  |
| NFR-05 | User data survives upgrades | Must | Proposed | Founding draft |  |
| NFR-06 | Model resilience | Must | Proposed | Founding draft |  |
| NFR-07 | Determinism | Must | Proposed | Founding draft |  |
| NFR-08 | Browser support | Must | Proposed | Founding draft | Canvas fallback without WebGL is Could. |
| NFR-09 | Local binding | Must | Proposed | Founding draft |  |
| NFR-10 | Port in use | Should | Proposed | Founding draft |  |
| NFR-11 | Local-request guard | Must | Proposed | Founding draft |  |
| NFR-12 | Pinned dependencies | Must | Proposed | Founding draft; Owner, 25 December 2026 |  |
| NFR-13 | Runtime lifetime | Should | Proposed | Founding draft |  |
| NFR-14 | Performance as a tracked risk | Should | Proposed | Founding draft |  |
| NFR-16 | Panel resilience | Must | Proposed | Client tests, 26 December 2026 (not raised by a user) |  |
| OPS-01 | Portable app folder | Must | Proposed | Founding draft |  |
| OPS-02 | User data folder | Must | Proposed | Founding draft |  |
| OPS-03 | Launcher | Must | Proposed | Founding draft |  |
| OPS-04 | Upgrade and rollback | Must | Proposed | Founding draft | The "reset browser data" launcher option is Should. |

Withdrawn requirements (FR-79, NFR-15) have no priority.
