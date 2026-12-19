# embarjo: architecture and approach in brief

*For a developer new to the project. Source of truth: `docs/architecture.md`, `docs/srd.md`, `docs/api-contract.md` and `docs/decisions/` in the repo. Summary as of 17 December 2026.*

## What it is

An **offline, single-user desktop analysis app** for recorded UUV sensor data. Scientists load a **trip** (one outing's recorded data: a sequence of CSV files per sensor pack, two packs today and more expected, every pack carrying the same instruments, 1 Hz, up to ~31.5M rows per pack per year), then replay it, explore it, filter it and compare it with climatology. Scientists can also add their own Python **models** that produce derived parameters and detections, without the supplier in the loop.

Target: one analyst on a Windows 10 lab laptop, offline, Chrome or Edge. No installer: a portable folder with its own Python runtime.

## The system in one picture

Three parts on one PC, all on one origin, `http://127.0.0.1:8743`:

```mermaid
flowchart LR
  Client["client/ (React + TS)<br/>panels, contexts, replay"] -- "API contract (HTTP)" --> Service["service/ (FastAPI)<br/>Features + CQL2, jobs"]
  Client -. "previews and tests" .-> Mock["mock/ (in-browser)<br/>same contract"]
  Service --> Worker["Build worker process<br/>import, rebuild, models"]
  Worker --> DS[("datasets/*.sqlite<br/>disposable")]
  Service --- User[("user.sqlite<br/>durable")]
  CLI["helper/ CLI (scientist)"] --> Service
```

| Package | What |
|---|---|
| `client/` | The analyst app: dockable panels (plot, map, table, annotations Gantt, filter builder), data layer, enrichment Web Worker, IndexedDB for presets and layouts |
| `service/` | Our own OGC-shaped FastAPI service, plus a separate build-worker process |
| `mock/` | A second, browser-only implementation of the whole API |
| `contracts/` | One contract-test suite run against both mock and service |
| `helper/` | The scientists' model library and command-line tool (pure Python, Pyodide-compatible) |
| `synth/` | Synthetic trip generator with planted features (all demo and test data is synthetic) |
| `launcher/`, `tools/`, `e2e/` | Start-up and backups; release, site and requirement matrix; Playwright journeys |

## Five ideas that shape everything

### 1. One contract, two implementations

`docs/api-contract.md` is the seam. The real service and the mock **both implement all of it**: jobs, queue, cancel, errors, status codes. The client talks to either through one transport interface and cannot tell them apart. The same contract tests run against both (ADR 0003: TypeScript on Vitest, an in-process adapter for the mock and an HTTP adapter for the service).

*Why:* the mock gives every PR a fully interactive preview on GitHub Pages and fast, browser-free tests. The contract tests are also our OGC conformance evidence. *Cost, accepted deliberately (ADR 0002, item 4):* the mock is a second implementation that must be kept in step for the whole support term.

### 2. Mock-first

The **whole UI is built first against the mock, to production standard**, and the real service follows, held to the same contract (delivery plan D-10). An independent review recommended a thin real-backend slice on Windows first; the owner rejected that (ADR 0002, item 1). The accepted risk is that real-service performance, packaging and Windows behaviour show up later. It is contained by the shared contract tests and by re-running the research spikes against the real service (AR-02). The real service now exists (`service/README.md`).

### 3. Our own thin OGC-shaped service

The API follows OGC API standards (Features + CQL2 filtering, Part 4 transactions for annotations, Processes-style async jobs, EDR for climatology), with a few **[vendor]** extensions. The research spikes showed pygeoapi only worked with our own CQL2 translator, columnar fast path and job layer bolted onto its internals. So we wrote a thin FastAPI service ourselves (ADR 0001). pygeoapi was kept for the climatology EDR collection on probation; its stock provider could not serve our queries, so that collection is our own code over xarray too (ADR 0006, proposed).

### 4. Derived data is disposable: one SQLite file per dataset

Each imported trip becomes a **dataset**: one SQLite file (`datasets/{id}.sqlite`) holding one row per sensor pack reading, model outputs and per-pack overview levels. It is built from the retained source CSVs plus the active models and reference data, and it is **rebuilt, never migrated** (AR-03). Builds write a new file beside the old one: `{id}.pending.sqlite` while it awaits keep or discard, `{id}~{variant}.sqlite` for a cold-start run variant.

*Why one file per dataset rather than one database:*
- A rebuild or format change is "write a new file, then swap". The old version stays usable until the analyst accepts the new one, and a crash mid-build leaves nothing half-migrated.
- Deleting a trip is deleting a file. Variants and pending builds sit side by side without schema gymnastics.
- No migration code for year-scale data: bump the format version and the dataset shows as **stale**, rebuilt only when the analyst chooses (nothing changes silently).

The only durable store is **`user.sqlite`** (catalogue, annotations, tags, model registry, jobs). It is migrated by schema version and backed up by the launcher before upgrades. Annotations are keyed by source-file hashes and time/space bounds, never by row, so they survive rebuilds. Browser-side presets and layouts live in IndexedDB, with export/import as the safeguard.

### 5. Models run only at build time

Import, rebuild and cold start run all active models in **a separate worker process**, in chunks of ~10,000 rows, in dependency order. A bad or hung model cannot take the service down: it is marked failed and the analyst keeps the partial build or discards it. Models never run during replay or from the analyst client. Quick, temporary analysis in the browser is a separate thing: "view-time enrichment" in a Web Worker on the loaded window.

## Getting lots of data into a browser

The build pipeline: group and order files, quarantine unreadable rows (reported, never silently dropped), keep one row per pack reading (packs are never paired at import), run models (per pack, or across packs aligned by the helper's `align` within ±0.5 s), compare with climatology, then build **overview levels**.

- **Overview levels at 10 s, 1 min, 10 min and 1 h**, built after models, so derived parameters get them too. Per bucket: min/max/mean for continuous values, circular mean and spread for directions, most common value with counts for categories (AR-05).
- **The 200,000-row rule.** The client uses raw rows if the window holds at most 200,000 rows counted across packs (about 55 hours at 1 Hz for one pack, 28 for two), otherwise the finest level whose bucket count across packs is at most 200,000. The limit was set by the "large window into the browser" research spike (Spike 2).
- **Filtering on levels** over-includes: a bucket is kept if any value in it *could* match. An exact mode (`raw-filter=true`) exists for windows up to about a month (Spike 3 showed exact long filtered views get too slow beyond that; DuckDB was dropped in ADR 0002).
- **Apache Arrow (`f=arrow`)** is the client's default format, a vendor extension. GeoJSON is still offered, but parsing it is slow above ~50,000 rows, while Arrow IPC is columnar binary that decodes straight into typed arrays for uPlot. There is no ADR for Arrow itself; it is listed as decided in `docs/architecture.md` §7, and `apache-arrow` (JS) for decoding is in ADR 0003.
- **One query at a time.** The service serialises queries; that is enough for one analyst and avoids Python GIL contention (AR-08).

## Working rules a new developer will hit

- **Contract changes are joint changes**: update `docs/api-contract.md`, the service, the mock and the contract tests together, and bump the contract version.
- **Never import `mock/` internals into `client/`.** Everything goes through the transport.
- **Offline:** no runtime network calls, CDNs or telemetry. No GDAL, no DuckDB. Third-party versions are pinned and hash-locked; uPlot is vendored.
- **Local-request guard** (NFR-11) in front of every route: wrong `Host` gets 421, a foreign `Origin` on a state change gets 403.
- **Times are UTC** in storage and on the wire.
- **Tests cite requirement IDs** in their titles, e.g. `test("[FR-06] quarantines unreadable rows")`; a generator builds the requirement-to-test matrix for the release report. Bug fixes are test-first. Every panel needs a tour, or a test fails.
- **Interface, stored-format or panel-set changes** go through spec-kit (specify, plan, tasks, implement); everything else is an issue with acceptance tests, then a PR.
- **Docs travel with the change.** A PR that changes behaviour carries its documentation; CI (`tools/check-spec.mjs`) fails it otherwise, unless a commit line says `Docs-unaffected: <reason>`. Behaviour is also recorded in a clean-room **system specification** (`docs/spec/`, D-15, ADR 0004 proposed): rules, JSON Schemas and conformance fixtures that CI runs against the client, mock and service. Change a specified behaviour, update its slice.
- **Always say "trip"** for one outing's recorded data. All committed data is synthetic; no customer or personal names (the repo will go public).

## Where to start reading

1. `AGENTS.md`: the rules in one page.
2. `docs/architecture.md`: layout, seams, and a "where to look" table.
3. `docs/api-contract.md`: the interface everything depends on.
4. `docs/decisions/`: why (ADR 0001 backend, 0002 accepted risks, 0003 tool choices, 0004 system specification).
5. `docs/spec/README.md`: behaviour, slice by slice, for anyone reimplementing or changing it.
6. `docs/srd.md`: requirement IDs (AR-, FR-, NFR-) that tests and PRs cite.
