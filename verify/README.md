# verify: the service in the browser

The backend of the verification environment (decision record 0008, VV-14): the **real**
service and build worker running under Pyodide in two Web Workers, offered to a page as
a transport, and the page people use: a tour of five processes, one at a time, with a
system diagram, a message log and inspectors. All data is synthetic. This is for the project
site only; it is never part of the portable app.

It shows the system's logic on Pyodide's library versions. It does not show Windows,
packaging, the launcher or the PC's speed.

## Run it

```
pnpm --filter @embarjo/verify pyodide    # download Pyodide, verified against tools/pyodide/lock.json
pnpm --filter @embarjo/verify bundle     # our Python sources and a synthetic trip (default: trip 0, 2 hours)
pnpm --filter @embarjo/verify build
node verify/serve.mjs                    # http://127.0.0.1:5183/ with the isolation headers
```

`pnpm --filter @embarjo/verify dev` serves the sources with the same headers.

## The tour page

`index.html` walks through five processes. It can be read, and Next pressed, while
Python is still loading.

| Process | Steps | What it shows |
|---|---|---|
| 1 Import a trip | 11 | Folder, preview, job, the build stage by stage (at the pack stage, each pack's rows counted in the dataset file and the rows around a shared moment listed), the analyst's first query |
| 2 Add a model and rebuild | 8 | A registration refused from a browser and accepted from the command line, its checks and trial run, the trip flagged stale, a rebuild on request, the new parameters |
| 3 A model that hangs | 4 | A script that never returns: its trial run stops answering, the service ends the worker's interpreter after the hang limit, the registration is refused |
| 4 An analyst's query | 5 | Needs merged into one request, a narrower window, a filter as CQL2, the same count made on the dataset file with SQL, the map's climatology slice |
| 5 Layouts and favourites | 6 | The client's browser database: a filter saved as a favourite, a layout saved, the client started again, the view restored and both offered, each then used |

Processes 2 to 5 start from the imported trip, in any order, one at a time and once
each (the buttons in the bar); Restart gives a clean state. The page starts the service
with a hang limit of 10 seconds so that process 3 takes seconds; `?hang=120` gives the
PC's.

- **Live steps** (choose a folder, preview, start the job, the analyst sees the trip)
  make real requests with the analyst client's own API module (`client/src/api/api.ts`).
- **Registrations** are sent as the helper's command-line tool sends them (no `Origin`
  header), because only that tool may change the registry. `src/tour/models.ts` holds
  the descriptors of the two example scripts; a test holds them equal to the scripts.
- **Steps of a build** (4 to 10 of the import, 5 to 7 of the rebuild) are not performed by the page. The real worker runs
  them, far faster than anyone reads, and each step shows what the worker reported for
  that stage: the trace events of the import are placed on the step they belong to.
- **Message log**, five taps: inside the client, client and browser storage, client and
  service (HTTP), service and worker (the JSON lines), inside the worker. Press a line to open it in full.
- **Placeholder panels** (filter, time controller, plot, table, map) and a data layer
  view. They run on the client's own state store, filter model and data layer
  (`client/src/state/store.ts`, `client/src/data/dataLayer.ts`), imported through the
  `@client` alias; a probe that only listens reports what those do.
- **Browser storage** (`src/tour/storageProbe.ts`, `src/tour/Storage.tsx`): process 5
  runs the client's own persistence code (`client/src/persist/`), so favourites (saved
  queries), the analyst's own layouts (presets) and the last view are really written to
  IndexedDB and read back. A probe that only listens reports each read and write as a
  message. Two things differ from the app, both on purpose: the database is held under
  another name (`embarjo-verification-tour`), so the page never touches what the analyst
  client keeps on the same site, and it is deleted each time the page loads, so every
  reader starts from empty storage. "The client starts again" is played without leaving
  the page: the client's in-memory view and saved lists are dropped and its start-up
  reads run again. Loading a favourite and applying a saved layout are the page's copies
  of what the app's menus do, because those few lines live inside the app's screen
  components. The Browser tab of the inspector shows every store and record.
