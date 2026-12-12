# Glossary

- **Trip** — one outing's recorded data: a sequence of CSV files per sensor. This is the only term used for it.
- **Dataset** — one imported trip as stored by the service: a disposable SQLite file rebuilt from the retained source CSVs.
- **Paired row** — one row joining both sensors' readings, matched to the nearest reading within ±0.5 s.
- **Quarantine** — rows that fail checks at import are set aside and reported, not loaded; import fails only above a threshold.
- **Overview level** — a pre-computed summary of the data at 10 s, 1 min, 10 min or 1 h: min/max/mean for continuous values, circular mean and spread for directions, most common value with counts for categories.
- **Context** — a shared selection (trip, time window, filters) that linked panels follow.
- **Model** — a scientist's Python source file with a descriptor, registered from the command line and run by the chunked runner at import or rebuild.
- **Run variant** — a model run with a different cold-start setting, stored alongside the default.
- **Stale** — a dataset built with superseded models, climatology, parameter mapping or dataset format; it stays viewable and is rebuilt only when the analyst chooses (SRD FR-11).
- **Partial build** — a build in which one or more models failed (their dependants skipped); the analyst keeps it, marked partial, or discards it (SRD FR-10).
- **Climatology** — coarse monthly gridded reference data (NetCDF), served through EDR.
- **Annotation** — a time span and/or area on a trip, with tags, made by an analyst or a model.
- **Preset** — a saved layout, filter or task setup, held in the browser.
- **Mock backend** — an in-browser implementation of the API contract used for previews, the site and tests.
- **Build worker** — the separate process in which the service runs one build or registration trial run; models run only there.
- **Hung model** — a model that makes no progress within the hang limit (FR-25); the build is restarted without it and the model is reported as failed.
- **Portable app folder** — `app-<version>/`: the app with its own Python runtime, copied onto a laptop and started with `Embarjo.cmd`; no installer (OPS-01).
- **Data root** — a folder named in the settings file that the import dialog may browse for trips.
