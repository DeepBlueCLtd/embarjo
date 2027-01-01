# Architecture

**Status:** First version, 10 December 2026. Companion to `docs/srd.md` v1.0 (which
holds the requirements, including SRD §3 *Architecture* and §4 *Components*) and
`docs/api-contract.md` v0.4 (which holds the interface). This document says **how the
code is arranged** to meet them, and where to find things. Where it and the SRD differ,
the SRD wins and this document is corrected.

Every package in the layout below now exists (PR 4). Each package's README describes its
modules; the D-07 path check applies to every path named here.

---

## 1. The system in one picture

Three parts on one PC, one origin (`http://127.0.0.1:8743`). The browser client talks
to the service only through the API contract. A browser-only mock implements the same
contract for previews and tests. For verification, the same service and build worker
also run inside a browser tab (§3.4).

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
    EDR["Climatology EDR (xarray)<br/>/collections/climatology/**"]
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
  Worker -- "climatology: EDR cube (HTTP, once per build)" --> EDR
  API --- UserDB
  API --- DS
  EDR --- Ref
  CLI -- "API contract (HTTP, no Origin)" --> API
  CLI -- "climatology for model tests" --> EDR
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

## 2. Repository layout

| Path | What | Language / tooling | SRD components |
|---|---|---|---|
| `client/` | The analyst app: shell, data layer, panels, enrichment worker, client persistence, tours | TypeScript, React, Vite | C-01 to C-05 |
| `mock/` | Browser implementation of the whole API contract over synthetic demo trips; in-browser store; model Web Worker (JS models, later Pyodide) | TypeScript | C-14 |
| `service/` | FastAPI app: Features + CQL2, transactions, `f=arrow`, overview levels, catalogue, tags, registry, job layer, local-request guard; the climatology EDR collection; the build worker | Python (uv) | C-06 to C-11 |
| `helper/` | Model helper library and command-line tool: descriptor, chunk interface, chunked runner, test support, registration commands | Python (uv), pure Python + Pyodide-available packages | C-12 |
| `launcher/` | Launcher: settings file, port check, service start, browser opening, `user.sqlite` backup before upgrade and rollback | Python (uv) | C-13 |
| `contracts/` | Contract-level material shared by both implementations: the contract test suite, shared JSON Schemas and fixtures | see §6 | — |
| `verify/` | The verification environment's backend (ADR 0008): the real service and build worker in two Pyodide interpreters, offered to a page as a transport; a small page that proves it on a device. Site only, never in the portable app | TypeScript, Vite; Pyodide vendored at build time by `tools/pyodide/` | — |
| `synth/` | Synthetic trip generator with planted features and ground truth; runs in the browser (mock, stakeholder walkthrough) and from Node (CSV folders for Python tests) | TypeScript | — |
| `e2e/` | Playwright journeys (V-06) and the off-browser journeys that drive launcher, CLI and file system (V-11) | TypeScript | — |
| `tools/` | Requirement-to-test matrix generator (VV-08), docs path check (D-07); `tools/release/` builds the portable folder, bill of materials, licence scan and release report (WP-63); `tools/site/` builds the project site: rendered docs, the release report with each requirement's evidence, the slide deck for managers, analysts and scientists in `docs/presentation.md` (a document whose rules separate slides, shown a slide to a screen), and the front page, which opens with the welcome for stakeholders and reviewers in `docs/welcome.md`. Only main's build writes the front page; a pull request's build changes its own preview folder and the list of previews the front page reads (`previews.json`), and `tools/site/check-publish.mjs` refuses a publish that changes anything else (D-02, VV-13) | Python / TS | — |
| `docs/` | SRD, contract, plans, ADRs, this document, subsystem documents | Markdown + Mermaid | — |

