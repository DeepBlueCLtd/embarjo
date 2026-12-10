# Delivery plan

**Status:** Draft, 10 December 2026. Companion to `docs/srd.md` v1.0. This document
holds how the work is delivered; requirements live in the SRD. IDs follow the SRD's ID
rules.

---

## 1. Repository and communication

- **D-01 Repository.** A GitHub repository, **private at first**, made public once the
  project has settled. Customer, programme and personal names and real data are kept out
  of all commits from the first commit, because the whole history becomes public. The
  content check in D-02 applies to every document before its first commit.
- **D-02 Project site (GitHub Pages)** for the customer's analysts and scientists and for
  the team and stakeholders: the project's aims, **PR previews**, a preview of **main**,
  a **glossary**, the **SRD and decision records**, the **verification and validation
  strategy with the latest release report** (`docs/vv-strategy.md`), and a **blog** with
  a post for each large feature. Previews run on the **mock backend** with synthetic data,
  labelled as such on every screen. Pages on a private repository needs a paid plan, and
  the site itself may still be public; confirm before publishing. Documents are published
  only after a **content check** (no customer, programme or personal names, no real data)
  and owner approval.
- **D-03 Blog posts** are drafted in the feature's PR and embed a live, retained PR
  instance, so each post keeps showing what it describes.

## 2. Documentation

- **D-04 Analyst guide:** one source, published on the site and bundled in the app
  (offline). The guided walkthroughs (SRD FR-40) complement it.
- **D-05 Feedback during dogfooding:** analysts record issues as screenshots and
  observations in a Word **feedback table**, with the status footer visible and the
  "Copy state" string pasted; triaged weekly.
- **D-06 Scientist guide:** a written guide on the site plus **example model source files
  shipped with the app**; the examples run in CI. A **training script** walks scientists
  step by step through writing, testing and registering a model. It is a plain Python
  file with `# %%` cell markers: it runs from the command line and, in VS Code with the
  Python and Jupyter extensions, cell by cell in the Interactive Window. `ipykernel` is
  included in the embedded Python for this purpose only; no Jupyter server or notebook UI
  is shipped. It is for learning only: real models are Python source files written in a
  text editor.
- **D-07 Maintainer documentation:** markdown in the repository beside the code:
  `docs/architecture.md`, `docs/glossary.md`, subsystem architecture documents,
  documents for significant components, and navigation help pointing developers to the
  right files. Source code itself is not documented there. A CI check verifies that every
  file path the docs mention exists. Diagrams are Mermaid in markdown.
- **D-08 Terminology:** the glossary uses **trip** for one outing's recorded data; the
  term "mission" is not used.
- **D-09 AI contributions record:** `docs/ai-contributions.md` (see `CONTRIBUTING.md`).

## 3. Build approach and order

- **D-10 Mock-first.** The **whole UI is built first against the mock backend, to
  production standard** with the full test regime, giving a fully interactive site that
  shows every user interaction, data flow and capability. The real service follows, held
  to the same contract (decision record 0002, item 1, accepted risk).
- **D-11 Build order:** shell, contexts and time slider; plot; map; data table and
  annotations Gantt; parameter slider panel and Filter Builder; enrichments and presets.
  Each panel ships with its tour.
- **D-12 Demo data for the mock:** several small trips (hours to a few days), including a
  mid-latitude and a far-north one; **planted features with ground truth**, plus awkward
  cases (a sensor starting late, a gap between files, an overlap at a file boundary,
  quarantinable rows). Demo annotations and a cold-start variant are produced through the
  mock's own import and model paths, not written directly. Visitor state is kept in the
  browser, **separately per PR preview**, with a visible **reset demo** button.