- **Inspectors**: files as the service sees them (quarantined lines marked); an SQLite
  file's tables, row counts and schema, with a read-only SQL box (the counts are made
  again at each step, after each burst of messages and whenever Run is pressed, so they
  follow a file that is written to while it is open); a NetCDF file's
  dimensions and variables, with one plane as a heat map and the cell the build read
  marked; the registered models with each chunk's inputs and outputs; and any message
  in full. They
  read only the inspect routes and the ordinary API, so they would work against a
  service on a PC started with `EMBARJO_VERIFICATION=1`.

- **Arrow inspector** (`src/tour/arrow.ts`, `src/tour/Arrow.tsx`): the client asks for
  rows as Apache Arrow, and the trace gives a binary body's size only. So the page keeps
  the bytes of each Arrow answer on their way through the transport (it only listens;
  the client gets the same bytes, status and headers) and decodes them with the Arrow
  library the client uses. The Arrow tab lists every such answer and shows its byte and
  record-batch counts, the request's parameters, its schema (column, type, missing
  values) and its rows, 50 to a page, with First, Previous, Next, Last and "Go to row".
  Times are written as ISO 8601 UTC and a missing value as ∅. Only the page on show is
  turned into text, so a 200 000-row answer costs a tablet no more than a small one. A
  step that received an Arrow answer links to it beside the narration, and so does the
  Message tab of the request. To bound memory, decoded answers are held up to 32 MB in
  all (the newest always); an older one keeps its schema and counts and says that its
  rows were let go. Unlike the other inspectors this one reads no inspect route: against
  a service on a PC it would need the same listener on that page's transport.
- **Live specification checks** (`src/tour/checks.ts`): each is a small predicate over
  what the tour has observed, cites one rule of `docs/spec/` by ID and links to its text
  on the project site. A check is judged only once its step is reached and its evidence
  shown; a failure is shown in red with what was seen, and the tour goes on. Only the
  current process is judged; what an earlier one showed stands. To add one, add an entry
  to `CHECKS`; a unit test confirms that the rule exists in the slice named.
- **Run-order illustration** (`src/tour/order.ts`, `src/tour/Order.tsx`): on the steps
  that run the models, a button in the description opens an animated picture of how the
  run order is worked out from each model's inputs and outputs, one move at a time
  (play, pause, single move, start again). It reads the registry as it stands. A move is
  a step of the working out, not a run: a model that was placed early, because
  another needed it, gets no further move when the name order reaches it. The moves
  are the page's own re-enactment of specification rule MOD-06, not product code: a unit
  test holds them to the specification's ordering fixtures, and the popup ends by
  comparing its order with the one the service sent the build worker.
- **Layout**: the step's description is the second row of the top bar, across the page.
  Below it, three columns on a wide screen, with the message log under the middle and
  right ones only, so the left column (what the step observed, then the system diagram)
  has the full height; up to 1400 px wide (an iPad) the narration
  sits beside one part at a time, chosen by tabs, and stacks above it in portrait.

`check.html` is the plain backend check; the contract tests drive the backend through it.

## The EDR query bench

`bench.html` is for checking the climatology collection (contract §2.8) by eye. Choose a
query type, set its inputs by tapping the map, and read three things: the request, the
service's reply, and the answer drawn. It is laid out for a phone first.

| Query type | The service | What the bench shows |
|---|---|---|
| position | answers | The months at the place as a small chart for each parameter. The bench then asks `cube` for the same spot, outlines the cell that answer names and says whether the two answers hold the same values |
| radius | answers | The cells within the distance, coloured by value, with the circle drawn by the page's own arithmetic. The bench then asks `cube` for the box around the circle, works out for itself which of those cells are within the distance, and says whether the two agree |
| area | answers | As cube, with the shape drawn over it. The service answers the box around the shape, so the bench counts the returned cells that lie wholly off the shape |
| cube | answers | The returned cells coloured by value, for the parameter and month chosen; step through the months; switch the tap to "reads a cell" for one cell's values |
| trajectory | answers | Each point of the path coloured by its value, and a table of each point's time, month, place and values. The bench then asks `position` at each point for its month and says whether every value agrees. A tapped path is sent without times, for one month; a path with a time at each point can be typed in the request box |
| corridor, locations, items, instances | does not offer | A well-formed request of that type and the service's own refusal |

