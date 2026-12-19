# Verification extension

An optional part of the HTTP API that lets a viewer follow what the service does and look
at what it has stored: an ordered list of **trace events**, and **read-only inspect
routes** over the service's files. It exists so that people can verify the system step by
step with synthetic data. The analyst client never uses it, and a service that was not
started with it behaves exactly as the other slices say.

Traces to FR-58, NFR-11.

```mermaid
sequenceDiagram
  participant V as Viewer
  participant S as Service
  participant W as Build worker
  V->>S: POST /processes/trip-import/execution
  S-->>V: 201 job
  Note over S: events: job accepted, job running
  S->>W: job line
  Note over S: event: pipe to-worker
  W-->>S: progress, beat, trace lines
  Note over S: events: pipe from-worker, job running, worker summaries
  W-->>S: result line
  Note over S: events: pipe from-worker, job successful
  V->>S: GET /_trace?since=0&wait=20
  S-->>V: events, next, dropped
  V->>S: GET /_inspect/files?root=user
  S-->>V: entries
```

## Switching it on

- **VE-01 [Required]** The extension is off unless the service is started with the
  environment variable `EMBARJO_VERIFICATION` set to `1`. The launcher's settings file
  ([operations](../operations/README.md)) cannot turn it on. The landing page carries
  `x-uuv-verification`: `true` when it is on, `false` otherwise.
- **VE-02 [Required]** When it is off, every path below answers 404 `NotFound`, as any
  unknown path does, and no event is recorded.
- **VE-03 [Required]** The local-request guard of [HTTP API basics](../api/README.md)
  stands in front of every path of the extension. Nothing else protects it: it must
  never be enabled on a service that holds real data and can be reached from a network.

## Trace events

- **VE-04 [Required]** An event is a JSON object with `seq` (a whole number, 1 for the
  first event after the service starts, rising by 1), `time` (UTC, ISO 8601), `source`
  (`service` or `worker`), `kind`, and the fields of its kind. A reader must ignore kinds
  and fields it does not know.
- **VE-05 [Required]** The service keeps the newest 5000 events. Older ones are dropped.
- **VE-06 [Required]** `GET /_trace` returns `{events, next, dropped}`:

  | Parameter | Meaning | Default | Allowed |
  |---|---|---|---|
  | `since` | Return events whose `seq` is greater | 0 | whole number ≥ 0 |
  | `limit` | Most events returned, oldest first | 1000 | 1 to 1000 |
  | `wait` | Seconds to wait for a first event when there is none | 0 | 0 to 25 |

  `next` is the `seq` of the last event returned, or `since` when none is; a reader
  passes it as the next `since`. `dropped` counts events after `since` that are no longer
  kept. A parameter outside its range → 400 `InvalidParameter`.
- **VE-07 [Required]** A `since` greater than the newest `seq` counts as 0: the reader
  last read an earlier run of the service, and starts again from the oldest event kept.
- **VE-08 [Required]** With `wait`, a read that would return no event waits until one is
  recorded or the time has passed, whichever is first, and then answers as VE-06.
- **VE-09 [Required]** Kind `http` (source `service`): one event per request once its
  response is complete, including requests the guard refuses, and excluding requests to
  the extension's own paths. Fields:

  | Field | Value |
  |---|---|
  | `method`, `path`, `query` | As received; `query` without its `?` |
  | `request.headers` | Those present of `host`, `origin`, `accept`, `content-type`, `prefer` |
  | `request.bytes`, `response.bytes` | Body sizes |
  | `request.body`, `response.body` | The body as text when it is JSON or text of at most 16 384 bytes, else `null` |
  | `response.status` | Status code |
  | `response.headers` | Those present of `content-type`, `location`, `x-uuv-filter-mode` |
  | `ms` | Time taken, milliseconds |

