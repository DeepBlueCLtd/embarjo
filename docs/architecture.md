# Architecture

**Status:** First version, 10 December 2026. Companion to `docs/srd.md` v1.0 (which
holds the requirements, including SRD §3 *Architecture* and §4 *Components*) and
`docs/api-contract.md` v0.3 (which holds the interface). This document says **how the
code is arranged** to meet them, and where to find things. Where it and the SRD differ,
the SRD wins and this document is corrected.

Nothing is built yet. Paths below are the **planned** layout; each row is confirmed when
the first code lands there (the D-07 path check then applies to it).

---

## 1. The system in one picture

Three parts on one PC, one origin (`http://127.0.0.1:8743`). The browser client talks
to the service only through the API contract. A browser-only mock implements the same
contract for previews and tests.

```mermaid
flowchart LR
  subgraph Browser
    Client["client/<br/>React + TS<br/>panels · contexts · replay"]
    Enrich["Enrichment<br/>Web Worker"]
    IDB[("IndexedDB<br/>presets, layouts,<br/>saved queries, prefs")]
    Mock["mock/<br/>whole API contract<br/>+ model Web Worker"]
  end
  subgraph Service["service/ (FastAPI, one process)"]
    API["Features + CQL2<br/>Part 4 transactions<br/>Processes-style jobs"]
    EDR["pygeoapi (mounted)<br/>/collections/climatology/**"]
    Worker["Worker process<br/>imports · rebuilds · model runs"]
  end
  subgraph Files["User data folder"]
    UserDB[("user.sqlite<br/>catalogue · annotations<br/>tags · model registry")]
    DS[("datasets/*.sqlite<br/>disposable")]
    Models["models/*.py"]
    Ref["mapping · climatology"]
  end
  CSV["Trip CSV folders<br/>(retained in place)"]
  CLI["helper/ CLI<br/>(scientist)"]

  Client -- "API contract (HTTP)" --> API
  Client -. "previews & tests" .-> Mock
  Client --- Enrich
  Client --- IDB
  API --- EDR
  API --> Worker
  Worker --> DS
  Worker --> CSV
  Worker --> Models
  API --- UserDB
  API --- DS
  EDR --- Ref
  CLI -- "API contract (HTTP, no Origin)" --> API
```

The three ideas that shape everything else:

1. **One contract, two implementations.** `docs/api-contract.md` is the seam. The real
   service and the mock both implement all of it; one contract-test suite runs against
   both (AR-09, V-01). The client cannot tell them apart.
2. **Derived data is disposable.** A dataset file is rebuilt from retained CSVs, active
   models and reference data; it is never migrated (AR-03). Only `user.sqlite` and
   browser storage hold data that must survive (AR-06, OPS-04).
3. **Models run only at build time.** Import, rebuild and cold start run all active
   models in one worker, in chunks. Replay and view-time enrichment never run models
   (AR-04, FR-41).

---

## 2. Repository layout (planned)

| Path | What | Language / tooling | SRD components |
|---|---|---|---|
| `client/` | The analyst app: shell, data layer, panels, enrichment worker, client persistence, tours | TypeScript, React, Vite | C-01 to C-05 |
| `mock/` | Browser implementation of the whole API contract over synthetic demo trips; in-browser store; model Web Worker (JS models, later Pyodide) | TypeScript | C-14 |
| `service/` | FastAPI app: Features + CQL2, transactions, `f=arrow`, overview levels, catalogue, tags, registry, job layer, local-request guard; mounts pygeoapi for climatology; the build worker | Python (uv) | C-06 to C-11 |
| `helper/` | Model helper library and command-line tool: descriptor, chunk interface, chunked runner, test support, registration commands | Python (uv), pure Python + Pyodide-available packages | C-12 |
| `launcher/` | Portable app folder build, launcher, `user.sqlite` migration with backup, port check, rotating logs | Python (uv) | C-13 |
| `contracts/` | Contract-level material shared by both implementations: the contract test suite, shared JSON Schemas and fixtures | see §6 | — |
| `e2e/` | Playwright journeys (V-06) and the off-browser journeys that drive launcher, CLI and file system (V-11) | TypeScript | — |
| `tools/` | Synthetic trip generator (V-04, D-12), requirement-to-test matrix generator (VV-08), docs path check (D-07) | Python / TS | — |
| `docs/` | SRD, contract, plans, ADRs, this document, subsystem documents | Markdown + Mermaid | — |

**Workspaces.** TypeScript packages (`client`, `mock`, and any TS parts of `contracts`,
`e2e`, `tools`) are one **pnpm workspace**. Python packages (`service`, `helper`,
`launcher`) are one **uv workspace**.

