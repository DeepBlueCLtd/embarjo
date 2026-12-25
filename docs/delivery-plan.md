# Delivery plan

**Status:** Draft, 10 December 2026; work breakdown (§8) and parallel delivery (§9)
added. Companion to `docs/srd.md` v1.1. This document holds how the work is delivered;
requirements live in the SRD. IDs (including milestone `M` and work package `WP` IDs)
follow the SRD's ID rules.

---

## 1. Repository and communication

- **D-01 Repository.** A GitHub repository, **private at first**, made public once the
  project has settled. Customer, programme and personal names and real data are kept out
  of all commits from the first commit, because the whole history becomes public. The
  content check in D-02 applies to every document before its first commit.
- **D-02 Project site (GitHub Pages)** for the customer's analysts and scientists and for
  the team and stakeholders: the project's aims, **PR previews**, a preview of **main**,
  a **glossary**, the **SRD and decision records**, the **verification and validation
  strategy with the latest release report** (`docs/vv-strategy.md`), and a **blog** with
  a post for each large feature. Previews run on the **mock backend** with synthetic data,
  labelled as such on every screen. Pages on a private repository needs a paid plan, and
  the site itself may still be public; confirm before publishing. Documents are published
  only after a **content check** (no customer, programme or personal names, no real data)
  and owner approval.
- **D-03 Blog posts** are drafted in the feature's PR and embed a live, retained PR
  instance, so each post keeps showing what it describes.

## 2. Documentation

- **D-04 Analyst guide:** one source, published on the site and bundled in the app
  (offline). The guided walkthroughs (SRD FR-40) complement it.
- **D-05 Feedback during dogfooding:** analysts record issues as screenshots and
  observations in a Word **feedback table**, with the status footer visible and the
  "Copy state" string pasted; triaged weekly.
- **D-06 Scientist guide:** a written guide on the site plus **example model source files
  shipped with the app**; the examples run in CI. A **training script** walks scientists
  step by step through writing, testing and registering a model. It is a plain Python
  file with `# %%` cell markers: it runs from the command line and, in VS Code with the
  Python and Jupyter extensions, cell by cell in the Interactive Window. `ipykernel` is
  included in the embedded Python for this purpose only; no Jupyter server or notebook UI
  is shipped. It is for learning only: real models are Python source files written in a
  text editor.
- **D-07 Maintainer documentation:** markdown in the repository beside the code:
  `docs/architecture.md`, `docs/glossary.md`, subsystem architecture documents,
  documents for significant components, and navigation help pointing developers to the
  right files. Source code itself is not documented there. A CI check verifies that every
  file path the docs mention exists. Diagrams are Mermaid in markdown.
- **D-08 Terminology:** the glossary uses **trip** for one outing's recorded data and
  uses no other term for it.