- **VE-10 [Required]** Kind `job` (source `service`): one event per job state change and
  per progress report, with `job`, `process`, `dataset`, `status`, `progress`, `message`,
  `stage` (the build stage of a progress report, else `null`) and `queue_position` (the
  job's place among jobs not yet started, counting from 1; 0 once it has started).
- **VE-11 [Required]** Kind `pipe` (source `service`): one event per line between the
  service and a build worker, with `direction` and `line`.
  - `to-worker`: the job handed over, as `{kind, folder, out, models, exclude,
    climatology_version}`: `kind` is `build`, `variant` or `trial`, and `models` the
    names of the models to run, in order.
  - `from-worker`: a progress line `{progress, message, stage}` for each stage a build
    reports (`read`, `packs`, `models`, `climatology`, `levels`, `store`, in that order
    for an import).
- **VE-12 [Incidental]** An implementation whose build worker is a separate program also
  records, as `from-worker` lines, each `{beat, phase}` line around a model call and the
  final line: `{result: {outcomes, annotations, packs, quarantined}}` (counts, not the
  result itself) or `{error}`. An implementation that builds in-process has no such lines.
- **VE-13 [Incidental]** Events of source `worker` summarise what a build read, computed
  and wrote. They never carry row values, only counts and statistics:

  | Kind | Fields |
  |---|---|
  | `file` | `pack`, `name`, `sha256`, `rows`, for each trip file read |
  | `quarantine` | `rows`, `dropped_repeats`, `first` (at most 20 quarantine entries) |
  | `packs` | `packs` (each pack's id, time span and rows), `rows` |
  | `model-chunk` | `model`, `rows`, `time_start`, `time_end`, `inputs`, `outputs`, `annotations` |
  | `climatology` | `version`, `url` |
  | `levels` | `levels`: `seconds` and `buckets` of each overview level |
  | `stored` | `path`, `bytes`, `rows` |

  In `model-chunk`, each input and output column is summarised as `{n, nan, min, max}`
  when numeric (`min` and `max` absent when every value is missing) and as
  `{n, distinct}` otherwise.

## Inspect routes

- **VE-14 [Required]** Files are addressed by a `root` and a `path` inside it, with `/`
  between folders. `GET /_inspect/files` without parameters lists the roots as
  `{roots: [{id, label, path}]}`, in this order: `user` (the user data folder), then
  `trips-1`, `trips-2`, … (the configured trip folders), then `dataset-{id}` for each
  catalogued trip in id order (the folder its files were imported from).
- **VE-15 [Required]** No route reaches outside a root. An unknown root → 404
  `NoSuchRoot`. A path that leaves its root, by `..`, by starting with `/` or through a
  link → 400 `OutsideRoot`. A path that does not exist → 404 `NoSuchFile`. These are
  checked in that order.
- **VE-16 [Required]** `GET /_inspect/files?root=&path=` lists a folder as
  `{root, path, entries}`; `path` defaults to the root itself and is echoed without
  leading or trailing separators. Each entry has `name`, `path` (from the root), `kind`
  (`folder` or `file`) and `size` (bytes; `null` for a folder). Folders come first, then
  files, each by name. A file → 400 `NotAFolder`.
- **VE-17 [Required]** `GET /_inspect/file?root=&path=&offset=&limit=` reads part of a
  UTF-8 text file. `offset` (default 0, ≥ 0) and `limit` (default 65 536, 1 to
  1 048 576) are in bytes; outside those ranges → 400 `InvalidParameter`. A folder → 400
  `NotAFile`. The answer is `{root, path, size, sha256, offset, length, text, eof}`,
  where `size` and `sha256` describe the whole file, `offset` and `length` the bytes
  actually returned, and `eof` is true when they reach the end of the file.
- **VE-18 [Required]** A read returns whole characters only (`readText`):
  1. take the bytes from `offset`, at most `limit` of them;
  2. if `offset` is not 0, skip up to 3 leading bytes that continue a character begun
     earlier (bytes of the form `10xxxxxx`), and add the number skipped to `offset`;
  3. drop up to 3 trailing bytes, the fewest that leave valid UTF-8;
  4. if no such cut gives valid UTF-8, or the text holds a NUL character → 400 `NotText`.
- **VE-19 [Required]** `POST /_inspect/sql` with `{root, path, sql, limit?}` runs one
  SQL statement on an SQLite file, opened read-only, and answers
  `{columns, rows, truncated}`: at most `limit` rows (default and maximum 1000) as lists
  in column order, `truncated` true when more rows existed. A binary value is given as
  `{"bytes": n}`. A body without a text `sql`, or a `limit` out of range → 400
  `InvalidParameter`; then root and path are checked (VE-15; a folder → 400 `NotAFile`);
  a file that is not SQLite → 400 `NotSqlite`; a statement that fails, that would change
  the file, that runs longer than 5 seconds, or more than one statement → 400
  `InvalidSql`. The file is never changed.
- **VE-20 [Required]** `GET /_inspect/netcdf?root=&path=` describes a NetCDF file:
  `{root, path, size, dimensions, variables, attributes}`, where `dimensions` maps each
  name to its length and each variable has `name`, `dimensions`, `shape`, `dtype` and
  `attributes`. A file that is not NetCDF → 400 `NotNetcdf`.
- **VE-21 [Required]** With `variable=` and `index=` the answer also has `slice`. `index`
  is a comma-separated list of `dimension:position` (positions from 0) fixing some of the
  variable's dimensions; at most two may remain, and at most 100 000 cells, else 400
  `SliceTooLarge`. `slice` is `{variable, index, dimensions, shape, coordinates, values}`
  with `values` nested by the remaining dimensions and a missing value as `null`. An
  unknown variable → 404 `NoSuchVariable`; an unknown dimension or a position outside it
  → 400 `InvalidParameter`.
- **VE-22 [Required]** An implementation serves the files it has. One that keeps no
  SQLite or NetCDF file still applies VE-15, and answers `NotSqlite` or `NotNetcdf` for
  the text files it does have.

## Fixtures

| File | Operation | Runs against |
|---|---|---|
| [fixtures/http.json](fixtures/http.json) | `httpExchange`: the extension switched off | a service holding no datasets |
| [fixtures/enabled.json](fixtures/enabled.json) | `verificationExchange`: the same, on a service started with the extension | a service holding no datasets |
| [fixtures/read-text.json](fixtures/read-text.json) | `readText(text, offset, limit)` (VE-18) | the function |
| [fixtures/trace-since.json](fixtures/trace-since.json) | `traceSince(added, since, limit)`: the answer of VE-06 after `added` events were recorded | the event list |
