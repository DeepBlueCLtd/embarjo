# Contributing

How work is done in this repository. Requirements are in `docs/srd.md`; delivery in
`docs/delivery-plan.md`; testing in `docs/vv-strategy.md`. The one-page plans are
`docs/project-plan.md` and `docs/quality-plan.md`.

## Workflow

- **Big features** — anything that changes an interface, a stored format or the panel
  set — go through spec-kit: specify, plan, tasks, implement.
- **Small changes** — an issue with acceptance tests, then a PR.
- **AI coding agents** follow `AGENTS.md`, whichever tool is used. Each plan, a person's or an agent's, lists the existing modules it found and will reuse.
- **Visibility:** progress is reported as PR comments with preview links. After CI, each
  PR gets its own app preview, rendered documentation and release report on the project
  site (`.github/workflows/pages.yml`).

## Review

Every PR is reviewed by **someone other than its author**: a person, or a fresh agent
session with its own reviewer instructions. The owner signs off anything touching interfaces or user data. The review
checklist:

1. Existing features were found and reused; no duplicated functionality (a duplicate-code
   detector runs in CI; `docs/architecture.md` and the navigation docs map what exists).
2. System documentation is updated, in the same PR (CI checks this; see `AGENTS.md`).
3. Documentation the change made outdated is corrected, including the system
   specification (`docs/spec/`) and its fixtures for any specified behaviour.
4. Tours are updated for any panel the change affects.
5. Tests are tagged with the requirement IDs they cover.
6. `docs/ai-contributions.md` is updated when human verification took place.
7. No customer, programme or personal names, and no real data, are committed.

## Requirement IDs

IDs in the SRD are permanent and appear in ID order within each section. A withdrawn
requirement keeps its ID, marked "withdrawn"; IDs are never reused. Tests cite IDs in
their titles (pytest: the docstring's first line). A title built at run time, such as a
conformance suite's, cites the IDs in the name the test reports, so the matrix counts it
only once CI results are present. A new requirement verified other than by test gets a
line in the "Verification methods" section of `docs/vv-strategy.md`.

## Bug fixes

Test-first: write a test that shows the bug, fix it, see it pass.

## Branching and releases

- **Trunk-based:** short-lived feature branches merged to main; the main preview shows
  the latest merge.
- Releases are tags on main with **semantic versions**: major for changes that break
  saved presets or the scientists' model interface; minor for features; patch for fixes.

## Code standards (merge gates)

- Python: Ruff (lint and format) plus strict mypy or Pyright for our code and the helper
  library; warnings only for scientists' model scripts.
- TypeScript: strict mode plus ESLint.
- Unit tests, Playwright end-to-end tests on the mock and on the real service, and
  contract tests against the mock and the real service must pass. Coverage is reported, not enforced.