- The request box can be edited by hand and sent, to try anything: a malformed box, an
  unknown parameter, months that run over the year end.
- **Depth.** The synthetic field has twelve levels from the surface to 500 m, and so
  does the synthetic file with depth levels (a second `--user-file`, written by
  `tools/pyodide/synthetic_netcdf.py --depth`). The plain synthetic file is surface
  only, and once it is installed the page says so: a `z` added to a request by hand is
  then refused by the service, not answered with surface values. Where there are levels
  the page offers a depth box (one depth, a list or a range)
  sent as `z`, and under each reply names the level or levels the answer was given at
  beside the page's own working of the nearest-level rule from the levels the collection
  lists. That working is held to the specification's fixtures by a unit test. The checks
  against a second query carry the same level. A cube of several levels is drawn at its
  first; north of 60° N the file holds nothing below 100 m, which shows as cells without
  a value.
- Under each reply is the service's own trace event for the request (contract §9), as
  evidence that the answer came from the service's route.
- The coastline is read from the service's basemap collection, and the dashed box is the
  extent the collection reports.
- **Install the synthetic NetCDF file** sends `climatology-install` as the command-line
  tool does, where the bundle carries the file (`--user-file`). The collection then serves
  the file's grid, which covers the demo trips' area only, so a place outside it shows how
  an installed grid answers where it has no cell. Reload to return to the formula.
- `src/bench/edr.ts` holds the bench's own arithmetic (the request text, reading
  CoverageJSON, counting cells off a shape, colours); `src/bench/main.ts` the page. It
  imports nothing from the client.

## The filter bench