- **D-09 AI contributions record:** `docs/ai-contributions.md` (see `CONTRIBUTING.md`).
- **D-15 System specification** (owner's direction, 17 December 2026): a clean-room,
  behaviour-only specification in `docs/spec/`, from which the system could be
  reimplemented without its source code: JSON Schemas for data, typed operations with
  pre- and postconditions, numbered pseudocode with worked examples, Mermaid diagrams,
  and language-neutral conformance fixtures that CI runs against the client, the mock and
  the service. Written one slice at a time; the Filter Builder is the pilot (decision
  record 0004). A pull request that changes a specified behaviour updates its slice.

## 3. Build approach and order

- **D-10 Mock-first.** The **whole UI is built first against the mock backend, to
  production standard** with the full test regime, giving a fully interactive site that
  shows every user interaction, data flow and capability. The real service follows, held
  to the same contract (decision record 0002, item 1, accepted risk).
- **D-11 Build order:** shell, contexts and time slider; plot; map; data table and
  annotations Gantt; parameter slider panel and Filter Builder; enrichments and presets.
  Each panel ships with its tour. This is the **priority order**; work packages run in
  parallel where §9 allows, and the import and catalogue screens (WP-25) are built
  alongside the panels because the first V-06 journey needs them.
- **D-12 Demo data for the mock:** several small trips (hours to a few days), including a
  mid-latitude and a far-north one; **planted features with ground truth**, plus awkward
  cases (three packs, one starting late, a gap between files, an overlap at a file boundary,
  quarantinable rows). Demo annotations and a cold-start variant are produced through the
  mock's own import and model paths, not written directly. Visitor state is kept in the
  browser, **separately per PR preview**, with a visible **reset demo** button.
- **D-13 Stakeholder walkthrough** (owner's direction, 12 December 2026; replaces the
  first in-app dialog): a **separate page** of the client build, `walkthrough.html`,
  over the **same API contract**, so it runs on the mock (project site, PR previews)
  and on the real service (`/app/walkthrough.html`). The app's menu opens it.
  - It draws the **sub-systems** of the app: analyst client, scientist command line,
    service API, climatology, catalogue and model registry, job queue and build worker,
    dataset store, trip CSV folder, import and verification, model runner, overview
    levels.
  - The presenter walks stakeholders through one **information process** at a time
    (a trip is imported; the analyst explores a trip; a scientist registers a model and
    a stale trip is rebuilt). A **Next** button (or a presentation clicker: right arrow,
    Page Down, Space) sets the pace; there is no auto-play.
  - Each step shows **messages travelling between components** along right-angled
    connectors with rounded corners, with what they carry; each component doing work
    **glows** and carries a **label** saying what it is doing; a short narration
    explains the step.
  - Each process shows **only the components it uses**: the others fade out and the
    rest move into a simpler two-row layout (animated). The page is shallow enough to
    present from a tablet held landscape without scrolling (feedback, 12 December
    2026; tablets are still not a target device).
  - Every step says where its content comes from. **Live:** made by a real request when
    Next was pressed. **Recorded:** observed from a real job and shown at the
    presenter's pace. **Explanation only:** no request behind it. On the mock, builds
    pause at each stage with a mock-only instrumentation hook (the mock's README, not
    the contract), so every build stage is live. The real service has no such hook: its
    build stages are recorded from the job's progress messages, and stages that finished
    between two polls are shown as explanation only. On the real service the import
    scenario rebuilds a trip already imported, and registration is explained, not run
    (registry changes come only from the helper command line).
  - It is removed when [the real service is accepted, proposed]. Acceptance: Playwright
    tests step through every scenario on the mock and check the step order, that each
    step has working components with labels, and that the build stages are live.
- **D-16 Verification environment** (owner's direction, 19 December 2026; decision record
  0008, VV-14): the real service and build worker in the browser on synthetic trips,
  published per target on the project site under `verify/`, beside the stakeholder
  walkthrough, which stays. Built in five pull requests: (1) trace events and inspect
  routes (FR-58), the job runner seam, the Pyodide transport, contract tests on that
  target and the site build with vendored Pyodide; (2) the page: process bar, diagram,
  message log, client placeholder panels, file and model inspectors, import in 11 steps;
  (3) SQLite and NetCDF inspectors, live specification checks, the journey in CI, the
  iPad layout; (4) add a model and rebuild, and the hung model; (5) the analyst query.
  All five steps are built (2 to 5 in one pull request, at the owner's request).
  Added afterwards at the owner's request (20 December 2026): a fifth process, layouts
  and favourites, showing what the client keeps in the browser's database.
- **D-17 Model documents** (owner's direction, 25 December 2026): scientists document
  each model so that it can be reimplemented in Python and verified from the document
  alone. `docs/models/README.md` is the how-to guide, `docs/models/template.md` the
  template, and each demo model has a document there with verification cases in
  `docs/models/cases/`, whose expected values are worked out by hand and not recorded
  from the model. All are published on the project site. Acceptance: a test fails if a
  demo model has no document, if a document departs from the template or disagrees with
  the model's descriptor, or if the model's answers differ from a documented case.
  Not yet decided: where documents for scientists' own models are kept, and whether
  registration requires one.

## 4. Packaging and release

- **D-14 Releases** are tags on main with semantic versions (see `CONTRIBUTING.md`); the
  version names the portable folder (SRD OPS-01). Each release publishes the release
  report, bill of materials and licence scan (SRD V-12).

## 5. Dependencies on others

| Item | From | Needed for |
|---|---|---|
| Real CSV headers per pack, pack identification and file numbering format | Customer | Synthetic generator fidelity; property naming; ordering files in a trip |
| Climatology variables and definitions | Scientists | Spike 8; SRD FR-12, FR-16, FR-17 |
| Model definition documents with reference inputs, outputs and tolerances | Scientists | Model verification (`docs/vv-strategy.md`) |
| A representative laptop | Customer | Reference configuration (SRD NFR-01) |
| Agreement on the level of formal testing | QA | `docs/vv-strategy.md` VV-11 |

## 6. Research spikes (results, 10 December 2026)

Throwaway code, timeboxed, one finding each. Measured on a 4-vCPU Linux cloud machine
with synthetic data on an assumed layout.

| Spike | Result | Underwrites (SRD) | Conditions carried forward |
|---|---|---|---|
| 0 Synthetic data | Pass | V-04, D-12 | Regenerate for N packs with the same columns, per-pack file sequences and quarantinable rows |
| 1 CQL2 + SQLite | Pass, 3 conditions | FR-32, FR-34, FR-45, NFR-02 | Own CQL2→SQL; POST CQL2-JSON; re-run on our service (AR-02) |
| 2 Large window into browser | Pass, 3 conditions | NFR-02, AR-05, AR-08 | 200 000 rows per context across packs; columnar format; one query at a time |
| 3 SQLite at year scale | Pass with conditions | AR-03, AR-05, NFR-03 | Overview levels; exact long filtered views too slow beyond about a month |
| 4 Jobs | Pass only with own job layer | FR-04, FR-09, FR-10, FR-28 | Job layer re-hosted in our service (decision 0001) |
| 5 Chunked runner | Pass with conditions | FR-05, FR-22, FR-23, FR-25, NFR-03 | Re-run on the one-row-per-pack layout with time-based chunks, per-pack and multi-pack models (decision 0007) |
| 6 Plot rendering | Pass (uPlot + own code) | FR-31, FR-35, FR-55 | Vendor uPlot; keep y-range on level switch |
| 7 OpenLayers projections | Pass with conditions | FR-35 Map, C-09 | Own clipping and graticule; canvas fallback |
| 8 Climatology via EDR | Not started | FR-12, FR-16, FR-17 | Waits for the scientists' variable list; time-boxed (decision 0001) |
| 9 JS enrichment | Pass with conditions | FR-43 | Save centroids; own rolling code; NaN contract; Arquero not used |
| 10 Offline Windows 10 | Prepared, not run | NFR-04, NFR-14 | Indicative only, not a gate |

## 7. Risks

- **R-01** Spike 8 (climatology via EDR) is blocked on the scientists' variable list;
  SRD FR-12, FR-16 and FR-17 rest on it. Mitigation: time-box and xarray fallback.
  Spike 8 ran on synthetic data on 19 December 2026 and took the fallback (ADR 0006):
  install and validation work today against the mapping's variables; what remains is
  checking the scientists' real file (depth levels, size: spec OQ-23, OQ-24).
- **R-02** No representative target hardware yet; NFR-02/03 and Windows behaviour are
  unproven (NFR-14). Mitigation: weekly Windows runs (V-11), laptop check before release.
- **R-03** Backend spike results were measured on pygeoapi-hosted code (SRD AR-02).
- **R-04** Mock-first build (D-10): real-backend issues surface later. Accepted
  (decision 0002); contained by shared contract tests.
- **R-05** Browser-held analyst data can be lost (decision 0002); safeguards in SRD
  FR-15, FR-49, NFR-05, OPS-04.
- **R-06** The mock is a full second implementation to maintain (decision 0002).
- **R-07** No authentication on the local service; mitigated by SRD NFR-11.
- **R-08** One tech lead through the support term; maintainer documentation (D-07) must
  let a second person take over.
- **R-09** Parallel agent lanes (§9) outrun the owner's review and sign-off. Mitigation:
  at most the concurrency in §9.5; contract and stored-format changes serialised.
- **R-10** The mock and the service drift apart on behaviour the contract does not pin
  down (CQL2 edge cases, overview-level maths, job timing). Mitigation: shared test
  vectors in `contracts/` (WP-06), contract settled during M1 (§9.4).

## 8. Work breakdown

The work is cut into **work packages** (WP), each one or a few PRs, grouped under
**milestones** (M) that act as gates. Paths are the planned layout of
`docs/architecture.md` §2. *Flow* is the workflow from `CONTRIBUTING.md`: **spec** =
spec-kit (changes an interface, a stored format or the panel set), **issue** = an issue
with acceptance tests. *Size* is a rough relative guess (S, M, L) for scheduling only.
Every WP ends with its tests citing SRD IDs, its docs updated, and, for panels, its tour.

### 8.1 Milestones

| ID | Milestone | Exit criteria |
|---|---|---|
| M0 | Foundations | All merge gates (V-01) run on an empty client and mock; one unit test per language, one contract test and one Playwright test pass and cite IDs; the matrix generator, path check and a PR preview work |
| M1 | Walking skeleton on the mock | A PR preview shows a seeded synthetic trip in a plot with the time slider and replay; contract tests for contract §1–§3 pass on the mock; `[verify]` items settled (contract v0.4) |
| M2 | Whole UI on the mock (D-10 gate) | Every V-06 journey that does not need the launcher passes on the mock; planted features found; tour completeness passes; contract tests pass on the mock for all of §1–§4; the stakeholder view's acceptance test passes (D-13) |
| M3 | Real service | Contract tests blocking on the real service (Linux and Windows); V-06 journeys pass on it; AR-02 re-validation done; NFR-02/03 trends recorded (NFR-14) |
| M4 | Packaging and Windows | Portable folder runs offline on the Windows runner; V-08 and V-11 journeys pass; release report, bill of materials and licence scan produced (V-12) |
| M5 | Release 1.0 | Dogfooding feedback triaged (D-05, VV-10); laptop check (NFR-01, V-07); stakeholder view removed once the real service is accepted (D-13) |

### 8.2 M0 Foundations

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-01 | Workspaces and merge gates: pnpm and uv workspaces, TS strict and ESLint, Ruff, type checker (ADR: mypy or Pyright), TS unit-test runner, CI with lint/format/type/unit gates, hash-locked dependencies, duplicate-code detector, licence scan | V-01, V-02, NFR-12 | — | root config, lockfiles, `.github/workflows/` | spec | M |
| WP-02 | Docs path check and Mermaid check | D-07 | WP-01 | `tools/` | issue | S |
| WP-03 | Requirement-to-test matrix generator; sets the citation format (ADR) for pytest, TS unit tests and Playwright; flags uncited requirements | VV-08, V-12 | WP-01 | `tools/` | spec | M |
| WP-04 | Project site: Pages workflow, per-PR and main previews on the mock with isolated visitor state, synthetic-data banner, published SRD, ADRs, glossary, V&V strategy, blog skeleton. Confirm the Pages plan first (D-02) | D-02, D-03 | WP-01 | Pages workflow, site sources | issue | M |
| WP-05 | Synthetic trip generator (from Spike 0): per-sensor file sequences, offset starts, boundary gap, overlap and exact repeats, quarantinable rows, mid-latitude and far-north trips, planted features with a ground-truth file, year-scale mode for performance. Header layout configurable until the customer's headers arrive. Decides where it runs (§10 item 4) | V-04, D-12, CON-03 | WP-01 | `tools/` | issue | M |
| WP-06 | Contract package: JSON Schemas for every contract resource, generated TS types, the transport interface (architecture §4.2), shared fixtures and **shared test vectors** (CQL2 cases, overview-level maths, pairing) for both implementations | AR-09, contract §1–§4 | WP-01 | `contracts/` | spec | M |
| WP-07 | Contract-test harness (ADR: language and runner): one suite with adapters for the mock in-process and the service over HTTP; real-service runs skipped and reported (V-01). Reference pattern: the barge-monitor demonstrator's server-neutral contract suite, run against a JS stand-in and a Python server | V-01, AR-09 | WP-06 | `contracts/` | spec | M |

### 8.3 M1 Walking skeleton on the mock

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-10 | Mock core: route registration per module (no central route list), landing, conformance, OpenAPI, collections, queryables, error shape, guard emulation, store interface over IndexedDB with per-preview namespace and reset (D-12), mock README | C-14, AR-09, contract §1, §3 | WP-06, WP-07 | `mock/` core | spec | M |
| WP-11 | Mock import pipeline: virtual folder tree of demo trips; `fs-list`, `trip-preview`; sequencing, continuity, quarantine, pairing, hash-derived ids, overview levels for all three kinds; `datasets` collection; seeded import of demo trips on first load | FR-01–06, AR-05, D-12 | WP-10, WP-05 | `mock/` import | spec | L |
| WP-12 | Mock observation queries: `observations` and the four levels, all parameters including `variant`, `f=json` and `f=arrow`, CQL2-JSON evaluator, bucket filter mode, `raw-filter`, 400 naming operators | FR-32, FR-34, contract §2.2–§2.3 | WP-10 (WP-11 for real data; fixtures until then) | `mock/` query | spec | L |
| WP-13 | Client shell core: ADRs for state management and docking library; the **full context schema** (dataset, window, filters, mask, selection, variant, cursor); panel, tour and shortcut registries by discovery; layout; themes; status footer; error notice; help menu; tour framework and the tour-completeness test; undo of browser-held state | C-01, FR-29, FR-37–40, FR-50, FR-53 | WP-01, WP-06 | `client/` shell | spec | L |
| WP-14 | Data layer: transport chosen at start-up, one-query queue, raw-or-level rule, Arrow decoding (ADR), per-context window cache, conformance and queryables | C-02, AR-05, AR-08, contract §6 | WP-06, WP-13 (context schema); WP-12 to integrate | `client/` data | spec | M |
| WP-15 | Time slider, overview strip, replay controls, master clock, app-wide first-run tour | FR-30, FR-41, FR-42, FR-40 | WP-13, WP-14 | `client/` time | spec | M |
| WP-16 | Plot panel (first panel): vendored uPlot, time series, scatter, error bars, own raster scatter and lasso, searchable parameter pop-up, resolution label, y-range kept on level switch, colour by Z, PNG with footer, tour | FR-31, FR-35, FR-36, FR-55 | WP-13, WP-14 | `client/` plot | spec | L |

### 8.4 M2 Whole UI on the mock

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-20 | Mock job layer: async execution, status and progress, queue, cancel, pending resolution and `build-resolve`, survival across reload, disk-space failure, `system-status`, instrumentation hook (D-13) | FR-08–10, contract §4 | WP-11 | `mock/` jobs | spec | M |
| WP-21 | Mock catalogue processes: `trip-import` with `on_existing`, `dataset-rebuild`, delete, relabel, duplicate and reattach rules, missing-source simulation, stale flags | FR-03, FR-07, FR-11, FR-13, FR-14 | WP-20 | `mock/` catalogue | spec | M |
| WP-22 | Mock model runner in a Web Worker: JS models with the helper's descriptor and chunk interface, dependency order, failure and skip, hash mismatch, registry processes, stale marking, cold-start variants and `variant-delete`, demo models that find the planted features | FR-19–25, FR-28, AR-09 | WP-20, WP-40 | `mock/` models | spec | L |
| WP-23 | Mock annotations and tags: Part 4 transactions, 403 on model annotations, `orphaned`, `f=csv`, tags collection, rename and merge | FR-45–47, FR-56, contract §2.4–§2.5 | WP-10, WP-12 | `mock/` annotations | spec | M |
| WP-24 | Mock reference data: synthetic climatology over EDR (`position`, `area`, `cube`), ingest comparison, `climatology-install`, mapping file with `mapping-update` validation, basemap collections | FR-12, FR-16–18, contract §2.7–§2.8 | WP-11 | `mock/` reference | spec | M |
| WP-25 | Import and catalogue UI: folder picker and pasted path, preview, confirm, duplicate choice, progress, cancel, "new dataset ready", import summary, keep or discard, catalogue with states and badges, relabel, delete, rebuild now or later, cold-start dialog, variants, status panel | FR-01–03, FR-08–11, FR-13, FR-14, FR-28, FR-51 | WP-13; WP-20, WP-21 to integrate | `client/` import, catalogue | spec | L |
| WP-26 | Map panel: OpenLayers, toolbar, runtime projections including polar, own clipping, densifying and graticule, canvas fallback, track, basemap, climatology heatmap, annotations layer, area selection, tour | FR-35, C-09, NFR-08 | WP-13, WP-14; WP-24 for heatmap; WP-23 for annotations | `client/` map | spec | L |
| WP-27 | Data table panel: exact values, linked selection, tour | FR-35 | WP-13, WP-14 | `client/` table | spec | S |
| WP-28 | Filter Builder and chips, Parameter slider panel with histograms, mask rendering rules that every panel follows, bucket-mode and exact-mode labels | FR-32–34 | WP-13, WP-14, WP-12 | `client/` filters | spec | L |
| WP-29 | Annotations UI: create from a selection on slider, plot or map; note; tags drop-down with create, rename and merge; Gantt panel and non-temporal list; model annotations read-only; delete confirmation; CSV and GeoJSON export | FR-45–47, FR-56, V-09 | WP-16, WP-23; WP-26 for map areas | `client/` annotations | spec | L |
| WP-30 | Enrichment engine in a Web Worker (statistics, rolling, regression, correlation matrix, k-means with saved centroids), point budgets, NaN contract, contiguous runs, golden datasets with Python reference results; then panel integration | FR-43, FR-44, V-03 | Engine: WP-01 only. Integration: WP-16, WP-28 | `client/` enrichment | spec | M |
| WP-31 | Client persistence: IndexedDB with versioned migrations, `persist()`, "export all" and import, session restore, saved queries, data-of-interest records | FR-15, FR-49, NFR-05, C-05 | WP-13 | `client/` persistence | spec | M |
| WP-32 | Presets and Copy state: preset model, "save as", three shipped presets (needs the analyst walkthrough, §10 item 6), Copy state | FR-48, FR-54, VV-10 | WP-31; all panels for shipped presets | `client/` presets | spec | M |
| WP-33 | Stakeholder "how it works" view with mock command line | D-13 | WP-20, WP-22, WP-25 | `client/` stakeholder view | issue | M |
| WP-34 | Analyst guide, single source for site and offline bundle; shortcut cheat sheet | D-04, FR-39 | Panels as they land | `docs/` guide | issue | M |

### 8.5 Helper library and scientist material (M1 to M3)

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-40 | Helper interface spec: descriptor schema, chunk interface, parameter naming, units and metadata passing, NaN handling. Shared by Python models and the mock's JS models | FR-19, FR-22, FR-23 | WP-01, WP-06 | `helper/` spec | spec | S |
| WP-41 | Chunked runner and test support: dependency order, cycle and duplicate-output checks, state across chunks, seeds, verification support with chunk sizes and matching rules; tests under CPython and Pyodide | FR-22, FR-26, NFR-07, VV-03, VV-04, VV-06 | WP-40 | `helper/` | spec | L |
| WP-42 | Example models with synthetic definition documents, training script, scientist guide; examples find the planted features | D-06, V-10, VV-05 | WP-41, WP-05 | `helper/` examples, `docs/` | issue | M |
| WP-43 | Mock on Pyodide: the real helper and Python models run in the mock's worker | AR-09 | WP-41, WP-22 | `mock/` models | spec | M |
| WP-44 | Helper command-line tool: `model-*`, `climatology-install`, `mapping-update`, without `Origin`; tested on contract fixtures, then the real service | FR-16, FR-17, FR-20, NFR-11 | WP-40, WP-06 | `helper/` CLI | spec | M |

### 8.6 M3 Real service

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-50 | Service core: FastAPI app, local-request guard, landing, conformance, OpenAPI, collections, queryables, error shape, query serialisation, user data folder layout, `user.sqlite` schema and migration framework, rotating logs, start-up check of missing paths | AR-01, AR-06, AR-08, NFR-09, NFR-11, FR-15, FR-52, OPS-02 | M2, WP-07 | `service/` core | spec | M |
| WP-51 | Dataset format v1 and build worker: sequencing, continuity, quarantine, pairing, overview levels, hash ids, source checks; the helper runner in a worker process; Spikes 3 and 5 re-run on the paired multi-file layout | FR-03–07, AR-03, AR-05 | WP-50, WP-41, WP-05 | `service/` build | spec | L |
| WP-52 | Job layer (Spike 4 re-hosted): queue, cancel, crash recovery, pending resolution, disk-space checks, hang limit, isolation; deliberately bad models | FR-09, FR-10, FR-25, NFR-06, V-05 | WP-50; WP-51 to integrate | `service/` jobs | spec | L |
| WP-53 | Features read path: `datasets`, `observations`, levels, `f=arrow` fast path, CQL2→SQL (Spike 1 re-hosted), `raw-filter`, bucket mode | FR-32, FR-34, AR-05, contract §2.1–§2.3 | WP-50, WP-51 (format) | `service/` features | spec | L |
| WP-54 | Annotations and tags: Part 4 transactions, exports, orphaning and reattachment | FR-03, FR-14, FR-45–47, FR-56 | WP-50; WP-51 for ids | `service/` annotations | spec | M |
| WP-55 | Registry and variants: `model-*` processes, code hash over imported modules, trial run in a separate process, stale marking, `mapping-update`, cold-start variants | FR-11, FR-17, FR-19–21, FR-24, FR-28 | WP-52, WP-44 | `service/` registry | spec | M |
| WP-56 | Climatology: Spike 8, pygeoapi mount, reload after install, xarray fallback, ingest comparison | FR-12, FR-16, FR-27, C-08 | WP-50; scientists' variable list (R-01) | `service/` climatology | spec | M |
| WP-57 | AR-02 re-validation and performance suite: Spikes 1, 2, 4 as test assertions; year-scale runs weekly | AR-02, V-07, NFR-02, NFR-03, NFR-14 | WP-51–53 | `tools/`, CI schedule | issue | M |
| WP-58 | Client on the real service: HTTP transport, V-06 journeys against the service | V-06 | WP-53; others as their journeys need | `e2e/` | issue | M |

### 8.7 M4 Packaging and Windows, M5 Release

| WP | Scope | Covers | Depends on | Owns | Flow | Size |
|---|---|---|---|---|---|---|
| WP-60 | Portable app folder and launcher: embedded Python, locked dependencies, port check, browser opening, settings file, already-running detection; Spike 10 run | C-13, NFR-04, NFR-10, OPS-01, OPS-03 | WP-50 | `launcher/` | spec | M |
| WP-61 | Upgrade and rollback: backup then migrate `user.sqlite`, rollback option, "reset browser data", unknown dataset format marked stale | OPS-04, NFR-05, V-08 | WP-60, WP-50, WP-31 | `launcher/` | spec | M |
| WP-62 | Off-browser journeys on the Windows runner: command-line registration, backup and restore, upgrade and rollback; real-service contract tests on Windows | V-11 | WP-60, WP-61, WP-44 | `e2e/` | issue | M |
| WP-63 | Release pipeline: version tags, folder named by version, release report from the matrix, bill of materials, licence scan | D-14, V-12, VV-12 | WP-03, WP-60 | CI release workflow | issue | M |
| WP-64 | Release 1.0: dogfooding and weekly triage, laptop check, Windows 10 offline check, stakeholder view removal | D-05, D-13, VV-10, NFR-01 | M4 | — | issue | M |

## 9. Parallel delivery

### 9.1 Dependency graph

```mermaid
flowchart TB
  subgraph M0
    W01[WP-01 gates] --> W06[WP-06 contract pkg]
    W01 --> W02[WP-02] & W03[WP-03] & W04[WP-04] & W05[WP-05 generator]
    W06 --> W07[WP-07 contract tests]
  end
  subgraph M1
    W07 --> W10[WP-10 mock core]
    W10 --> W11[WP-11 mock import] & W12[WP-12 mock queries]
    W05 --> W11
    W06 --> W13[WP-13 shell core] --> W14[WP-14 data layer]
    W14 --> W15[WP-15 time] & W16[WP-16 plot]
  end
  subgraph Helper
    W06 --> W40[WP-40 interface] --> W41[WP-41 runner] --> W42[WP-42 examples]
    W40 --> W44[WP-44 CLI]
    W41 --> W43[WP-43 Pyodide]
  end
  subgraph M2
    W11 --> W20[WP-20 mock jobs] --> W21[WP-21] & W22[WP-22 mock models]
    W40 --> W22 --> W43
    W12 --> W23[WP-23 mock annotations] & W28[WP-28 filters]
    W11 --> W24[WP-24 mock reference]
    W13 --> W25[WP-25 import UI] & W31[WP-31 persistence]
    W14 --> W26[WP-26 map] & W27[WP-27 table] & W28
    W16 & W23 --> W29[WP-29 annotations UI]
    W16 & W28 --> W30[WP-30 enrichment]
    W31 --> W32[WP-32 presets]
    W22 & W25 --> W33[WP-33 stakeholder view]
  end
  subgraph M3
    W50[WP-50 service core] --> W51[WP-51 build] & W52[WP-52 jobs] & W54[WP-54] & W56[WP-56 climatology]
    W41 --> W51 --> W53[WP-53 features] --> W57[WP-57] & W58[WP-58]
    W52 & W44 --> W55[WP-55 registry]
  end
  subgraph M4
    W50 --> W60[WP-60 launcher] --> W61[WP-61 upgrade] --> W62[WP-62 Windows]
    W03 & W60 --> W63[WP-63 release]
  end
  W32 & W29 & W33 -. M2 gate .-> W50
```

### 9.2 Critical path

WP-01 → WP-06 → WP-07 → WP-10 → WP-11 → WP-20 → WP-22 → WP-33 → **M2 gate** → WP-50 →
WP-51 → WP-53 → WP-58 → M3 → WP-60 → WP-61 → WP-62 → release.

Two other chains are close to critical and need watching: the client chain WP-13 →
WP-14 → WP-16 → WP-29 → WP-32 (presets also wait on the analyst walkthrough), and
WP-40 → WP-41, which feeds both the mock's model runner and the service's build worker.
WP-01, WP-06, WP-13 and WP-40 are the four early items that unblock the most work;
start them first.

### 9.3 Waves

A wave starts when its dependencies merge; WPs inside a wave run in parallel.

| Wave | Runs in parallel | Notes |
|---|---|---|
| 0 | WP-01 | Alone: every later PR needs the workspaces and gates |
| 1 | WP-02, WP-03, WP-04, WP-05, WP-06, WP-13 (ADRs first), WP-30 engine | WP-03 before many tests exist, so nothing is retro-tagged |
| 2 | WP-07, WP-14, WP-40 | WP-14 can start on generated types and fixtures |
| 3 | WP-10, then WP-11 and WP-12; WP-15, WP-16, WP-31, WP-41, WP-44 | WP-11 and WP-12 share only the store interface fixed in WP-10 |
| 4 (M2) | Mock: WP-20 then WP-21, WP-22; WP-23, WP-24. Client: WP-25, WP-26, WP-27, WP-28. Helper: WP-42 | The widest wave; limit by §9.5, not by dependencies |
| 5 | WP-29, WP-30 integration, WP-32, WP-33, WP-34, WP-43 | Closes M2 |
| 6 (M3) | WP-50, then WP-51, WP-52, WP-54, WP-56, WP-60 | WP-51 and WP-52 agree the worker protocol in WP-51's plan |
| 7 | WP-53, WP-55, then WP-57, WP-58, WP-61 | |
| 8 | WP-62, WP-63, then WP-64 | |

Under D-10, no service WP starts before the M2 gate. The helper (WP-40 to WP-44) and
release tooling (WP-03, licence scan in WP-01) are not service work and run early.

### 9.4 Shared files and how parallel PRs avoid colliding

| Shared thing | Touched by | Rule |
|---|---|---|
| `docs/api-contract.md` and `contracts/` schemas | Every mock and service WP | **Contract-first PRs**: a contract change is its own small PR, one open at a time, merged before the work that needs it, with the version bumped and the mock and contract tests updated (service too from M3). Settle the contract during M1 and M2, while only one implementation exists |
| Client context schema | All panels, filters, presets, Copy state | Fixed in full by WP-13; later additions are small separate PRs |
| Panel, tour, shortcut and mock route registries | All panel and mock WPs | Registration by discovery (each module registers itself); no central list file to edit |
| Lockfiles | Any WP adding a dependency | Add dependencies in the WP's first PR; on conflict, rebase and regenerate, never hand-merge |
| IndexedDB schema version, `user.sqlite` migrations, dataset format version | WP-31, WP-50, WP-51 and later changes | Numbers are taken at merge time; the later PR renumbers on rebase |
| Demo data and ground truth | WP-05, mock, journeys, example models | Generator changes are their own PRs; tests read the ground-truth file and never hard-code feature times |
| CI workflows | All lanes | One workflow file per lane or job type, so lanes do not edit the same file |
| `docs/architecture.md`, glossary, `docs/ai-contributions.md`, SRD | Most WPs | Small edits; SRD and contract edits flagged for sign-off (`AGENTS.md`) |

### 9.5 Limits on parallelism

- **Review and sign-off.** Every PR gets a fresh-agent review, but the owner signs off
  interfaces and user data (R-08, R-09). Run at most **four lanes at once** [proposed]:
  for example mock, client shell and panels, helper, platform. Spec-kit plans for the
  lanes can be written ahead, in parallel, and approved in a batch.
- **One implementation of the contract at a time.** Contract churn is cheap before M3 and
  doubles after it; this is the main reason to front-load contract settlement.
- **External inputs** gate specific WPs, not lanes: customer CSV headers (WP-05 fidelity,
  mapping, naming), the scientists' climatology variables (real variables in WP-24,
  WP-56), model definition documents (WP-42), the analyst walkthrough (WP-32), a
  representative laptop (NFR gates, WP-64), QA agreement (scope of WP-63's report).
  Each proceeds on synthetic stand-ins and is revisited when the input arrives.
- **Panels share behaviour, not code paths.** Masks (FR-32), linked selection and
  resolution labels cross every panel; WP-28 owns the mask rules and each panel WP
  follows them, so panel PRs do not edit each other.

### 9.6 Low-intervention mode (December 2026)

The owner is mostly unavailable for a period. Until they say otherwise:

- **One long-running PR** carries the plan and the implementation, built in wave order
  (§9.3) by one agent, so lanes run in sequence within the PR and the review and
  contract rules of §9.4 and §9.5 reduce to **one commit per change**: a contract change
  is its own commit that bumps the contract version and updates the mock and contract
  tests together.
- **Decisions are taken, not waited for.** Where the owner would decide, the agent takes
  the recommended option, records it in §10 and in an ADR where one is due, and posts a
  **non-blocking PR comment** naming it, so the owner can overturn it later. Choices are
  kept easy to reverse (behind one module or one setting).
- **Regular PR comments** report each milestone reached, with what to look at.
- Work stops only for something that cannot proceed without the owner (for example
  missing access), and says so plainly.
- Spec-kit is replaced in this mode by the plan in this document plus the ADRs; each
  work package's acceptance is its tests.

## 10. Gaps found while planning, and decisions taken

Decisions marked **(taken)** were made by the agent in low-intervention mode (§9.6) and
await the owner's review; each is reversible.

1. **V-01 real-service contract gate.** Taken literally, the first service PR makes the
   whole contract suite blocking while most of it is unimplemented. **Taken:** blocking
   for implemented areas, the rest skipped and reported, the skip list only shrinking
   (SRD V-01 reworded).
2. **FR-15 missing paths at start-up** had no contract surface. **Taken:**
   `missing_paths` added to `system-status` (contract v0.4).
3. **D-11** omitted the import and catalogue UI and the status panel, which the first
   V-06 journey needs; scheduled as WP-25 in M2.
4. **Synthetic generator location.** V-04 suggests Python; D-13 needs a trip generated
   in the browser. **Taken:** one TypeScript generator in `synth/`, used by the mock in
   the browser and from Node to write CSV folders for Python tests, so there is one
   source of ground truth.
5. **Two build pipelines.** The mock's TypeScript import pipeline duplicates the
   service's Python one; once WP-43 brings Pyodide in, the mock could run the Python
   pipeline, cutting R-06. **Taken:** no change for now.
6. **Presets** need the analyst walkthrough (SRD §9). **Taken:** three presets drafted
   from the SRD, labelled provisional until the walkthrough.
7. **Open choices added** to `docs/architecture.md` §7 and settled in decision record
   0003 (**taken**): mypy strict; Vitest for TS unit and contract tests; Zustand for
   client state; dockview for docking; `apache-arrow` for Arrow decoding; contract tests
   in TypeScript with an in-process mock adapter and an HTTP adapter; requirement
   citations as `[FR-01]`-style tags in test titles; generator location as item 4.
8. **Mock-first and the service.** Starting the service before M2 would revisit decision
   0002 item 1. **Taken:** D-10 kept.
