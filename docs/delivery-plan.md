# Delivery plan

**Status:** Draft, 10 December 2026. Companion to `docs/srd.md`. This document holds how
the work is delivered; requirements live in the SRD. IDs follow the SRD's ID rules.

**Sections 8 to 10 are archived.** The work breakdown (§8, work packages `WP` and
milestones `M`), the plan for parallel delivery (§9) and the gaps found while planning
(§10) described how the first version was built in December 2026. That build is done, so
they moved, unchanged and with their numbers, to `docs/archive/build-plan-2026-12.md`
on 26 December 2026. A reference elsewhere to "delivery plan §8", "§9" or "§10", or to a
`WP` or `M` ID, means that file.

---

## 1. Repository and communication

- **D-01 Repository.** A GitHub repository, **private at first**, made public once the
  project has settled. Customer, programme and personal names and real data are kept out
  of all commits from the first commit, because the whole history becomes public. The
  content check in D-02 applies to every document before its first commit.
- **D-02 Project site (GitHub Pages)** for the customer's analysts and scientists and for
  the team and stakeholders: the project's aims, a short **slide deck**
  (`docs/presentation.md`), **PR previews**, a preview of **main**,
  a **glossary**, the **SRD and decision records**, the **verification and validation
  strategy with the latest release report** (`docs/vv-strategy.md`), and a **blog** with
  a post for each large feature. Previews run on the **mock backend** with synthetic data,
  labelled as such on every screen. The site's front page is written only by main's
  build: a pull request's build changes its own preview and the list of previews, so
  unmerged wording never reaches the front page. Pages on a private repository needs a paid plan, and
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
- **D-08 Terminology:** the glossary uses **trip** for one outing's recorded data and
  uses no other term for it.