`filters.html` is for checking by eye how the service filters readings (contract §3; the
filter rules of the system specification). The page imports a small synthetic trip of its
own on the service, then for each request shows the request, the raw reply, the readings
kept (in their pack's colour) and dropped (grey) on a map and on a strip over time, and
the service's own trace event.

- **A filter** is conditions on parameters (a comparison, a range, "is missing", one
  parameter divided by another, "not"), joined by "and" or "or", and an area: a box, or a
  shape with an optional hole, set by taps on the map. The filter text can also be edited
  by hand and sent.
- **Level.** Every reading, or one of the summary levels. On a level the filter is applied
  by bucket (a bucket is kept if it could hold a matching reading) or, with **Filter
  exactly**, to the readings before they are summarised.
- **The second method.** The page reads every reading of the trip once, unfiltered, and
  works the filter out for itself from the specification's rules, in its own code. Under
  each reply it says whether the service kept the same readings; on a level, whether the
  service kept every bucket that holds a matching reading (by bucket) or exactly those
  buckets with the same counts (exactly). Readings where the two differ are marked on the
  map. It also counts the readings that lie exactly on an edge of the area, and those for
  which the filter is neither true nor false. A filter the page cannot work out (one typed
  by hand with an operation it does not know) is reported as not checked. Both methods
  have the same author, so agreement is weaker evidence than a check by another party.
- **Ready-made cases** are the ones where faults were found earlier:

| Case | What it shows |
|---|---|
| A plain condition | A plain condition; readings with no temperature are dropped |
| Readings on an edge | A box whose edges lie exactly on readings: the edge is inside |
| A hole in an area | A shape with a hole: strictly inside the hole is out, the hole's edge is in |
| Missing values | "not (temperature > 11.5)" still drops readings with no temperature |
| Dividing by zero | Depth divided by speed where the speed is zero gives no value, so the reading is dropped |
| An area on a summary level | By bucket, an area keeps every bucket; exactly, only buckets with a reading in the area |
| Missing values on a summary level | "is missing" keeps any bucket with a missing value |

- The trip is written by `src/bench/casesTrip.ts` on a lattice (two packs, 30 minutes at
  1 Hz, places a whole number of steps apart) so that edges fall exactly on readings and
  the expected counts follow from how it is made; the unit tests count them. The bundle
  carries it beside the demo trips.
- `src/bench/filter.ts` holds the filter text and the second method, `filterCases.ts`
  the cases, `filters.ts` the page. `map.ts`, `page.ts` and `bench.css` are shared with
  the EDR bench.

## Tests

```
pnpm vitest run --project verify                                   # steps, trace placement, probe, the bench's arithmetic
EMBARJO_PYODIDE_DIST=verify/dist pnpm vitest run --project verify  # and the whole tour and the bench in headless Chromium
```

## Contract tests on this target

```
pnpm --filter @embarjo/verify bundle --trips 0,1:6
pnpm --filter @embarjo/verify build
EMBARJO_PYODIDE_DIST=verify/dist pnpm vitest run --project contracts contracts/tests/pyodide.test.ts
```

The suite drives the page in headless Chromium, so it needs Playwright's Chromium
(`pnpm --filter @embarjo/e2e exec playwright install chromium`). It loads `check.html`.

## Layout

| File | Role |
|---|---|
| `src/host.ts` | Page thread: starts both interpreters, joins them, replaces the build worker's when the job layer stops it; the transport |
| `src/service.worker.ts` | Web Worker 1: the service (`embarjo_service.hosted`), requests in, builds out |
| `src/build.worker.ts` | Web Worker 2: the build worker (`embarjo_service.hosted_worker`) |
| `src/syncHttp.ts` | The build worker's blocking climatology read, over a SharedArrayBuffer |
| `src/python.ts` | Starting one interpreter from the vendored Pyodide with our sources |
| `src/isolation.ts`, `public/coi.sw.js` | Cross-origin isolation where the server cannot send the headers (GitHub Pages) |
| `src/tour/`, `index.html` | The tour page: `steps.ts` (the processes), `run.ts` (what each live step does), `view.ts` (the changes made to the client's view), `models.ts` (the registrations sent), `trace.ts` (which step and tap an event belongs to), `checks.ts` (the live specification checks), `arrow.ts` (Arrow answers kept and decoded), `probe.ts` and `viewProbe.ts` (the client probe), and the React parts |
| `src/bench/`, `bench.html`, `filters.html` | The benches. Shared: `map.ts` (the map and its gestures), `page.ts` (requests, replies, trace), `bench.css`. EDR query bench: `edr.ts` (requests, reading answers, observations), `main.ts` (the page). Filter bench: `filter.ts` (the filter text, the second method), `filterCases.ts`, `casesTrip.ts` (its synthetic trip), `filters.ts` (the page) |
| `src/check.ts`, `check.html` | The backend check page, which the contract tests drive |
| `tests/tour.test.ts` | The whole tour in headless Chromium |
| `tests/bench.test.ts`, `tests/filters.test.ts` | Each bench in headless Chromium on a phone-sized touch screen |
| `build-bundle.ts` | Writes `public/bundle/`: Python sources, resources, synthetic trips (the demo trips and the filter bench's) |
| `serve.mjs` | Static server with the isolation headers (local use and the contract tests) |

## Changing the Pyodide version or packages

Edit `version` or `packages` in `tools/pyodide/lock.json`, run
`node tools/pyodide/fetch.mjs --update`, review the changed hashes, and update the
version table in `docs/decisions/0008-verification-environment.md`.

## Limits

- Each interpreter has its own in-memory file system. A build's input files are copied
  to the worker's and the dataset file copied back; nothing survives a reload.
- A slow device is several times slower than a laptop; keep tour trips to an hour or two.
- The page must be cross-origin isolated, or a build cannot read climatology.
