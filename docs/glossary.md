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