**Dependency rules** (enforced by lint where possible):

- `client` depends on the contract, never on `mock` internals. It reaches the mock only
  through the same transport interface it uses for the real service (§4.2).
- `mock` does not import from `client`.
- `service` depends on `helper` (the build worker uses the same chunked runner as the
  scientist's command line, FR-26). `helper` never depends on `service`.
- `helper` stays pure Python plus Pyodide-available packages, and its tests run under
  both CPython and Pyodide (AR-09).
- Nothing outside `service/` imports pygeoapi.

---

## 3. Service (`service/`)

### 3.1 Request side

One FastAPI process bound to `127.0.0.1:8743` (NFR-09).

| Area | Responsibility | Contract § | SRD |
|---|---|---|---|
| Local-request guard | Reject wrong `Host` (421) and foreign `Origin` on state changes (403) | §1 | NFR-11 |
| Features | `datasets`, `observations`, overview levels, `annotations`, `tags`, `models`, basemap | §2 | C-06 |
| CQL2 → SQL | Our own translator; CQL2-JSON by POST; 400 naming unsupported operators | §2.2, §5 | FR-32, FR-34 |
| Columnar output | `f=arrow` (Arrow IPC), the client's default | §2.2 | AR-05, NFR-02 |
| Query serialisation | One data query at a time | §6 | AR-08 |
| Transactions | Part 4 create/replace/delete on manual annotations only | §2.4 | FR-45–47 |
| Processes + job layer | Sync and async processes; one build at a time, queue, cancel, crash recovery, pending keep/discard | §4 | C-10, FR-09, FR-10 |
| Climatology EDR | pygeoapi's ASGI app mounted at `/collections/climatology/**`, stock xarray provider; listed in our `/collections`. Fallback: xarray behind the same paths | §2.8 | AR-01, C-08 |

### 3.2 Build side

Builds (import, rebuild, cold start) run in a **separate worker process** so a bad model
cannot take the service down (FR-25, NFR-06). The job layer starts the worker, streams
progress, and enforces the hang limit.

```mermaid
flowchart LR
  A["Group & order<br/>file sequences"] --> B["Check continuity<br/>quarantine rows"]
  B --> C["Pair sensors<br/>±0.5 s"]
  C --> D["Run active models<br/>chunks of ~10 000 rows<br/>dependency order"]
  D --> E["Climatology<br/>comparison"]
  E --> F["Overview levels<br/>10 s · 1 min · 10 min · 1 h"]
  F --> G["New dataset version<br/>replace, or await keep/discard"]
```

(FR-04 to FR-06, FR-12, FR-22, AR-05, FR-10.) Each build writes a **new** dataset file;
the previous version stays until the new one is accepted.

### 3.3 Stored data

| Store | Holds | Lifetime | Changed by |
|---|---|---|---|
| `datasets/{id}.sqlite` | Paired rows, derived tables, overview levels, model annotations, variants, format version | Disposable; rebuilt, never migrated | Builds only |
| `user.sqlite` | Catalogue, manual annotations, tags, model registry | Kept; migrated with backup on upgrade | Service, launcher migration |
| `models/` | Scientists' Python source files | Kept; scientists own them | Scientists |
| mapping, climatology | Installed reference data | Kept; replacement marks datasets stale | Helper CLI via processes |
| `logs/` | Rotating server logs | Rotated | Service |

Dataset ids come from the sorted set of source-file hashes (FR-03); annotations are keyed
by those hashes and by time/space bounds, never by row (FR-45), so they survive deletion
and rebuild.

---

## 4. Client (`client/`)

### 4.1 Parts

| Part | Responsibility | SRD |
|---|---|---|
| Shell | Dockable panels, contexts, presets, status footer and panel, themes, shortcuts, help and tours | C-01, FR-29, FR-39, FR-40, FR-50, FR-51 |
| Data layer | The only code that talks to the API. One query at a time; per context, chooses raw rows or an overview level (≤ 200 000 rows); holds each context's window | C-02, AR-05, FR-31 |
| Panels | Plot (uPlot, vendored, plus own raster scatter and lasso), Map (OpenLayers, own clipping and graticule, canvas fallback), Annotations Gantt, Data table, Parameter slider panel, Filter Builder | C-03, FR-32–35 |
| Enrichment engine | Web Worker: simple-statistics, ml-matrix, ml-kmeans, own rolling statistics; point budgets; NaN contract | C-04, FR-43, FR-44 |
| Client persistence | IndexedDB with versioned migrations, `persist()`, export/import of all browser-held data | C-05, FR-15, FR-49 |

Each panel ships with its own tour (FR-40); a test fails if a panel has none.

### 4.2 The transport seam

The data layer sends every request through one **transport** interface. Two
implementations exist: HTTP `fetch` to the real service, and the mock's in-browser
handler. Which one is used is fixed at start-up (real app: HTTP; site and PR previews:
mock). Nothing else in the client knows which is in use.

### 4.3 Client state

Contexts (dataset, window, filters, selection, variant), layout, replay clock and undo
history must be **serialisable**, because undo (FR-38), presets (FR-48) and Copy state
(FR-54) all depend on it. The state-management library is an open choice (§7).

---

## 5. Mock (`mock/`)

A full second implementation of the contract (AR-09, decision 0002 item 4):

- **Store:** an in-browser store of synthetic demo trips (D-12), with planted features
  and awkward cases. Visitor state is kept per PR preview, with a reset button.
- **Jobs:** import, rebuild and cold start behave as the real ones: background job,
  progress, queue, cancel, keep/discard.
- **Models:** run in a Web Worker. First as JavaScript with the same descriptor and
  chunk interface as the Python models; later Pyodide runs the real `helper` library and
  Python models, loaded only when needed.
- **Instrumentation:** a mock-only hook lets the stakeholder "how it works" view (D-13)
  pause jobs between stages. It is documented in the mock's README and is **not** part
  of the contract.

Demo annotations and variants are produced through the mock's own import and model paths,
never written directly.

---

## 6. Testing architecture

Requirements on testing are SRD §8; the strategy is `docs/vv-strategy.md`.

| Layer | Where | Runs against |
|---|---|---|
| Unit | Beside the code in each package | — |
| Contract tests | `contracts/` | The mock (blocking now) and the real service (blocking from the first real-service PR; Linux and Windows) |
| Playwright journeys | `e2e/` | The client on the mock; later on the real service |
| Off-browser journeys | `e2e/` | Launcher, CLI, file system, then Playwright, on a Windows runner (V-11) |
| Model verification | `helper/` and example models | The real chunked runner at several chunk sizes (VV-03) |
| Performance | `tools/` + CI schedule | Year-sized synthetic trips, read as a trend (V-07, NFR-14) |

Every test cites the requirement IDs it covers (VV-08). The citation format is set by the
first PR that builds the requirement-to-test matrix generator.

---

## 7. Decided and open choices

**Decided** (see ADRs and the SRD): React + TypeScript; FastAPI; pygeoapi for climatology
EDR only (ADR 0001); uPlot (vendored); OpenLayers; SQLite; Apache Arrow IPC for bulk
data; simple-statistics, ml-matrix, ml-kmeans; Playwright; Ruff; TypeScript strict mode
and ESLint; **Vite** for the client build; **pnpm workspaces** for TypeScript; **uv** for
Python environments and the workspace.

**Open** — each is settled in the first spec-kit plan that needs it and recorded as an ADR
in `docs/decisions/`:

| Choice | Needed by | Constraints from the SRD |
|---|---|---|
| Client state management | Shell, contexts | Serialisable for undo, presets, Copy state |
| Docking panel library | Shell | Any number of panels per type; presets restore layouts |
| mypy or Pyright | First Python PR | Strict for our code and `helper`; warnings only for scientists' scripts (V-01) |
| Contract-test language and runner | First contract test | Must drive both the mock (in-browser handler) and the real service over HTTP |
| Test-to-requirement citation format | Matrix generator | Parseable from pytest, unit-test and Playwright output (VV-08) |
| Arrow decoding in the client | Data layer | Columnar, 200 000 rows per context within NFR-02 |
| TypeScript unit-test runner | First TS package (delivery plan WP-01) | Fits Vite and pnpm; output parseable for the requirement-to-test matrix (VV-08) |
| Where the synthetic trip generator runs | Generator (WP-05) | Python for ingest tests (V-04); a trip generated in the browser for the stakeholder view (D-13) |

---

## 8. Where to look

| To change… | Start in |
|---|---|
| What the system must do | `docs/srd.md` |
| An endpoint, parameter or status code | `docs/api-contract.md`, then both `service/` and `mock/`, then `contracts/` |
| A panel | `client/` panels, its tour, and its Playwright journey |
| Import, pairing, quarantine, overview levels | `service/` build worker |
| The scientist's model interface | `helper/` (a breaking change is a major version, `CONTRIBUTING.md`) |
| Packaging, upgrade, rollback | `launcher/` |
| Why something was decided | `docs/decisions/`, then `docs/history.md` |
| A term | `docs/glossary.md` |

Subsystem architecture documents and navigation help (delivery plan D-07) are added
beside this one as subsystems are built, and linked from this table.
