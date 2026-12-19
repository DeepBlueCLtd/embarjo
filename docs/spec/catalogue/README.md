# Catalogue and dataset lifecycle

The catalogue lists one *dataset* per imported trip. A dataset is identified by its file
set, not by its folder, and lives through import, rebuilds, deletion and re-import. This
slice covers the dataset record, its statuses, staleness and the processes that change a
dataset (relabel, delete, rebuild, re-import). How a build computes the data is in
[import](../import/README.md) and [models](../models/README.md); how builds are queued
is in [jobs](../jobs/README.md).

Traces to FR-03, FR-07, FR-10, FR-11, FR-14, FR-28, FR-47.

> **Pending change.** Sensor pairing is being replaced by one row per sensor pack; the rules below describe today's behaviour until it is built. See [open questions](../open-questions.md#pending-change-sensor-packs-agreed-19-december-2026-not-yet-built).

```mermaid
stateDiagram-v2
  [*] --> building: trip-import
  building --> ready: all models ok
  building --> failed: build failed (first import)
  building --> pending: models failed
  pending --> partial: build-resolve keep
  pending --> [*]: build-resolve discard (first import)
  ready --> deleted_annotations_retained: dataset-delete
  partial --> deleted_annotations_retained: dataset-delete
  deleted_annotations_retained --> building: trip-import of the same files
  ready --> ready: rebuild ok
  note right of pending: status unchanged, pending_resolution true
```

## The dataset record

- **CAT-01 [Required]** `GET /collections/datasets/items` lists every dataset (deleted
  ones included) as GeoJSON features in order of first import; `GET
  /collections/datasets/items/{id}` returns one, or 404 `NotFound`. The geometry is the
  rectangle of the track's longitude and latitude range (a closed five-point polygon,
  west-south first, anticlockwise), or null before the first build completes.
- **CAT-02 [Required]** Properties: `id`, `label`, `source_folder`, `sources_present`,
  `files` (per sensor in sensor order, `{sensor, files: [{name, hash, rows}]}`, files in
  time order), `quarantined` and `dropped_repeats` (IMP-09, IMP-11), `time_start` and
  `time_end` (the paired span), `sensors` (`{sensor, time_start, time_end, offset_start,
  offset_end}`), `status`, `stale`, `job`, `build_kind`, `pending_resolution`, `models`
  (`{name, version, code_hash, outcome}` per model of the last build), `variants`,
  `format_version`, `climatology_version`, `mapping_version`, `size_bytes`. The
  catalogue never shows anything else.
- **CAT-03 [Required]** `status` is one of `building` (first build not yet complete),
  `ready`, `partial` (kept with model failures, JOB-09), `failed` (the first build
  failed) and `deleted_annotations_retained`. While a rebuild runs, `status` stays that
  of the current version; `job` holds the running or queued job's id and `build_kind`
  its kind (`import`, `rebuild` or `cold-start`), both null otherwise.
- **CAT-04 [Required]** The id is `datasetId` of the sorted source file hashes (IMP-04),
  so the same files give the same dataset whatever their folder. The *dataset key*
  (the sorted list of source file hashes) links annotations to it (ANN-03).

## Import of a known file set

- **CAT-05 [Required]** `trip-import` of a file set already imported (and not deleted)
  needs `on_existing`: `open` answers `{dataset, existing: true}` at once and changes
  nothing (not even the label); `rebuild` queues a rebuild; anything else → 409
  `AlreadyImported`.

## Relabel, delete, re-import

- **CAT-06 [Required]** `dataset-relabel` with `dataset` and `label` sets the label and
  answers `{dataset, label}`. Unknown dataset → 404 `NotFound`. Nothing else changes; the
  dataset does not go stale.
- **CAT-07 [Required]** `dataset-delete` with `dataset` removes the built data and every
  variant, sets `status` to `deleted_annotations_retained`, clears
  `pending_resolution`, deletes the dataset's model annotations and keeps its manual
  annotations. It answers `{dataset, status}`. A dataset with a running or queued job →
  409 `Busy`. The record stays in the catalogue. A deleted dataset cannot be rebuilt or
  given a cold-start run (409 `NotBuilt`), and is never stale.
- **CAT-08 [Required]** Importing the same file set again after deletion builds it
  afresh under the same id, with the new label and the original first-import time; the
  manual annotations kept by CAT-07 reattach because their dataset key matches (they are
  no longer orphaned).

## Sources and staleness

- **CAT-09 [Required]** `dataset-rebuild` first checks the import folder still holds
  every source file by name; if not, it sets `sources_present` false and answers 409
  `SourcesMissing` naming the files. A build that finds a source file's hash changed
  fails the same way (JOB-10). A successful build sets `sources_present` true. The flag
  is not refreshed at any other time: a missing file goes unnoticed until a rebuild is
  asked for (decided, OQ-19).
- **CAT-10 [Required]** `dataset-rebuild` re-reads the source files and re-runs every
  active model (a new build of the same dataset). Variants are removed and the model
  annotations replaced when the rebuild is installed.
- **CAT-11 [Required]** `stale` is true when the dataset has a built version, is not
  being built for the first time and is not deleted, and MOD-17's staleness rule holds
  for the fingerprint it was built with. Staleness is shown, never acted on: no
  rebuild starts by itself.

## Variants

- **CAT-12 [Required]** `variants` lists the dataset's cold-start runs (MOD-18).
  `variant-delete` with `dataset` and `variant` removes one and its model annotations,
  answering `{dataset, variants}`; an unknown variant → 404 `NotFound`.

## Fixtures

| File | Operation |
|---|---|
| [scenarios.json](fixtures/scenarios.json) | `httpScenario`: a sequence of requests against a fresh service, as defined in [conventions](../conventions.md#http-scenarios) |
| [stale.json](fixtures/stale.json) | `isStale(builtWith, parameters, active, current)`: whether a built dataset is stale (MOD-17) |