- **D-13 Stakeholder "how it works" view:** a temporary view of the real software,
  running on the mock backend.
  - A **simplified client** across the top; the backend drawn below as simple blocks:
    CSV files, import and verification, SQLite store, model registry, model runner,
    service API.
  - A **big start button** (red when off, green when running) starts the analyst's
    journey: CSV import, verification, storing, models running, the client connecting,
    retrieving data at different overview levels, and filtered queries. The "CSV import"
    stage reads a synthetic trip generated in the browser.
  - A separate **scientist block**, shown as a **mock command line**, where a typed
    registration command calls the mock's real registration endpoint and prints the
    result; the registry updates, datasets go stale, the client shows "rebuild now or
    later", and choosing "now" runs the rebuild.
  - The blocks are driven by the mock's **real events** (jobs, model runs, queries), not
    a scripted animation.
  - It **pauses at each stage** with a short **on-screen explanation**, and has a
    slow-motion speed. Pausing uses a mock-only instrumentation hook (documented in the
    mock's README, not part of the API contract).
  - It is removed when [the real service is accepted, proposed]. Acceptance: a
    Playwright test runs the analyst and scientist journeys in the view and checks that
    every block lights in order from real mock events.

## 4. Packaging and release

- **D-14 Releases** are tags on main with semantic versions (see `CONTRIBUTING.md`); the
  version names the portable folder (SRD OPS-01). Each release publishes the release
  report, bill of materials and licence scan (SRD V-12).

## 5. Dependencies on others

| Item | From | Needed for |
|---|---|---|
| Real CSV headers per sensor and file numbering format | Customer | Synthetic generator fidelity; property naming; ordering files in a trip |
| Climatology variables and definitions | Scientists | Spike 8; SRD FR-12, FR-16, FR-17 |
| Model definition documents with reference inputs, outputs and tolerances | Scientists | Model verification (`docs/vv-strategy.md`) |
| A representative laptop | Customer | Reference configuration (SRD NFR-01) |
| Agreement on the level of formal testing | QA | `docs/vv-strategy.md` VV-11 |

## 6. Research spikes (results, 10 December 2026)

Throwaway code, timeboxed, one finding each. Measured on a 4-vCPU Linux cloud machine
with synthetic data on an assumed layout.

| Spike | Result | Underwrites (SRD) | Conditions carried forward |
|---|---|---|---|
| 0 Synthetic data | Pass | V-04, D-12 | Regenerate for per-sensor file sequences and quarantinable rows |
| 1 CQL2 + SQLite | Pass, 3 conditions | FR-32, FR-34, FR-45, NFR-02 | Own CQL2→SQL; POST CQL2-JSON; re-run on our service (AR-02) |
| 2 Large window into browser | Pass, 3 conditions | NFR-02, AR-05, AR-08 | 200 000 paired rows per context; columnar format; one query at a time |
| 3 SQLite at year scale | Pass with conditions | AR-03, AR-05, NFR-03 | Overview levels; exact long filtered views too slow beyond about a month |
| 4 Jobs | Pass only with own job layer | FR-04, FR-09, FR-10, FR-28 | Job layer re-hosted in our service (decision 0001) |
| 5 Chunked runner | Pass with conditions | FR-05, FR-22, FR-25, NFR-03 | Re-run on the paired, multi-file layout |
| 6 Plot rendering | Pass (uPlot + own code) | FR-31, FR-35, FR-55 | Vendor uPlot; keep y-range on level switch |
| 7 OpenLayers projections | Pass with conditions | FR-35 Map, C-09 | Own clipping and graticule; canvas fallback |
| 8 Climatology via EDR | Not started | FR-12, FR-16, FR-17 | Waits for the scientists' variable list; time-boxed (decision 0001) |
| 9 JS enrichment | Pass with conditions | FR-43 | Save centroids; own rolling code; NaN contract; Arquero not used |
| 10 Offline Windows 10 | Prepared, not run | NFR-04, NFR-14 | Indicative only, not a gate |

## 7. Risks

- **R-01** Spike 8 (climatology via EDR) is blocked on the scientists' variable list;
  SRD FR-12, FR-16 and FR-17 rest on it. Mitigation: time-box and xarray fallback.
- **R-02** No representative target hardware yet; NFR-02/03 and Windows behaviour are
  unproven (NFR-14). Mitigation: weekly Windows runs (V-11), laptop check before release.
- **R-03** Backend spike results were measured on pygeoapi-hosted code (SRD AR-02).
- **R-04** Mock-first build (D-10): real-backend issues surface later. Accepted
  (decision 0002); contained by shared contract tests.
- **R-05** Browser-held analyst data can be lost (decision 0002); safeguards in SRD
  FR-15, FR-49, NFR-05, OPS-04.
- **R-06** The mock is a full second implementation to maintain (decision 0002).
- **R-07** No authentication on the local service; mitigated by SRD NFR-11.
- **R-08** One tech lead through the support term; maintainer documentation (D-07) must
  let a second person take over.