**Workspaces.** TypeScript packages (`client`, `mock`, `synth`, `verify`, and any TS parts of `contracts`,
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
- Nothing imports pygeoapi: it is not a dependency (decision record 0006).
- `verify` runs `service` and `helper` unchanged. Python written for the browser alone is
  limited to converting values at the JavaScript boundary (`verify/src/service.worker.ts`,
  `verify/src/build.worker.ts`); everything else it needs is product code in
  `service/src/embarjo_service/hosted.py` and `hosted_worker.py`, which import nothing of
  the browser and are tested under CPython.

---

## 3. Service (`service/`)

### 3.1 Request side

One FastAPI process bound to `127.0.0.1:8743` (NFR-09).

| Area | Responsibility | Contract § | SRD |
|---|---|---|---|
| Local-request guard | Reject wrong `Host` (421) and foreign `Origin` on state changes (403) | §1 | NFR-11 |
| Features | `datasets`, `observations`, overview levels, `annotations`, `tags`, `models`, basemap | §2 | C-06 |
| Dataset reads | No dataset is held in memory (decision record 0011): each question opens the dataset file, reads only the rows or buckets of its window a batch at a time (`datafile.py`), and closes it; row counts come from the one-hour level | §2.2, §2.3 | NFR-02 |
| CQL2 evaluation | Our own evaluator, vectorised with numpy over the rows or buckets in the time window (`cql2.py`, a port of the mock's); CQL2-JSON by POST; 400 naming unsupported operators | §2.2, §5 | FR-32, FR-34 |
| Columnar output | `f=arrow` (Arrow IPC), the client's default | §2.2 | AR-05, NFR-02 |
| Query serialisation | One data query at a time | §6 | AR-08 |
| Transactions | Part 4 create/replace/delete on manual annotations only | §2.4 | FR-45–47 |
| Processes + job layer | Sync and async processes; one build at a time, queue, cancel, crash recovery, pending keep/discard | §4 | C-10, FR-09, FR-10 |
| Climatology EDR | Our own code at `/collections/climatology/**` (ADR 0006, the ADR 0001 fallback): the synthetic field until a NetCDF is installed, then the installed file read with xarray, validated against the mapping and held in memory. A file may have depth levels; queries then take `z` (ADR 0012) | §2.8 | AR-01, C-08 |

### 3.2 Build side

Builds (import, rebuild, cold start) and registration trial runs happen in a **separate
worker process** (`build_worker.py`), so a bad model cannot take the service down (FR-25,
NFR-06). The job layer (`jobs.py`) starts the worker and reads its JSON lines: progress,
and a heartbeat around every model call. When a model makes no progress for the hang
limit, the job layer kills the worker and restarts the build with that model marked
failed (hung); FR-10 keep/discard then applies.

The job layer reaches the worker only through the **runner seam** (`runner.py`, ADR 0008):
start a worker on a job, read its next line, kill it, wait for it. On the PC the runner
is a child process. The job layer is written as coroutines; on the PC they run on an
event loop of their own in the job thread, so nothing about the product's threading
changed.

Models and the climatology comparison reach the climatology only through the EDR
collection (FR-27). The worker is told the service's own address and, on first use, the
helper library (`helper/src/embarjo_helper/climatology.py`) reads the collection over
loopback HTTP with one `cube` query per month the trip covers, over the trip's bounding
box, and keeps it for the rest of the run. Where the climatology has depth levels the
read holds every level, and the comparison takes for each reading the level nearest its
depth (`nearest_level` in the same file, which the service's collection uses too; ADR
0012). A changed climatology version or an unreadable
collection fails the read; no stand-in values are used. Swapping our synthetic field for
the climatology therefore changes nothing on the build side.

```mermaid
flowchart LR
  A["Group & order<br/>file sequences"] --> B["Check continuity<br/>quarantine rows"]
  B --> C["One row per<br/>pack reading"]
  C --> S[("Scratch file")]
  S --> D["Run active models<br/>time chunks, ≤10 000 rows per pack<br/>per pack or across packs"]
  D --> E["Climatology<br/>comparison"]
  E --> F["Overview levels<br/>10 s · 1 min · 10 min · 1 h"]
  F --> G["New dataset version<br/>replace, or await keep/discard"]
```

Trip files are UTF-8 (FR-69). Text that is not is reported, never read with changed
characters: a header line that is not UTF-8 refuses the folder before any row is read
(`NotUtf8`, at preview, import and build), and a data line that is not is quarantined like
any other unreadable row.

A build never holds the whole trip (decision record 0011), so its memory does not grow
with the trip's length. The first pass (A to C) reads each pack a batch at a time, merges
the packs in time order and sets the rows aside in a scratch file beside the dataset
(`*.stage`, removed when the build ends, however it ends). The second pass (D to G)
takes the rows back and handles them a chunk at a time: models, climatology comparison
and overview levels, each chunk written to the new dataset file before the next is read.
Two passes are needed because the climatology is read once per build over the track's
extent, which is known only when every row has been read.

(FR-04 to FR-06, FR-12, FR-22, AR-05, FR-10.) Decision record 0007: packs are never
paired at import. Each pack's readings are stored as their own rows, keyed by time and
pack; models run per pack (`scope: pack`) or across packs (`scope: multi`, matching packs
only through the helper's `align`); chunks are cut by time so all packs' rows for a span
arrive together; overview levels are built per pack. Each build writes a **new** dataset file;
the previous version stays until the new one is accepted.

### 3.3 Stored data

| Store | Holds | Lifetime | Changed by |
|---|---|---|---|
| `datasets/{id}.sqlite`, `{id}~{variant}.sqlite`, `{id}.pending.sqlite` | One row per pack reading with derived columns, per-pack overview levels, both stored in time order so a window is read without the rest, format version (4); one file per version, variant and build awaiting keep/discard | Disposable; rebuilt, never migrated; an unknown format shows stale | Builds only |
| `user.sqlite` | Catalogue, manual and model annotations, tags, model registry, jobs, recent folders | Kept; migrated by schema version (`store.py`); the launcher backs it up first | Service; launcher backup |
| `models/` | Scientists' Python source files | Kept; scientists own them | Scientists |
| `mapping.csv` | The scientists' editable copy of the mapping, written on first start (FR-17) | Kept; never overwritten by start-up or upgrade | Scientists; installed with `embarjo-model mapping-install` |
| `climatology/<version>.nc` | The installed climatology (FR-16); the mapping and climatology versions in force are in `user.sqlite` | Kept; replacement marks datasets stale | `embarjo-model climatology-install` via processes |
| `logs/` | Rotating server logs | Rotated | Service |

Dataset ids come from the sorted set of source-file hashes (FR-03); annotations are keyed
by those hashes and by time/space bounds, never by row (FR-45), so they survive deletion
and rebuild.

### 3.4 Verification extension and the service in the browser

ADR 0008, FR-58, VV-14. Two things, the second built on the first.

**The extension** (contract §9) exists only when the service is started with
`EMBARJO_VERIFICATION=1` (`settings.py`); the product never sets it. `trace.py` keeps an
ordered ring of event summaries, fed from three places: a middleware in `app.py` (each
request and response, the guard's refusals included), the job layer (job states, and each
line on the worker pipe) and the build worker, which adds `trace` lines to its protocol
when the job asks for them. `routes/verification.py` serves the events
(`GET /_trace`, with a waiting read) and the read-only inspect routes (`/_inspect/`:
folders, text, SQL on a file opened read-only, NetCDF metadata and slices), confined to
the user data folder, the trip folders and each trip's source folder. The mock implements
the same section over its own files (`mock/src/trace.ts`, `mock/src/routes/verification.ts`).

**The service in the browser** (`verify/`). The same service and build worker run under
Pyodide in two Web Workers, so the process boundary of the PC is kept:

```mermaid
flowchart LR
  subgraph Page["Page thread"]
    T["Transport<br/>(verify/src/host.ts)"]
  end
  subgraph W1["Web Worker 1: Pyodide"]
    S["The service, called over ASGI<br/>(hosted.py)"]
    FS1[("user data, trips<br/>in memory")]
  end
  subgraph W2["Web Worker 2: Pyodide"]
    B["The build worker<br/>(hosted_worker.py)"]
  end
  T -- "request / response" --> S
  S -- "job + the files it reads" --> B
  B -- "JSON lines, then the dataset file" --> S
  B -. "blocking climatology read<br/>(SharedArrayBuffer)" .-> S
  S --- FS1
  Page -- "ends and restarts on cancel or a hung model" --> W2
```

- `Settings.threads` is false there: work the service would hand to a thread pool runs in
  place (`Core.offload`), and the job layer runs as a task on the service's event loop.
- The runner is `hosted.HostedRunner`: it gives the worker's interpreter the files a job
  reads (each interpreter has its own file system), and takes back its lines and the
  dataset file it wrote. Killing a worker ends its interpreter; the page starts a new one.
- The build worker's climatology read (FR-27) is unchanged. Its HTTP call blocks on a
  SharedArrayBuffer until the service's interpreter has answered
  (`verify/src/syncHttp.ts`), which needs a cross-origin isolated page. Local servers send
  the headers (`verify/serve.mjs`); on GitHub Pages `verify/public/coi.sw.js` adds them.
- Pyodide and its packages are pinned by SHA-256 in `tools/pyodide/lock.json` and
  downloaded at build time (NFR-12); nothing comes from a CDN when the page runs.
  `verify/build-bundle.ts` writes our Python sources and the synthetic trips beside them.
- Pyodide ships its own library builds, which differ from our locked versions (table in
  ADR 0008). The contract suite on this target (§6) is what shows they behave the same.

**The tour page** (`verify/src/tour/`, VV-14) sits on that transport. It is one more
consumer of the contract, with two additions of its own:

```mermaid
flowchart LR
  subgraph Page["Page thread"]
    Steps["Tour steps<br/>(steps.ts, run.ts)"]
    PH["Placeholder panels"]
    Real["Client's own store, filter model,<br/>data layer and API module"]
    Probe["Probe (listens only)"]
    Log["Message log, five taps"]
    Insp["Inspectors"]
  end
  Steps -- "live steps call" --> Real
  PH -- "declare needs, change the view" --> Real
  Real -- "transport" --> Svc["Service (Web Worker 1)"]
  Real -. "state changes" .-> Probe
  Probe --> Log
  Real -- "persistence code" --> IDB[("Browser database<br/>(own name on this page)")]
  IDB -. "reads and writes" .-> Probe
  Svc -- "GET /_trace (waiting read)" --> Log
  Svc -- "/_inspect/ and the ordinary API" --> Insp
  Real -. "Arrow answers, kept as they pass the transport" .-> Insp
```

- The Arrow inspector decodes each Arrow answer the client received (schema, counts,
  rows a page at a time, times as ISO 8601 UTC). The trace carries no binary body, so
  the page keeps those bytes itself, by listening at the transport.

- It imports the analyst client's state store, filter model, data layer, catalogue
  refresh and API module from `client/src/` (alias `@client` in `verify/vite.config.ts`),
  so what the placeholder panels show is the client's real logic, not a copy. Nothing in
  `client/` knows about the tour; the probe subscribes to the two stores from outside.
- A build finishes long before a reader has read one step, and the product has no way to
  pause a worker. So the page does not perform the steps of the build: `trace.ts` places
  each trace event on the step it reports (by the worker's stage name or the event's
  kind), and the log shows the events of the steps the reader has reached.
- Five processes share the page: import a trip; add a model and rebuild; a model that
  hangs; an analyst's query; layouts and favourites. The last four start from the imported trip, in any order,
  once each. Where a process needs the helper's command-line tool (a registration), the
  page sends the tool's request itself, without an `Origin` header
  (`verify/src/tour/models.ts` holds the two example descriptors it sends).
- Layouts and favourites run on the client's own persistence code (`client/src/persist/`)
  against the browser's real database. `verify/src/tour/storageProbe.ts` listens to its
  reads and writes, opens the database under the page's own name so that the analyst
  client's data on the same site is untouched, and empties it when the page loads.
- Live specification checks (`verify/src/tour/checks.ts`) are predicates over what the
  page has observed. Each cites one rule ID of `docs/spec/` and links to it; none changes
  the run. The site gives every rule an anchor (`tools/site/build-site.mjs`).
- `verify/check.html` is the plain backend check that the contract tests drive.
- `verify/bench.html` (`verify/src/bench/`) is the EDR query bench: a reader chooses a
  query type, sets its inputs on a map and sees the request, the service's reply and the
  answer drawn. It sends plain requests over the same transport and uses nothing of the
  client; every value it draws comes from a reply. It is laid out for a phone.
- `verify/filters.html` is the filter bench, on the same parts: a reader sets conditions
  and an area on a synthetic trip the page imports, and sees which readings the service
  kept and dropped, on every reading or on a summary level. The page works each filter
  out a second time itself, from the specification's rules, and says whether the two
  agree. Its ready-made cases are the ones where faults were found (edges, holes, missing
  values, division by zero, areas on levels).

---

## 4. Client (`client/`)

### 4.1 Parts

| Part | Responsibility | SRD |
|---|---|---|
| Shell | One layout that gives each scope its own place (decision record 0009): top bar (app and session), contexts rail (a card per context: dataset, window, filters, sliders), dock of panels, time strip (a lane per context, replay once), status footer. Also the Datasets browser, presets, status panel, themes, shortcuts, help and tours | C-01, FR-13, FR-29, FR-30, FR-39, FR-40, FR-50, FR-51 |
| Data layer | The only code that talks to the API. One query at a time; per context, chooses raw rows or an overview level (≤ 200 000 rows); holds each context's window | C-02, AR-05, FR-31 |
| Panels | Timeline (uPlot, vendored: a lane per parameter on a shared time axis and cursor), Scatter plot (own raster scatter and lasso), Map (OpenLayers, own clipping and graticule, canvas fallback), Annotations Gantt, Data table, Parameter slider panel, Filter Builder | C-03, FR-32–35 |
| Enrichment engine | Web Worker: simple-statistics, ml-matrix, ml-kmeans, own rolling statistics; point budgets; NaN contract | C-04, FR-43, FR-44 |
| Client persistence | IndexedDB with versioned migrations, `persist()`, export/import of all browser-held data. A kept view is not migrated when parameter names change: on opening it, what names a parameter its data no longer has is removed and reported once (`client/src/persist/outOfDate.ts`) | C-05, FR-15, FR-49, FR-61 |

Each panel ships with its own tour (FR-40); a test fails if a panel has none.

### 4.2 The transport seam

The data layer sends every request through one **transport** interface. Two
implementations exist: HTTP `fetch` to the real service, and the mock's in-browser
handler. Which one is used is fixed at start-up (real app: HTTP; site and PR previews:
mock). Nothing else in the client knows which is in use. The verification environment
supplies a third (`verify/src/host.ts`): each request becomes a message to the service
running in a Web Worker (§3.4), with the Host and Origin a browser would send. The HTTP transport reads each
request body into bytes before sending it (`contracts/src/transport.ts`): Chromium will
not send a streamed body over HTTP/1.1, which is what the service speaks.

The client build has two pages over this seam: the analyst app (`client/index.html`) and
the stakeholder walkthrough (`client/walkthrough.html`, D-13).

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
- **Instrumentation:** a mock-only hook lets the stakeholder walkthrough (D-13)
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
| Contract tests | `contracts/` | The mock and the real service (both blocking; the real service on Linux in CI, Windows with the off-browser journeys), and the service in two Pyodides inside headless Chromium (`contracts/tests/pyodide.test.ts`, ADR 0008) |
| Playwright journeys | `e2e/` | The client on the mock, and the client served by the real service (`e2e/playwright.service.config.ts`, one service per test); the journeys that need the command line, the launcher or the user data folder run on the real service only (`e2e/tests/service/`) |
| Off-browser journeys | `launcher/tests/` (`EMBARJO_JOURNEYS=1`) | Launcher, the helper CLI and the file system against a real service, on Linux and a Windows runner (V-11) |
| Model verification | `helper/` and example models | The real chunked runner at several chunk sizes (VV-03) |
| Performance | `tools/` + CI schedule | Year-sized synthetic trips, read as a trend (V-07, NFR-14) |

Every test cites the requirement IDs it covers (VV-08). The citation is an
`[FR-01]`-style tag in the test's title, which the requirement-to-test matrix reads.

---

## 7. Decided and open choices

**Decided** (see ADRs and the SRD): React + TypeScript; FastAPI; climatology EDR served by
our own code over xarray (ADR 0001 fallback, ADR 0006, proposed); uPlot (vendored); OpenLayers; SQLite; Apache Arrow IPC for bulk
data; simple-statistics, ml-matrix, ml-kmeans; Playwright; Ruff; TypeScript strict mode
and ESLint; **Vite** for the client build; **pnpm workspaces** for TypeScript; **uv** for
Python environments and the workspace.

**Settled provisionally** in decision record 0003 (awaiting the owner's review): mypy
strict; Vitest for TypeScript unit and contract tests; contract tests in TypeScript with
an in-process mock adapter and an HTTP adapter; `[FR-01]`-style requirement tags in test
titles; Zustand for client state; dockview for docking; `apache-arrow` for Arrow
decoding; one TypeScript synthetic generator in `synth/`.

**Decided** in decision record 0009 (accepted by the owner, 22 December 2026): the screen
layout by scope, the Datasets browser in place of a Datasets panel, context colour as a
frame.

**Decided** in decision record 0010 (accepted by the owner, 23 December 2026): time gets its own
panel, the Timeline; the plot becomes a Scatter plot.

**Proposed** in decision record 0011 (awaiting the owner's sign-off): a build handles a
trip a slice at a time and the service reads a dataset file by window, so neither holds a
whole trip; dataset format version 4.

**Proposed** in decision record 0008 (awaiting the owner's sign-off): the verification
extension as a vendor section of the contract, off by default; the job runner seam; the
service and build worker under Pyodide in two interpreters; Pyodide vendored and
hash-locked for the site.

**Open:** none at present. New open choices are settled in the plan that needs them and
recorded as an ADR in `docs/decisions/`.

---

## 8. Where to look

| To change… | Start in |
|---|---|
| A two-page introduction for a new developer | `docs/overview.md` |
| How the project is run and what enforces its quality (one page each) | `docs/project-plan.md`, `docs/quality-plan.md` |
| What the system must do | `docs/srd.md` (priorities and sources in its §11) |
| How the screen meets a requirement: layout, gestures, chips | `docs/design-notes.md`, then the shell or panel it names |
| Behaviour, as a reimplementer would need it (D-15) | `docs/spec/README.md`; slice sources are listed in `tools/spec/slices.json` |
| A check of the service's answers against independently worked expected values (VV-15) | `service/tests/oracle.py` (never import the service there) and `service/tests/test_independent_answers.py`; why and its limits: `docs/vv-strategy.md` |
| An endpoint, parameter or status code | `docs/api-contract.md`, then both `service/` and `mock/`, then `contracts/` |
| A panel | `client/` panels, its tour, and its Playwright journey |
| The screen layout: top bar, contexts rail, time strip, Datasets browser | `client/src/shell/App.tsx` and the parts it lays out, `client/src/shell/layout.css`; why: `docs/decisions/0009-screen-layout.md` |
| The stakeholder walkthrough (D-13) | `client/walkthrough.html`, `client/src/walkthrough/` |
| The query lab, a blog demonstrator of query-builder designs (D-03) | No longer in the tree (removed 26 December 2026). Its post, `docs/blog/query-builders.md`, embeds the retained preview and names the commit that still holds the code |
| Import, sensor packs, quarantine, overview levels | `service/` build worker |
| The scientist's model interface | `helper/` (a breaking change is a major version, `CONTRIBUTING.md`) |
| How a model is documented for reimplementation and verification (D-17) | `docs/models/README.md`; the demo models' cases are run by `helper/tests/test_model_docs.py` |
| How models and the build read climatology (FR-27) | `helper/src/embarjo_helper/climatology.py`; the collection itself is `service/src/embarjo_service/routes/reference.py` |
| Packaging, upgrade, rollback | `launcher/`, `tools/release/` |
| The project site (GitHub Pages) | `tools/site/build-site.mjs`, `.github/workflows/pages.yml` (called from `.github/workflows/ci.yml`) |
| What a pull request may change on the site | `tools/site/check-publish.mjs`, `tools/site/previews.mjs`, `tools/tests/site-publish.test.mjs` |
| Trace events or the inspect routes (FR-58) | `docs/api-contract.md` §9, then `service/src/embarjo_service/trace.py` and `routes/verification.py`, `mock/src/trace.ts` and `mock/src/routes/verification.ts`, the suite's `verification` area, and `docs/spec/verification/README.md` |
| How a build worker is started and read | `service/src/embarjo_service/runner.py` (PC), `service/src/embarjo_service/hosted.py` (browser) |
| The service in the browser, its page, the Pyodide version | `verify/README.md`, `tools/pyodide/lock.json` |
| What the two-Pyodide spike measured on real devices (timings, memory, isolation lessons) | `docs/spikes/pyodide-two-interpreters.md` |
| How import time and memory grow with trip length (1, 3 and 8 months on the real service), and the scripts that measure it | `docs/spikes/import-performance.md`, `tools/perf/` |
| How a build and the service avoid holding a whole trip (slices, scratch file, reads by window) | `docs/decisions/0011-datasets-by-slice-and-window.md`, `service/src/embarjo_service/datafile.py`, `service/src/embarjo_service/build_worker.py` |
| Why something was decided | `docs/decisions/`, then `docs/history.md` |
| How the first version was planned and built (work packages, waves) | `docs/archive/build-plan-2026-12.md` (archived, not maintained) |
| A term | `docs/glossary.md` |

Subsystem architecture documents and navigation help (delivery plan D-07) are added
beside this one as subsystems are built, and linked from this table.
