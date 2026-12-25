# service/

The real backend: our own OGC-shaped FastAPI service on `127.0.0.1:8743`, implementing
`docs/api-contract.md` exactly as the mock does. All data handled here in development and
tests is SYNTHETIC.

## Run it

```sh
uv sync
pnpm exec tsx synth/src/cli.ts /tmp/embarjo-trips 0     # a synthetic trip to import
EMBARJO_USER_DATA=/tmp/embarjo-user EMBARJO_DATA_ROOTS=/tmp/embarjo-trips uv run embarjo-service
```

Settings come from the environment (the launcher sets them):

| Variable | Meaning | Default |
|---|---|---|
| `EMBARJO_USER_DATA` | User data folder: `user.sqlite`, `datasets/`, `models/`, `logs/` | `~/embarjo-data` |
| `EMBARJO_DATA_ROOTS` | Data folders the trip picker starts from (path-separator list); any folder on the PC can still be browsed or pasted (FR-01) | `<user data>/trips` |
| `EMBARJO_PORT` | Port (the guard accepts only `127.0.0.1:<port>`) | `8743` |
| `EMBARJO_HANG_SECONDS` | FR-25 hang limit [proposed] | `120` |
| `EMBARJO_VERIFICATION` | `1` serves the trace events and read-only inspect routes (FR-58, contract §9). For verification with synthetic data only: never on a service that holds real data and can be reached from a network | `0` |
| `EMBARJO_SEED_MODELS` | `0` skips copying and registering the example models on first start | `1` |
| `EMBARJO_SLICE_ROWS` | Rows a build or an answer handles at a time (decision record 0011). For tests, which set it low so a small trip spans many slices; results do not depend on it | unset (50 000 read, 100 000 stored or answered) |

## Layout (`src/embarjo_service/`)

| Module | Role |
|---|---|
| `app.py` | FastAPI app: local-request guard (NFR-11), OGC error shape, route registration |
| `routes/` | One module per contract area: `common`, `reference`, `catalogue`, `observations`, `processes`, and `verification` (registered only with `EMBARJO_VERIFICATION=1`) |
| `trace.py` | The trace event ring of the verification extension (FR-58) |
| `runner.py` | The job runner seam: how the job layer starts a build worker and reads its lines (a child process here) |
| `hosted.py`, `hosted_worker.py` | The service and the build worker for a host without sockets, threads or processes (the browser build, `verify/`); no browser imports, tested under CPython |
| `core.py` | Durable state, build fingerprint (stale check), orphan check, dataset file paths |
| `store.py` | `user.sqlite`: JSON documents, migrated by schema version, never rebuilt |
| `datafile.py` | Dataset files: one SQLite file per build, disposable, format-versioned; written a slice at a time and read by window, never held whole (decision record 0011) |
| `jobs.py` | One build at a time, queue, cancel, keep/discard, hang restart, crash recovery |
| `build_worker.py` | One build in its own process, a slice at a time: read, quarantine, one row per pack reading (to a scratch file), then models, climatology and levels written chunk by chunk |
| `ingest.py`, `levels.py`, `cql2.py`, `mapping.py` | Ports of the mock's trip reading, overview levels, CQL2 evaluation and mapping rules |
| `climatology.py`, `arrow.py` | Climatology fields (synthetic, or an installed NetCDF read with xarray) and their validation; Arrow IPC writer |

Models run only inside `build_worker.py` (builds and registration trial runs), never in the
service process. The climatology is served by our own code (decision record 0006): the
synthetic field until a NetCDF is installed with `embarjo-model climatology-install`, then
that file, validated against the mapping and held in memory.

## Tests

- `uv run pytest service` covers what the shared suite cannot reach: hang detection,
  restart recovery, `user.sqlite` schema versioning, the guard.
- The shared contract suite runs against the service in CI (`contract-service` job). Locally:
  start the service as above, then
  `EMBARJO_SERVICE_URL=http://127.0.0.1:8743 pnpm vitest run --project contracts contracts/tests/service.test.ts`.
- The browser journeys run against the service too (`e2e-service` job), each test on its
  own service: `pnpm --filter @embarjo/e2e test:service` (`e2e/README.md`).
