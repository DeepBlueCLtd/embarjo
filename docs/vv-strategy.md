# Verification and validation strategy

**Status:** Draft, 10 December 2026. Companion to `docs/srd.md` v1.1 (whose §8 holds the
requirements on testing, V-01 to V-12). Published on the project site with the latest
release report.

**Terms.** *Verification:* the software and each model implementation do what their
specification says (the SRD; a model's definition document). *Validation:* the right
thing was built: models are scientifically right, and the app helps analysts find
features.

## Models

- **VV-01 Validation belongs to the scientists.** Whether a model is scientifically right
  is the scientists' responsibility, not the supplier's.
- **VV-02 Model definition document.** For each model the scientists provide a
  definition document (in whatever form it comes) with **reference inputs and outputs**
  and the **tolerances** for comparing them. Tolerances live there, not in the model
  descriptor.
- **VV-03 Implementation verification** applies to models the supplier implements: the
  example models and any model listed in the contract's model schedule. Each is verified
  against its reference inputs and outputs **through the real chunked runner**, with chunk
  sizes of [1, 997 and 10 000 rows, proposed], to catch state bugs at chunk boundaries,
  and with [1, 2 and 3] packs, to check per-pack state is kept apart. The helper
  library's `align` function is verified as a component in its own right (packs starting
  late, gaps, readings at chunk edges, ties).
- **VV-04 Matching rules.** Numeric outputs match within the per-output tolerance.
  Annotations match when their **count and type agree**, their start and end times fall
  within the **time tolerance**, and the intersection of their areas divided by the
  reference area is at least the **spatial tolerance**. Annotations without a time extent
  are matched on area only; without geometry, on time only.
- **VV-05 Provenance.** Each model verification test cites the definition document and
  its version, so a revised document shows which tests to update.
- **VV-06 Scientists' own models** follow the same pattern using the helper library's
  test support; running those checks is their responsibility.

## Software

- **VV-07 Verification** is the automated regime in SRD §8: unit, contract, Playwright
  end-to-end, off-browser journeys, performance trends, upgrade and export tests, with
  planted features in the demo data.
- **VV-08 Traceability.** Each test is tagged with the requirement IDs it covers. CI
  **generates** the requirement-to-test matrix on every build and flags any requirement
  verified by test (see "Verification methods" below) with no test. The matrix is never
  maintained by hand. A test cites a requirement only when it **would fail if that
  requirement were broken**; a test of something the requirement merely relies on (a data
  format, an address, a route that exists) does not cite it. A requirement left with no
  test by this rule shows as such in the release report, which is the true position.
- **VV-09 Bug fixes are test-first:** write a test that shows the bug, fix it, and see
  the test pass. Routine development tests do not need to be seen failing first.
- **VV-10 Validation with analysts:** dogfooding by analysts once the build is stable,
  feedback via the feedback table, and the three task presets as acceptance tests. A
  preset task passes when [each analyst completes it on the demo data and finds every
  planted feature, proposed].
- **VV-11 Quality assurance by automation.** The level of formal testing is agreed with
  the business's QA professionals. The aim is to show through automated evidence that the
  testing is sufficient, keeping manual acceptance testing to what QA still requires.
- **VV-12 Release report.** Each release produces a report tied to the build hash that
  lists every current requirement with its verification method and links to the evidence
  that its tests passed in that build, and flags any requirement verified by test with no
  test, or with a failing or skipped test. The
  software bill of materials and licence scan are linked from it, as is
  `docs/ai-contributions.md`.
- **VV-13 Publication.** This strategy and the latest release report are published on the
  project site, subject to the content check (delivery plan D-02).
