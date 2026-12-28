# Operations

How the system is installed, started, configured, observed and upgraded on the
analyst's laptop: the portable folder, the launcher, settings, the user data folder,
system status, logs, upgrade and rollback. Everything runs offline on one machine.

Traces to FR-09, FR-15, FR-51, FR-52, NFR-04, NFR-05, NFR-09 to NFR-12, OPS-01 to OPS-04.

```mermaid
flowchart LR
  L[Launcher] -->|port free| S[Start service on 127.0.0.1:8743]
  L -->|our service answers| B[Open the browser at /app/]
  L -->|another program| X[Name it and stop]
  S --> B
  L -->|new version first start| K[Back up user database]
  K --> S
```

## Installation and start

- **OPR-01 [Required]** The app is a portable folder: its own Python runtime, the
  service, the helper library, the launcher, the built client (served by the service at
  `/app/` on the same origin) and the shipped reference data. No installer, no
  administrator rights, no network access at run time: it starts, and serves the API
  and the app, on a PC from which no other host can be reached. Third-party packages are pinned
  and hash-locked, and the folder carries a bill of materials, the text of the licence
  the app is released under and its notice of third-party material.
- **OPR-02 [Required]** Settings come from `embarjo-settings.toml` in the app folder.
  Every key is optional: `user_data` (default: the per-user local application data
  folder + `embarjo`), `data_roots` (data folders the trip picker offers as starting points; default
  `<user data>/trips`; an empty list means the default), `browser` (`edge`, `chrome`,
  `firefox` or `default`; default `edge` **[proposed]**) and `hang_seconds` (default
  120 **[proposed]**). Any other key is refused, naming it. The port is fixed and is not a
  setting.
- **OPR-03 [Required]** The launcher checks the port `127.0.0.1:8743`: if free, it starts
  the service (detached, with no console) and waits for it, then opens the configured
  browser's normal profile at `/app/`; if our service already answers (its landing page
  carries `x-uuv-api-version`, API-01), it only opens the browser; if another program
  holds the port, it names that program where it can and stops. It never uses another
  port, because the browser's stored data belongs to the origin. Options: start the
  service without a browser; restore a backup (OPR-06); open the app with a request to
  clear its browser storage (WSP-14).

## User data

- **OPR-04 [Required]** The user data folder holds: `user.sqlite` (catalogue,
  annotations, tags, model registry, jobs, recent folders; migrated by schema version),
  `datasets/` (one file per built dataset, variant and build awaiting a choice; never
  migrated, rebuilt instead), `models/` (scientists' scripts; the example models are
  copied there on first start), the installed mapping and climatology, `backups/`,
  `logs/` and the version marker `app-version.txt`. Dataset files of an unknown format
  show as stale and offer a rebuild. The browser's own data (presets, saved queries,
  data of interest, preferences, tour progress) is exported into a file kept in this
  folder before an upgrade (WSP-14).

## Upgrade and rollback

- **OPR-05 [Required]** On the first start of a version on a user data folder (the
  marker differs or is absent) whose `user.sqlite` exists, the launcher copies it (with
  its write-ahead log files) to `backups/user-<previous or "unknown">-before-<version>-
  <UTC YYYYMMDDTHHMMSSZ>.sqlite` before the service migrates it, then writes the marker.
- **OPR-06 [Required]** Rollback restores the newest backup (or a named one) as
  `user.sqlite`, removing the current database and its log files and the version marker;
  the analyst then starts the previous version's folder and imports the browser export.
  No backup → an error naming the backups folder. Refused while the service is running
  ("close the app first").

## Observing the system

- **OPR-07 [Required]** `system-status` answers `{server_up: true, running_job,
  queued_jobs, recent_model_failures, free_disk_bytes, missing_paths}`: the running job
  document or null, the queued ones, the ten most recent model failures (`{dataset,
  model, message, time}`, newest first, at most 50 kept), free space in the user data
  folder, and `missing_paths`: `{kind: "trip_folder", path, owner}` for each dataset (not
  deleted) whose import folder no longer exists and `{kind: "script", path, owner:
  "<name>@<version>"}` for each registered script (not superseded) that is missing,
  then `{kind: "climatology", path, owner: "<version>"}` if the installed climatology
  file is missing ([reference data](../reference-data/README.md), REF-16).
- **OPR-08 [Required]** The service logs to `logs/service.log`, rotating at 10 MB per file
  and keeping 5 files **[proposed]**; each file starts with the service version and its
  settings. Each build also writes its worker's output to the log folder. To report a
  problem the analyst zips the log folder.
- **OPR-09 [Required]** Free disk space is checked before and during builds against the
  minimum (2 GB **[proposed]**) (JOB-10).

## Fixtures

| File | Operation |
|---|---|
| [launcher-settings.json](fixtures/launcher-settings.json) | `launcherSettings(text)`: the settings file's text; error `UnknownSetting` |
| [backup.json](fixtures/backup.json) | `backupBeforeUpgrade(databaseExists, previousVersion, version)` |
