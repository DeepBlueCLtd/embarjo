# 0002. Outcomes of the independent strategy review

**Status:** Accepted, 10 December 2026.
**Context:** An independent strategy review of the SRD, API contract and spike results
judged the engineering sound but raised concerns about the order of work, the scope for
one tech lead, and assurance. The owner decided each recommendation as below. Recording
them here makes the accepted risks deliberate rather than accidental.

| # | Recommendation | Decision | Consequence / accepted risk |
|---|---|---|---|
| 1 | Build a thin real-backend slice on Windows before UI breadth | **Rejected.** The whole UI is built first on the mock backend, to production standard | Accepted risk: real-service performance, packaging and Windows behaviour surface later. Contained by the shared contract tests, the AR-02 re-validation and the weekly Windows runs (V-11). |
| 2 | Split scope into a contract baseline and priced options | **Partly accepted.** DuckDB is dropped; all other features are kept | Exact filtering on overview levels uses SQLite, up to [31 days, proposed]. Scope remains as in the SRD. |
| 3 | Move presets and saved queries from the browser to the server database | **Rejected.** They stay in browser IndexedDB | Accepted risk: browser-storage loss. Safeguards: fixed origin, `persist()`, "export all", launcher "reset browser data" for rollback. |
| 4 | Shrink the mock to the read path with scripted jobs | **Rejected.** The mock implements the whole contract | Accepted cost: the mock is a second implementation maintained for the support term. |
| 5 | Narrow the OGC surface to data paths, plain JSON for admin | **Rejected.** OGC shaping is kept throughout | Accepted cost: OGC-shaped admin endpoints. |
| 6 | Replace fail-on-first-bad-row with a quarantine rule; retain source CSVs | **Accepted** | SRD FR-06 (quarantine with threshold) and FR-07 (source retention). |
| 7 | Independent assurance evidence | **Accepted in automated form** | Release report linking every requirement to passing-test evidence, software bill of materials and licence scan (SRD V-12). A committed deny-list of sensitive terms was rejected, since the list itself would expose them. |
| 8 | Environment questionnaire for customer IT | **Not needed** | The laptops are in a laboratory environment and not locked down (SRD CON-01). |
| 9 | Written position on AI-assisted development | **Accepted as a maintained record** | `docs/ai-contributions.md` records the general nature of AI contributions and each occasion of human verification. |
| 10 | Legacy-display baseline and a lessons log | **Rejected** | — |
| 11 | Time-box pygeoapi for climatology with an xarray fallback | **Accepted** | Decision record 0001. |
| 12 | Summary rule for circular and categorical parameters | **Accepted** | Circular mean and spread; most common value with counts (SRD AR-05). |