- **VV-14 Verification environment.** A page on the project site runs the **real service
  and build worker in the browser** (Pyodide, two interpreters) on synthetic trips, so
  that the owner and stakeholders can walk through each process (first: import a trip;
  then add a model and rebuild; then an analyst query; then the layouts and favourites
  the client keeps in the browser) and open every artefact and
  message on the way, with each step checked live against the system specification's
  rules. It reads only the trace events and inspect routes of SRD FR-58 and, for browser
  storage, the browser's own database. The contract
  tests run against this browser build as a third target, beside the mock and the
  service. It verifies the system's logic on Pyodide's library versions, not the product
  on Windows; the page says so (decision record 0008). Built in steps: the backend and a
  page that proves it on a device first, then the tour and inspectors. A second page, the
  **query bench**, is for checking answers by eye: the reader sets a query's inputs on a
  map and sees the request, the reply and the answer drawn. It starts with the EDR query
  types of the climatology collection (position, radius, area, cube, trajectory), and sends the types the
  service does not offer so that its refusal can be seen. With the synthetic file that has
  depth levels installed, it also sends a depth and compares the level answered with its
  own working of the nearest-level rule. A third page, the **filter
  bench**, does the same for filters on readings (FR-32, FR-34, FR-66): conditions and
  an area set on a synthetic trip, the readings kept and dropped drawn, and each answer
  compared with the page's own working of the filter from the specification's rules.
  That second working has the same author as the service, so it shows consistency with
  the rules as read once more, not an independent party's result (VV-15 is the
  independent calculator).

- **VV-15 Independent answers** (SRD V-13). The service's numeric answers are checked against
  expected values that do not come from the service. A second calculator
  (`service/tests/oracle.py`) reads a synthetic trip's CSV files and works each answer out
  by brute force, from the system specification alone, using only the standard library;
  `service/tests/test_independent_answers.py` compares it with the real service for the
  import (accepted, quarantined and repeated lines), every stored row, every bucket of
  every overview level, time windows, paging, generated filters on rows and exact
  filtering on a level. Invariants that need no expected value sit beside it: true, false
  and undecided rows add up; bucket filtering never loses a bucket with a matching row;
  the anomaly is the measurement minus the climatology; how the recorder splits files
  does not change the rows. Three rules keep it independent: the calculator imports
  nothing from the service or the mock; it is changed only for a reason found in the
  specification or the SRD, never to agree with the service; and a disagreement is
  settled by reading the requirement, with the fix carried test-first by whichever side
  was wrong. What it cannot catch is a misreading written into the specification itself,
  since the same author wrote both; only a review of the requirements by the owner, or
  a calculator written by another party, closes that.
  `service/tests/test_independent_rules.py` extends it in the same way to: the dataset id
  and the preview; the climatology value on every row (synthetic field, nearest cell and depth level,
  UTC month, cell edges and the equator); the two example models that ship registered,
  worked out from their model documents (`docs/models/`), and their annotations;
  alignment of packs through a real build with a multi-pack model; annotation queries on
  time and area; run variants; Arrow answers against JSON; arithmetic (division by zero included) and area filters
  on rows and on a level; and the 31-day limit on a 40-day trip. The client's choice of
  resolution is checked against what it must satisfy (`contracts/src/rules.test.ts`).
  Where a requirement is still proposed (FR-67, FR-72, FR-74 and the 0.5 s tolerance of
  FR-23) the expected answers are provisional and the tests say so. The browser
  enrichments have Python reference results (SRD V-03): `tools/reference/enrichments.py`
  writes synthetic golden inputs and NumPy's answers to
  `contracts/vectors/enrichments.json`, by a different method from the client's where
  there is one; `client/src/panels/common/enrich.reference.test.ts` holds the client to
  them within one part in 10⁹, and a Python test checks the file is what the script
  gives. Not yet covered: models other than the example ones, and the 1 h last resort
  on a real service (it needs a trip of decades).

