# Spike: the real service and build worker in two Pyodides

**Status:** Archived findings, 19 December 2026. This was the go or no-go check for
option B of the verification environment proposal: the real FastAPI service in one
Pyodide (Web Worker 1) and the real build worker in a second one (Web Worker 2). The
spike's code was throwaway and was never merged: it survives only in the closed pull
request 19 (last commit `bb3349e`). All data was synthetic.

The text below is the spike's report as written on the day, kept because the device
measurements and lessons are recorded nowhere else. It describes the spike's harness,
not the product. For what was built from it, see
[decision record 0008](../decisions/0008-verification-environment.md) and
`verify/README.md`.

## What happened next

| Spike finding | Outcome in the build (decision record 0008) |
|---|---|
| Go for two interpreters | Adopted (item 4) |
| Seams 1 and 2: job engine and thread pools | Built into the product code as a job runner seam (item 5) |
| Seam 4: blocking climatology read, or fetch it before the build | The blocking read stays, with the isolation service worker; the owner chose not to move FR-27's read (item 6) |
| Pyodide loaded from a CDN | Vendored and hash-locked, fetched at build time (item 7) |
| Run the contract tests against the Pyodide build | Done, as a third contract-test target (item 8) |
| Hang watchdog untested | The tour now shows a model that hangs and the service ending the worker's interpreter |
| Memory and slow devices | Tours use synthetic trips of an hour or two |
| Safari itself on iPadOS; an iPad tab's memory limit | Still not measured |

## Verdict

**Go for option B, on a laptop and on an iPad.** A one-day synthetic trip imports end to
end across the two interpreters. The local-request guard, models, climatology, overview
levels and the Arrow queries all run on unchanged product code. Memory on the iPad is the
item to watch (see below).

## Measurements

These came from headless Chromium on a GitHub Actions runner with a cold cache, over
several runs. They are a single machine and not a benchmark.

| What | Result |
|---|---|
| Boot both interpreters in parallel, packages included | 6.5 to 8.3 s |
| Download: service (core, fastapi, numpy, pandas, pyarrow, xarray, netCDF4) | 33 MB transferred, 48 MB decoded |
| Download: worker (core, numpy, pandas) | 8 MB more, at most. Its core files are the same as the service's |
| WebAssembly memory after the run: service / worker | 174 MB / 94 MB, about 270 MB together |
| Import one day (86,400 rows a sensor, 48 files, models, climatology, levels) | 2.7 to 3.5 s (CPython on this sandbox: about 1.0 s) |
| Query one day of raw rows as Arrow (10 MB) | 2.6 to 3.4 s (CPython: 1.8 s) |
| Query the same day at the 1 min level as Arrow | 14 to 18 ms |
| Write and read a 12 × 90 × 180 NetCDF file with xarray | 1.0 to 4.6 s (the first run includes imports) |
| Guard: a request with a foreign Host | 421, as on the PC |

The whole-tab memory API was not available in headless Chromium, so the figures above are
the WebAssembly heaps only.

### On the owner's devices (19 December 2026)

Both runs used the GitHub Pages preview, which is built with the latest main merged in. By
then main held the sensor-packs build, so the trip had three packs and about 259,000 rows
(the CI figures above are from the earlier two-sensor trip, about 173,000 rows). The spike
code needed no change for that.

