# Jobs and processes

Everything that changes server state goes through a *process*, called with
`POST /processes/{id}/execution`. Builds (import, rebuild, cold start) are long and run as
*jobs*, one at a time, in a separate worker, with progress, a queue and cancel. This slice
covers the process interface and the job lifecycle. What each build computes is in
[import](../import/README.md) and [models](../models/README.md); what it changes in the
catalogue is in [catalogue](../catalogue/README.md).

Traces to FR-04, FR-08 to FR-10, FR-21, FR-24, FR-25, FR-28, AR-08, NFR-06.

## Processes

- **JOB-01 [Required]** `GET /processes` lists every process with `id`, `version` and
  `jobControlOptions` (`async-execute` for the three builds, `sync-execute` for the
  rest). `GET /processes/{id}` describes one; unknown → 404 `NoSuchProcess`.
- **JOB-02 [Required]** The processes:

  | Process | Mode | Caller | Inputs | Result |
  |---|---|---|---|---|
  | `fs-list` | sync | client | `path?` | IMP-16 |
  | `trip-preview` | sync | client | `folder` | a quick look that reads no rows: IMP-14, IMP-19, IMP-20 |
  | `trip-import` | async | client | `folder`, `label`, `on_existing?` | job, or the existing dataset |
  | `dataset-rebuild` | async | client | `dataset` | job |
  | `cold-start-run` | async | client | `dataset`, `start_time`, `window`, `label` | job (variant id in results) |
  | `build-resolve` | sync | client | `dataset`, `choice` (`keep`, `discard`) | `{dataset, status}` |
  | `dataset-delete`, `dataset-relabel`, `variant-delete` | sync | client | see catalogue | |
  | `tags-rename`, `tags-merge` | sync | client | see annotations | |
  | `system-status` | sync | client | none | see operations |
  | `model-register`, `model-disable`, `model-enable`, `model-remove`, `model-revert` | sync | command line | see models | |
  | `climatology-install`, `mapping-update` | sync | command line | see reference data | |

- **JOB-03 [Required]** The request body is `{"inputs": {...}}` (a missing or non-object
  `inputs` counts as empty). A required string input that is missing or blank → 400
  `InvalidInput` naming it. A command-line process called with an `Origin` header (that
  is, from a browser) → 403 `CommandLineOnly`.
- **JOB-04 [Required]** A sync process answers 200 with its result. An async process
  answers **201** with the job document and `Location: /jobs/{jobID}`, whatever the
  `Prefer` header says; `trip-import` of an already imported file set with
  `on_existing: "open"` answers 200 `{dataset, existing: true}` without a job.

## Jobs

```mermaid
stateDiagram-v2
  [*] --> accepted: submitted, nothing running
  [*] --> queued: submitted behind another job, or its dataset awaits keep/discard
  accepted --> running
  queued --> running: first in submission order whose dataset is not awaiting a choice
  running --> successful
  running --> failed
  running --> dismissed: DELETE /jobs/{id}
  accepted --> dismissed: DELETE
  queued --> dismissed: DELETE
  running --> failed: service restarted
```

- **JOB-05 [Required]** A job document: `jobID`, `processID`, `type: "process"`, `status`,
  `progress` (0–100), `message`, `created`, `started`, `finished` (UTC or null),
  `dataset`, and links `self` and `results`. `GET /jobs` lists recent jobs (at least the
  last 200), `GET /jobs/{id}` one (unknown → 404 `NoSuchJob`).
- **JOB-06 [Required]** One build runs at a time. A job submitted while another is
  accepted, queued or running, or whose dataset awaits keep/discard (FR-10), starts
  `queued`; otherwise `accepted`. The runner takes the oldest accepted or queued job whose
  dataset is not awaiting a choice; others proceed past it.
- **JOB-07 [Required]** A build runs in a worker process separate from the service. It
  reports progress as stages with a percentage and a message: read and check files (≈2),
  store one row per pack reading (≈15), run models (25–70), climatology comparison (≈72), overview levels (≈80),
  write (≈95). The percentages are **[Incidental]**; that progress rises and names the
  stage is required. A stage may report more than once (reading reports each file it
  finishes, models each chunk); the stages keep this order. Models, the climatology
  comparison and the levels are worked out together, a chunk at a time (IMP-21 in
  [import](../import/README.md)), so the last three stages follow the models stage
  closely.
- **JOB-08 [Required]** `DELETE /jobs/{id}` cancels: an accepted or queued job becomes
  `dismissed` ("cancelled before it started"); a running one is stopped and becomes
  `dismissed` with partial files removed. In both cases the previous dataset version is
  unchanged, and a cancelled first import removes its dataset entry. The response is the
  job document. `GET /jobs/{id}/results` of a job that is not `successful` → 404
  `ResultNotReady`; otherwise `{dataset, variant?}`.
- **JOB-09 [Required]** A build is written to a new version alongside the current one and
  replaces it only when complete: all models succeeded → the dataset becomes `ready` and
  the job `successful`. Some failed or were skipped → the job is `successful` with a
  message naming them, and the dataset gets `pending_resolution: true`; the analyst
  then calls `build-resolve` with `keep` (installs it, status `partial`) or `discard`
  (keeps the previous version; for a first import, deletes the dataset). Calling it with
  nothing pending → 409 `NothingPending`. A pending choice survives a restart.
- **JOB-10 [Required]** A build fails (`failed`, message says why, previous version
  unchanged; a first import's dataset becomes `failed`) when: no trip files are found;
  quarantined rows exceed the limit (IMP-10, message lists them); free disk space minus
  the estimated size falls below the minimum (2 GB, proposed) at the start of writing or
  at the end (message names disk space, partial files removed); a needed model's code
  changed since registration (FR-19); a rebuild finds source files missing or changed
  (FR-07; the message names each such file); the worker stops unexpectedly.
- **JOB-11 [Required]** A model that reports no progress for the hang limit (120 s,
  proposed) is *hung*: the worker is killed and the build restarts without it, the model
  recorded as failed with "made no progress … (hung)". What the killed worker had part
  written is removed before the restart; where the operating system still holds such a
  file for a moment after the worker has ended, the removal waits for it (up to 10 s,
  **[Incidental]**) and only then fails the build, naming the file. A model that raises an error fails
  alone; models that depend on it are skipped (see models).
- **JOB-12 [Required]** On start, the service marks jobs that were running or accepted as
  `failed` ("interrupted by a restart; the previous dataset version is unchanged"),
  marks a first import that was building as `failed`, and removes partial files.
- **JOB-13 [Required]** A build uses the model registry, climatology and mapping as they
  stood when it **started**; a change during it makes the dataset stale afterwards.
- **JOB-14 [Required]** The client polls catalogue and system status every 4 s when idle
  and every 0.7 s while a job runs or is queued, and at once after starting a job
  **[Incidental]**. Completion never takes the screen: it shows as a footer attention item
  (operations slice).

## Errors specific to processes

| Status | Code | When |
|---|---|---|
| 403 | `CommandLineOnly` | JOB-03 |
| 409 | `AlreadyImported` | `trip-import` of an imported file set without `on_existing` |
| 409 | `SourcesMissing` | `dataset-rebuild` with source files missing (FR-07) |
| 409 | `NothingPending` | `build-resolve` with nothing pending |
| 409 | `NotBuilt` | rebuild or cold start of a dataset never built, or deleted |
| 409 | `Busy` | deleting a dataset with a running or queued job |

## Fixtures

| File | Operation |
|---|---|
| [http.json](fixtures/http.json) | `httpExchange` for process and job requests that need no data |