- **VV-16 Journeys on the real service** (SRD V-06, V-11). The Playwright journeys run
  twice: on the client with the mock, and on the client served by the real service, where
  each test starts its own service on a copy of a user data folder in which the three
  synthetic demo trips were imported through that service. The journeys that need more
  than a browser run on the real service only (`e2e/tests/service/`): registering a model
  from the command line and rebuilding, a changed model blocking a build, a cold-start
  run, deleting and re-importing a trip, cancelling imports, backing up and restoring the
  user data folder with the browser data, and upgrade and rollback through the launcher.
  Every journey on either target fails on a request to any host but `127.0.0.1` (NFR-04).
  Limits, stated so the evidence is not over-read: a journey shows that the analyst can
  do the task and sees the expected result on screen, not that the numbers are right
  (VV-15 does that); there is one version of the software, so the upgrade journey has
  no data migration to run; the journeys run on Linux in CI, not on Windows or on the
  analysts' laptop.
- **VV-17 Client behaviour without a backend.** What the browser does by itself is
  tested with the real client code and no backend at all, so these tests do not depend
  on the mock: saved queries, data-of-interest records, session restore, presets and
  "export all" on an in-memory IndexedDB (`client/src/persist/persist.test.tsx`); the
  replay clock, fed its frames by the test (`client/src/shell/replay.test.tsx`); the
  status footer and status panel, fed the catalogue and status a backend would answer
  (`client/src/shell/status.test.tsx`); and the display of times in zones the test sets
  (`client/src/util/format.test.ts`). What needs a drawing surface is a journey instead,
  run on both targets (`e2e/tests/panels.spec.ts`): the scatter plot, the statistics
  panel, the map with WebGL refused, and the y-axis range kept across a change of
  resolution. Limits: the journeys show that data is drawn, not that each point is in
  the right place; the kept y-axis range is read from what the browser stores, not from
  the axis as drawn.
- **VV-18 Clauses no test reached.** Where a requirement was only partly proven, each
  remaining clause that can be tested today has a test of its own. Without a backend:
  the import dialog on a stand-in Windows PC (`client/src/shell/import.test.tsx`), the
  Datasets browser with one dataset in every state (`client/src/shell/datasets.test.tsx`)
  and a copied state restored on an installation that starts from nothing
  (`client/src/persist/copyState.test.ts`). On the service: the tag case rule, recent
  folders, dataset ids on a second installation and the banned packages
  (`service/tests/test_behaviour.py`), and the trip file layout
  (`service/tests/test_independent_answers.py`). As journeys on both targets: a
  relative context and several sliders (`e2e/tests/contexts.spec.ts`), map projections,
  error bars and an area drawn on the map (`e2e/tests/panels.spec.ts`), and themes,
  units, saved images and a session that asks nothing of another computer
  (`e2e/tests/display.spec.ts`). The portable folder's smoke test runs with every other
  host unreachable and reports its result to the matrix
  (`tools/release/build_portable.py`). Limits: a saved image is checked for its footer
  band, text of good contrast and visible data, not read as text; the colour scales are
  not checked for colour-blind safety; an area is drawn in Web Mercator only; Windows
  paths are played by a stand-in, and the real picker on Windows is exercised only by
  the release workflow's start of the folder.

## Verification methods

Each requirement is verified by one method. **Test**: an automated test cites it and
passes in CI. **Inspection**: a reviewer checks the document, code or configuration, as
part of the pull-request review in `CONTRIBUTING.md`. **Analysis**: a calculation or
measurement written up in the documentation. **Demonstration**: a scripted run whose
outcome is recorded, such as the release workflow's smoke test of the portable folder.
The release report's percentage verified counts only requirements whose method is Test;
the others are listed with their method. A test may still cite a requirement verified
another way, and its result is shown.

The requirement matrix reads both tables below.

| Requirement group | Method |
|---|---|
| FR, NFR, OPS | Test |
| AR, CON, C, V, VV, D | Inspection |

Exceptions to the group's method:

| Requirement | Method | Why |
|---|---|---|
| NFR-01 | Inspection | Defines the reference configuration; nothing to run |
| NFR-13 | Inspection | A support-term commitment, checked at each release |
| NFR-14 | Inspection | How NFR-02 and NFR-03 are tracked until reference hardware exists |
| FR-57 | Inspection | States that something is not required |
| OPS-01 | Demonstration | The release workflow builds `app-<version>` and smoke-tests it |