| What | iPad (Chrome on iPadOS, Safari's engine) |
|---|---|
| Cross-origin isolated through the service worker | yes |
| Boot both interpreters | 6.9 s |
| Import one day, three packs | 4.7 s |
| Query one day of raw rows as Arrow (24.7 MB) | 3.6 s |
| Query the same day at the 1 min level (1.3 MB) | 72 ms |
| NetCDF write and read | 0.7 s |
| Whole run | 16.4 s |
| WebAssembly memory after the run: service / worker | 435 MB / 282 MB, about 717 MB together |

**Memory is the item to watch.** 717 MB worked, but it is far above the CI figure and
iPadOS ends tabs that use too much. A tour on an iPad should use trips of a few hours.

A Chromebox (Chrome 160 on ChromeOS) also **passed** the whole run, isolated by the
service worker, with the same three-pack one-day trip. It is about five times slower than
the iPad:

| Chromebox | |
|---|---|
| Both interpreters ready | 17 s (first request answered at 32 s) |
| Import one day, three packs | 24.9 s |
| Query one day of raw rows as Arrow | 11.0 s |
| Query the same day at the 1 min level | 93 ms |
| NetCDF write and read | 2.7 s |
| Whole run | 99 s |
| Memory of the whole tab, measured by the browser | 273 MB after boot, 412 MB at the end |

The browser's own measurement (412 MB) is lower than the sum of the WebAssembly memory
sizes (717 MB, the same as on the iPad), because memory that is reserved but never touched
is not counted. The real figure on the iPad is therefore probably nearer 400 MB than
700 MB, but Safari offers no measurement to confirm it. Its earlier failed runs were caused
by the spike page, not the design, and they shaped the notes below.

**Slow devices set the pace of a tour.** A tour should import a trip of an hour or two and
query the 1 min level, so that a step takes seconds on the slowest device.

### What the device runs taught us

- **A service worker that passes every request through is fragile.** On the Chromebox, one
  of 48 trip file downloads failed inside it and the run stalled for minutes. The trip now
  travels as one archive, and the service worker handles only the page and its scripts.
- **The page must put its own isolation back.** A version that removed the service worker
  left the page without isolation, and the build then hung. The page now reinstalls the
  service worker whenever it is not isolated, and says so plainly if that fails.
- **JS Promise integration is not a way round isolation yet.** Chrome offers it, and a
  shallow self-test passed, but a real build never resumed after its first climatology
  read. So the design depends on cross-origin isolation and SharedArrayBuffer.

## Library versions differ from ours

Pyodide 314.0.8 (Python 3.14.2) ships its own builds:

| Package | Pyodide | Our lock |
|---|---|---|
| fastapi | 0.136.1 | 0.167.0 |
| starlette | 1.0.0 | 1.10.0 |
| pydantic | 2.12.5 | 2.14.4 |
| numpy | 2.4.6 | 2.3.5 |
| pandas | 3.0.2 | 2.3.3 |
| pyarrow | 22.0.0 | 26.0.1 |
| xarray | 2026.2.0 | 2026.12.0 |
| netCDF4 | 1.7.4 | 1.7.6 |

Our code ran unchanged on all of these. pandas is a major version apart, which is the
largest gap. The contract tests should run against the Pyodide build before anything is
relied on.

## Seams a real build needs

The spike's harness worked around these. It concluded that a real build would add them
to the product code, each small:

1. **Job engine.** It uses a thread, a subprocess and a blocking queue read. Pyodide has no
   threads or subprocesses. The harness re-implements the job loop as a coroutine for
   import and rebuild only (cold start is not wired). Seam: the job engine takes an
   asynchronous runner, with a subprocess runner on the PC and a Web Worker runner in the
   browser.
2. **Thread pools.** Routes hand work to a thread pool (`run_in_threadpool`, and sync
   endpoints). The harness runs that work inline. Queries are serialised anyway (AR-08),
   so nothing observable changes. Seam: one function of our own for "run off the event
   loop", instead of patching a library.
3. **Two file systems.** Each interpreter has its own. Before a build, the runner copies the
   trip files and the model files into the worker. Afterwards it copies the dataset file
   back. For one day that is 12 MB in. Shared browser storage (OPFS) could remove the
   copy later.
4. **The worker reads climatology over HTTP (FR-27).** The spike keeps that call unchanged.
   The worker's `urllib` gets a handler that makes a synchronous call to the service over
   a SharedArrayBuffer. This needs cross-origin isolation. GitHub Pages cannot set the
   headers, so the page installs a small service worker that adds them. This works in
   Chromium and in Safari's engine on iPadOS. A simpler choice for a real build is to
   give the worker its climatology before the build starts, which removes the
   synchronous call, the SharedArrayBuffer and the need for isolation altogether. That
   changes where FR-27's read happens, so it needs a decision.
5. **Resources beside the code.** The service looks for `contracts/reference` and
   `helper/examples` next to its package, so the bundle ships them.

## Not yet shown

- Safari itself on iPadOS (the iPad run used Chrome, which shares Safari's engine), and
  how much memory an iPad tab may use before it is ended.
- The hang watchdog (FR-25). The worker blocks in synchronous Python, so the service would
  stop it by terminating Web Worker 2 from the page. That is plausible, but untested.
- The service's start-up and shut-down (lifespan, crash recovery). They were skipped,
  because the jobs are run by the harness.
- Loading Pyodide from cdn.jsdelivr.net is acceptable only for the spike. A real build
  vendors and hash-locks it (NFR-12).

## How it was run

The spike had a test page, a script that bundled our Python code, reference data and a
one-day synthetic trip, and a CI workflow that ran the page in headless Chromium and
printed the results. The page was also published in the pull request's preview, which
is how it was run on the iPad and the Chromebox. None of this is on main.
