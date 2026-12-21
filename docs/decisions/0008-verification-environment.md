# 0008. Verification environment: trace events, inspect routes and the service in the browser

**Status:** Proposed, 19 December 2026. The owner made the design choices below in a
recorded interview and reviewed them as a slide deck (versions 1 to 3) on the same day;
this record awaits sign-off with the contract and requirement changes it brings
(API contract v0.9 §9, SRD FR-58, V&V strategy VV-14).
**Builds on:** decision records 0001 (our own service), 0006 (climatology through our
own EDR collection) and 0007 (sensor packs). A spike (two interpreters in one tab, not
merged) supplied the measurements; its findings are kept in
[the spike report](../spikes/pyodide-two-interpreters.md).

## Context

The system specification (decision record 0004) lets the system be rebuilt, but it does
not let a person *see* the system work. The owner wants an environment in the browser in
which they and stakeholders can walk through each process (import a trip, add a model
and rebuild, query) and open every artefact on the way: text files, Python models, SQLite
databases, the NetCDF climatology, and the messages between client and service, service
and build worker, and worker and model. Nothing may be mocked.

The existing stakeholder walkthrough (D-13) runs on the mock, which is a second
implementation, so it shows the design and not the real code. It stays as the light
overview.

## Decision

1. **Instrument the backend, not the viewer.** The service records one ordered stream of
   **trace events** and offers **read-only inspect routes** over its files. A viewer
   reads only these, so it does not care where the backend runs: in the browser, or
   later as a hosted demo with synthetic data.
2. **A vendor section of the API contract, off by default.** Trace and inspect are
   contract §9, contract-tested on every backend. They exist only when the service is
   started with `EMBARJO_VERIFICATION=1`; the launcher's settings file cannot turn them
   on, and the product never does. The local-request guard (NFR-11) is their only
   protection, which is enough on one PC and in a browser tab.
3. **Real data never goes on an Internet-hosted backend, without exception** (owner's
   rule). A hosted backend holds synthetic data only, so the extension needs no further
   protection there.
4. **The real service and build worker run in the browser under Pyodide, in two
   interpreters** (two Web Workers), joined by the same JSON-lines protocol as on the PC.
   Two interpreters keep the process boundary: cancel and the hang watchdog (FR-25) end
   the worker's interpreter, exactly as they kill the worker process. One interpreter is
   the fallback only if a device forces it.
5. **A job runner seam in the product code.** The job layer starts a build worker and
   reads its lines through a small interface with two implementations: a child process
   on the PC, and a host-supplied one where there are no processes. The job layer itself
   is written once, as coroutines: on the PC they run on an event loop of their own in
   the job thread; in the browser, on the service's loop. Work the service hands to a
   thread pool goes through one function that runs it in place where there are no
   threads.
