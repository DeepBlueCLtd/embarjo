# Pre-1.0 history

How the requirements reached their founding form, 9–10 December 2026. From v1.0
onwards, see the git log.

- **Exploration.** A browser-based architecture demonstrator explored the approach first.
  Early assumptions (live data, a legacy-store façade, OGC Connected Systems) gave way to
  the real need: replaying and analysing recorded CSV data offline, single-user.
- **v0.1–0.2.** First big-picture SRD; packaging (portable app folder, separate user data
  folder, launcher) and export (panel PNGs, annotation CSV/GeoJSON).
- **v0.3.** Research spike results folded in: overview levels, raw-row cut-off, own CQL2
  translator, job layer, uPlot and OpenLayers choices.
- **v0.4.** Decision record 0001 (own FastAPI service; pygeoapi for climatology only);
  decisions on import, data management, UI, operations, documentation and process;
  guided walkthroughs; UTC confirmed; "trip" adopted as the sole term for one outing's data.
- **v0.4.3–0.5.** First independent review applied: model integration described; partial
  builds, run variants, stale datasets, registration, trip identity, quarantine of
  awkward boundary rows, backup and restore, local-request guard, proposed values.
- **v0.5.1–0.6.** Registration only from the scientist's command line (models are Python
  source files); stakeholder "how it works" view; verification and validation strategy.
- **v1.0 draft.** Second independent review and the strategy review applied (decision
  record 0002); document split for the repository; IDs renumbered once and frozen; names
  and internal paths removed.
- **v1.1 draft (19 December).** The owner's decision record 0007 (written 17 December):
  one row per sensor pack, import no longer pairs sensors, models declare per-pack or
  multi-pack scope and align packs with one helper-library function. API contract v0.8
  agreed, implementation to follow.