- **D-09 AI contributions record:** `docs/ai-contributions.md` (see `CONTRIBUTING.md`).
- **D-15 System specification** (owner's direction, 17 December 2026): a clean-room,
  behaviour-only specification in `docs/spec/`, from which the system could be
  reimplemented without its source code: JSON Schemas for data, typed operations with
  pre- and postconditions, numbered pseudocode with worked examples, Mermaid diagrams,
  and language-neutral conformance fixtures that CI runs against the client, the mock and
  the service. Written one slice at a time; the Filter Builder is the pilot (decision
  record 0004). A pull request that changes a specified behaviour updates its slice.

## 3. Build approach and order

- **D-10 Mock-first.** The **whole UI is built first against the mock backend, to
  production standard** with the full test regime, giving a fully interactive site that
  shows every user interaction, data flow and capability. The real service follows, held
  to the same contract (decision record 0002, item 1, accepted risk).
- **D-11 Build order:** shell, contexts and time slider; plot; map; data table and
  annotations Gantt; parameter slider panel and Filter Builder; enrichments and presets.
  Each panel ships with its tour. This is the **priority order**; work packages run in
  parallel where §9 allows, and the import and catalogue screens (WP-25) are built
  alongside the panels because the first V-06 journey needs them.
- **D-12 Demo data for the mock:** several small trips (hours to a few days), including a
  mid-latitude and a far-north one; **planted features with ground truth**, plus awkward
  cases (three packs, one starting late, a gap between files, an overlap at a file boundary,
  quarantinable rows). Demo annotations and a cold-start variant are produced through the
  mock's own import and model paths, not written directly. Visitor state is kept in the
  browser, **separately per PR preview**, with a visible **reset demo** button.
- **D-13 Stakeholder walkthrough** (owner's direction, 12 December 2026; replaces the
  first in-app dialog): a **separate page** of the client build, `walkthrough.html`,
  over the **same API contract**, so it runs on the mock (project site, PR previews)
  and on the real service (`/app/walkthrough.html`). The app's menu opens it.
  - It draws the **sub-systems** of the app: analyst client, scientist command line,
    service API, climatology, catalogue and model registry, job queue and build worker,
    dataset store, trip CSV folder, import and verification, model runner, overview
    levels.
  - The presenter walks stakeholders through one **information process** at a time
    (a trip is imported; the analyst explores a trip; a scientist registers a model and
    a stale trip is rebuilt). A **Next** button (or a presentation clicker: right arrow,
    Page Down, Space) sets the pace; there is no auto-play.
  - Each step shows **messages travelling between components** along right-angled
    connectors with rounded corners, with what they carry; each component doing work
    **glows** and carries a **label** saying what it is doing; a short narration
    explains the step.
  - Each process shows **only the components it uses**: the others fade out and the
    rest move into a simpler two-row layout (animated). The page is shallow enough to
    present from a tablet held landscape without scrolling (feedback, 12 December
    2026; tablets are still not a target device).
  - Every step says where its content comes from. **Live:** made by a real request when
    Next was pressed. **Recorded:** observed from a real job and shown at the
    presenter's pace. **Explanation only:** no request behind it. On the mock, builds
    pause at each stage with a mock-only instrumentation hook (the mock's README, not
    the contract), so every build stage is live. The real service has no such hook: its
    build stages are recorded from the job's progress messages, and stages that finished
    between two polls are shown as explanation only. On the real service the import
    scenario rebuilds a trip already imported, and registration is explained, not run
    (registry changes come only from the helper command line).
  - It is removed when [the real service is accepted, proposed]. Acceptance: Playwright
    tests step through every scenario on the mock and check the step order, that each
    step has working components with labels, and that the build stages are live.
- **D-16 Verification environment** (owner's direction, 19 December 2026; decision record
  0008, VV-14): the real service and build worker in the browser on synthetic trips,
  published per target on the project site under `verify/`, beside the stakeholder
  walkthrough, which stays. Built in five pull requests: (1) trace events and inspect
  routes (FR-58), the job runner seam, the Pyodide transport, contract tests on that
  target and the site build with vendored Pyodide; (2) the page: process bar, diagram,
  message log, client placeholder panels, file and model inspectors, import in 11 steps;
  (3) SQLite and NetCDF inspectors, live specification checks, the journey in CI, the
  iPad layout; (4) add a model and rebuild, and the hung model; (5) the analyst query.
  All five steps are built (2 to 5 in one pull request, at the owner's request).
  Added afterwards at the owner's request (20 December 2026): a fifth process, layouts
  and favourites, showing what the client keeps in the browser's database.
- **D-17 Model documents** (owner's direction, 25 December 2026): scientists document
  each model so that it can be reimplemented in Python and verified from the document
  alone. `docs/models/README.md` is the how-to guide, `docs/models/template.md` the
  template, and each demo model has a document there with verification cases in
  `docs/models/cases/`, whose expected values are worked out by hand and not recorded
  from the model. All are published on the project site. Acceptance: a test fails if a
  demo model has no document, if a document departs from the template or disagrees with
  the model's descriptor, or if the model's answers differ from a documented case.
  Not yet decided: where documents for scientists' own models are kept, and whether
  registration requires one.

## 4. Packaging and release

- **D-14 Releases** are tags on main with semantic versions (see `CONTRIBUTING.md`); the
  version names the portable folder (SRD OPS-01). Each release publishes the release
  report, bill of materials and licence scan (SRD V-12).

## 5. Dependencies on others

| Item | From | Needed for |
|---|---|---|
| Real CSV headers per pack, pack identification and file numbering format | Customer | Synthetic generator fidelity; property naming; ordering files in a trip |
| Climatology variables and definitions | Scientists | Spike 8; SRD FR-12, FR-16, FR-17 |
| Model definition documents with reference inputs, outputs and tolerances | Scientists | Model verification (`docs/vv-strategy.md`) |
| A representative laptop | Customer | Reference configuration (SRD NFR-01) |
| Agreement on the level of formal testing | QA | `docs/vv-strategy.md` VV-11 |

## 6. Research spikes (results, 10 December 2026)

Throwaway code, timeboxed, one finding each. Measured on a 4-vCPU Linux cloud machine
with synthetic data on an assumed layout.

| Spike | Result | Underwrites (SRD) | Conditions carried forward |
|---|---|---|---|
| 0 Synthetic data | Pass | V-04, D-12 | Regenerate for N packs with the same columns, per-pack file sequences and quarantinable rows |
| 1 CQL2 + SQLite | Pass, 3 conditions | FR-32, FR-34, FR-45, NFR-02 | Own CQL2→SQL; POST CQL2-JSON; re-run on our service (AR-02) |
| 2 Large window into browser | Pass, 3 conditions | NFR-02, AR-05, AR-08 | 200 000 rows per context across packs; columnar format; one query at a time |
| 3 SQLite at year scale | Pass with conditions | AR-03, AR-05, NFR-03 | Overview levels; exact long filtered views too slow beyond about a month |
| 4 Jobs | Pass only with own job layer | FR-04, FR-09, FR-10, FR-28 | Job layer re-hosted in our service (decision 0001) |
| 5 Chunked runner | Pass with conditions | FR-05, FR-22, FR-23, FR-25, NFR-03 | Re-run on the one-row-per-pack layout with time-based chunks, per-pack and multi-pack models (decision 0007) |
| 6 Plot rendering | Pass (uPlot + own code) | FR-31, FR-35, FR-55 | Vendor uPlot; keep y-range on level switch |
| 7 OpenLayers projections | Pass with conditions | FR-35 Map, C-09 | Own clipping and graticule; canvas fallback |
| 8 Climatology via EDR | Not started | FR-12, FR-16, FR-17 | Waits for the scientists' variable list; time-boxed (decision 0001) |
| 9 JS enrichment | Pass with conditions | FR-43 | Save centroids; own rolling code; NaN contract; Arquero not used |
| 10 Offline Windows 10 | Prepared, not run | NFR-04, NFR-14 | Indicative only, not a gate |

## 7. Risks

- **R-01** Spike 8 (climatology via EDR) is blocked on the scientists' variable list;
  SRD FR-12, FR-16 and FR-17 rest on it. Mitigation: time-box and xarray fallback.
  Spike 8 ran on synthetic data on 19 December 2026 and took the fallback (ADR 0006):
  install and validation work today against the mapping's variables; what remains is
  checking the scientists' real file (depth levels, size: spec OQ-23, OQ-24).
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
- **R-09** Parallel agent lanes (§9) outrun the owner's review and sign-off. Mitigation:
  at most the concurrency in §9.5; contract and stored-format changes serialised.
- **R-10** The mock and the service drift apart on behaviour the contract does not pin
  down (CQL2 edge cases, overview-level maths, job timing). Mitigation: shared test
  vectors in `contracts/` (WP-06), contract settled during M1 (§9.4).