6. **The blocking climatology read stays as it is** (owner's choice). The build worker
   reads the EDR collection over HTTP in the middle of synchronous Python (FR-27). In the
   browser that read is carried over a SharedArrayBuffer to the service's interpreter,
   so the product code is unchanged. It needs a cross-origin isolated page; GitHub Pages
   cannot send the headers, so the page installs a service worker that adds them to the
   page and its scripts only.
7. **Pyodide is vendored and hash-locked** (NFR-12): `tools/pyodide/lock.json` pins the
   interpreter and every package file by SHA-256, and `tools/pyodide/fetch.mjs` downloads
   and verifies them at build time. Nothing is loaded from a CDN when the page runs. The
   files (about 36 MB) are not committed. This applies to the site only: Pyodide is not
   part of the portable app.
8. **The contract tests gain a third target**: the service and worker in two Pyodides
   inside headless Chromium. This is what keeps the browser build honest.
9. **Requirements:** FR-58 (trace events and inspect routes; tested) and VV-14 (the
   browser environment; inspected).

Delivery is in five pull requests. The first (this one) carries items 1 to 9 and a small
page that proves the backend on a device. The second carries the rest: the tour of the
import, the message log, the placeholder panels, the inspectors (files, SQLite, NetCDF,
models, messages), the live specification checks, the tablet layout, and the three
further processes (add a model and rebuild; a model that hangs; an analyst's query).

## Where the build departs from the deck

- **A waiting read, not a server-sent stream.** The deck proposed a server-sent event
  stream at `/_trace`. The contract instead has `GET /_trace?since=&wait=`, which waits
  up to 25 seconds for the next event. Reason: every backend is reached through the same
  request-and-response transport (HTTP, the mock's handler, a message to a Web Worker),
  and a waiting read behaves identically on all three and is simple to contract-test. A
  stream would have needed a second code path for two of the three. The delay it adds is
  nil: a read returns the moment an event is recorded.
- **The mock reports less than the service.** The mock builds in-process, without a
  worker pipe, a SQLite file or a NetCDF file. It implements every route and every
  refusal, and reports the events the contract requires (`http`, `job`, and the job and
  progress lines of `pipe`). Heartbeat lines and the worker's own summaries are marked
  as the service's only (contract §9.2, specification VE-12 and VE-13).
- **The steps of a build are shown, not performed** (second pull request). The deck's
  mockup stepped through a build as it ran. The real build of a tour-sized trip takes about a second and the
  product has no way to hold a worker between stages; adding one for the tour would
  change product code for a viewer. The page therefore lets the build run, and each of
  steps 4 to 10 shows what the worker reported for that stage. The messages are real
  and in order; what is lost is watching a stage while it is in progress.
- **The page imports client source files** (store, filter model, data layer, catalogue
  refresh, API module) rather than embedding the app. This keeps the placeholder panels
  honest, at the cost of a second package that breaks when those modules change shape;
  the tour's browser test in CI is the guard.

- **The hung model is shown at registration, not in a build.** The deck planned a build
  that a hung model interrupts. In the product a model cannot be registered without a
  trial run in a worker under the hang limit (specification MOD-11), so the bundled
  example that never returns is stopped there and refused, and no build ever runs it.
  The page shows that path, which is the one a scientist would meet: the worker's
  interpreter is ended, a fresh one started, and the registration refused. A hang that
  appears only on a real trip's data goes through the same job-layer code and is covered
  by the service's own tests, not by the page.
- **The page plays the command-line tool.** Registry changes come only from the helper's
  tool, which reads a script's descriptor by loading it. There is no command line in a
  browser tab, so the page sends the tool's request itself (no `Origin` header), with a
  copy of the two example scripts' descriptors that a test holds equal to the scripts.
  It first sends the same request as a browser would and shows the refusal. The models
  still run only in the build worker.
- **A short hang limit on the page.** The tour starts the service with a hang limit of
  10 seconds (120 on the PC, `?hang=` changes it) so that the hung model is stopped
  while the reader watches. The limit is a start-up setting, not a change to the code.
- **Processes run once and in a fixed direction.** After the import, the other four
  processes can be started in any order, one at a time, each once; Restart gives a
  clean state. This follows the owner's forward-only rule and avoids undoing registry
  changes behind the reader's back.
- **Overview levels are explained, not exercised.** The data layer reads a level only
  when a window holds more than 200 000 rows, which a tour-sized trip never does (two
  hours of three packs is 21 600). The page shows the rule and the sum for the current
  window; the level path stays covered by the contract tests.

- **Browser storage is real, but the page's own, and the restart is played.** The fifth
  process (the owner's addition, 20 December 2026) runs the client's own persistence
  code on the browser's database. Three things differ from the app. The database has
  another name on this page, because the page and the analyst client are served from one
  site and would otherwise share the analyst's data. It is emptied on every load, which
  keeps the tour repeatable but means the page does not show data surviving a real
  reload: "the client starts again" drops the client's in-memory view and saved lists
  and runs its start-up reads again, in the same tab. And loading a favourite or
  applying a saved layout is the page's copy of what the app's menus do, because that
  logic sits inside the app's screen components and cannot be imported without them.
  The layouts shipped with the app are named but not listed, for the same reason.
- **The run-order picture is a re-enactment.** The worker reports the order it used, not
  how it reached it, so the optional animation of the ordering rule is worked out by the
  page. It is held to the specification's ordering fixtures by a test, and it shows
  beside its result the order the service actually sent the worker.
- **A check has to say what it expects.** The owner's rule is that checks cite the
  specification and never restate it. A predicate cannot be empty, so each check holds
  the smallest expectation that judges the observation (for example, that the dataset id
  equals the one made from the file hashes), shows only the rule's ID and what was seen,
  and links to the rule's text. The specification stays the one place a rule is worded;
  the expectation in code is a second place it is encoded, as its conformance fixtures
  already are.

## Consequences and risks

- **It verifies logic, not the product.** Windows, CPython performance, packaging and
  the launcher are not shown. The page says so, and the portable folder's smoke test
  remains the evidence for those.
- **Library versions differ** from our hash-locked ones, because Pyodide ships its own
  builds:

  | Package | Pyodide 314.0.8 (Python 3.14.2) | Our lock |
  |---|---|---|
  | fastapi | 0.136.1 | 0.167.0 |
  | starlette | 1.0.0 | 1.10.0 |
  | pydantic | 2.12.5 | 2.14.4 |
  | numpy | 2.4.6 | 2.3.5 |
  | pandas | 3.0.2 | 2.3.3 |
  | pyarrow | 22.0.0 | 26.0.1 |
  | xarray | 2026.2.0 | 2026.12.0 |
  | netCDF4 | 1.7.4 | 1.7.6 |

  pandas is a major version apart. Our code runs unchanged on both, and the whole
  contract suite passes on both; where an API ever differs, the fix goes in the code,
  never in a shim. The page lists the versions it runs.
- **Seam drift.** The runner seam and the coroutine job layer are new product code on the
  critical path of every build. The existing service tests and the contract suite run
  through them on the PC, and the hosted variant is also driven under CPython by unit
  tests, so a difference shows in the Python lane before it reaches a browser.
- **A third backend to keep.** Mock, service and Pyodide target all run the contract
  suite. If the cost bites, the Pyodide build could replace the mock later.
- **Isolation service worker.** It caused every device failure in the spike. It handles
  only navigations and scripts, and the page reinstalls it whenever it finds itself not
  isolated.
- **Memory and slow devices.** The spike measured about 410 MB for the tab on a
  Chromebox and ran on an iPad; a slow device is about five times slower than an iPad.
  Tours use synthetic trips of an hour or two.
- **Exposure.** With the extension on, anything that gets past the guard can read the
  user data folder, the trip folders and every catalogued trip's source folder, and run
  read-only SQL. That is why it is off by default and why item 3 is absolute.
- **Tracing costs.** With the extension on, each response body is held once more in
  memory while it is measured, and the worker computes column statistics per model
  chunk. Neither happens when it is off.

## Alternatives considered

- **One interpreter** for service and worker: smaller, but no process boundary, so
  cancel, the hang watchdog and crash isolation could not be shown.
- **Service only, with scripted requests** instead of the real client logic: least work,
  but the client would not be verified.
- **Fetch the climatology before the build** and pass it in: removes the blocking read,
  the SharedArrayBuffer and the isolation service worker, but moves FR-27's read, which
  changes product behaviour for the sake of the viewer. The owner chose not to.
- **JavaScript Promise integration** instead of SharedArrayBuffer: a shallow test passed
  in the spike, but a real build never resumed in Chrome. Not usable yet.
- **Committing Pyodide to the repository**: 36 MB of binaries in a repository that will
  be public with its history. A pinned download is equivalent and reviewable.
