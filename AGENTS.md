# AGENTS.md

Instructions for AI coding agents working in this repository. Humans: see
`CONTRIBUTING.md`. Claude Code loads this file through `CLAUDE.md`.

## What this is

An offline, single-user desktop analysis app for recorded UUV sensor data: a React/TS
client in the browser, our own OGC-shaped FastAPI service on `127.0.0.1:8743`, and a
browser-only mock that implements the same API contract. Read these before starting:

| Read | For |
|---|---|
| `docs/architecture.md` | Layout, components, seams, what is decided and what is open |
| `docs/srd.md` | Requirements (IDs such as FR-05, NFR-11); §11 gives each a priority and a source |
| `docs/design-notes.md` | How the screen meets the requirements: layout, gestures, chips |
| `docs/api-contract.md` | The interface both the service and the mock implement |
| `docs/delivery-plan.md` | Site, documentation duties (D-xx), demo data, spike results, risks |
| `docs/vv-strategy.md` | How things are tested |
| `docs/decisions/` | Why things are as they are |
| `docs/glossary.md` | Terms. Always say **trip** for one outing's recorded data |

## Before you write code

1. **Find what exists and reuse it.** Search the code and `docs/architecture.md`'s
   "Where to look" table. Every plan lists the existing modules it found and will reuse.
   A duplicate-code detector runs in CI.
2. **Pick the workflow.** Anything that changes an interface, a stored format or the
   panel set goes through spec-kit (specify, plan, tasks, implement). Anything else: an
   issue with acceptance tests, then a PR.
3. **Check the open choices** in `docs/architecture.md` §7. If your work needs one, settle
   it in your plan and add an ADR in `docs/decisions/`; do not pick silently.

## Rules that are easy to break

- **The contract is the seam.** The client talks to the API only through the data
  layer's transport. Never import `mock/` internals into `client/`. A contract change
  updates `docs/api-contract.md`, the service, the mock and the contract tests together.
- **The mock is a full implementation.** The UI was built against the mock first; the
  real service now exists and both are held to the same contract tests. Mock behaviour
  must match the contract exactly (jobs, queue, cancel, errors), not approximately.
- **Dataset files are disposable.** Never write a migration for a dataset file; bump its
  format version so it is rebuilt. Only `user.sqlite` and IndexedDB are migrated.
- **Models never run outside a build.** Not during replay, not for enrichment, not from
  the analyst client. Registry changes come only from the helper CLI.
- **Nothing is silently changed or patched:** bad rows are quarantined and reported;
  stale datasets are flagged, not rebuilt automatically.
- **`helper/` stays Pyodide-compatible:** pure Python plus Pyodide-available packages.
- **pygeoapi is not used.** The service serves the climatology EDR collection itself
  (decision record 0006). Do not add it back as a dependency.
- **Offline.** No runtime network calls, CDNs or telemetry. No GDAL, no DuckDB.
- **Local-request guard (NFR-11)** must stay in front of every route.
- **Times are UTC** in storage and on the wire.

## Tooling

- TypeScript: pnpm workspaces, Vite, strict mode, ESLint.
- Python: uv workspace, Ruff (lint and format), strict mypy for our code and
  `helper/` (decision record 0003); warnings only for
  scientists' model scripts.
- Third-party versions are pinned and hash-locked (NFR-12). uPlot is vendored.

Commands (from the repository root):

| What | TypeScript | Python |
|---|---|---|
| Install | `pnpm install` | `uv sync` |
| Lint and format | `pnpm lint`, `pnpm format:check` | `uv run ruff check .`, `uv run ruff format --check .` |
| Type checks | `pnpm typecheck` | `uv run mypy` |
| Unit and contract tests | `pnpm test` | `uv run pytest` |
| End-to-end journeys | `pnpm --filter @embarjo/e2e test` | |
| End-to-end journeys on the real service | `pnpm --filter @embarjo/e2e test:service` (after `uv sync`; `e2e/README.md`) | |
| Run the client on the mock | `pnpm --filter @embarjo/client dev:mock` | |
| Requirement matrix | `pnpm matrix` | |
| Run the real service | | `uv run embarjo-service` (settings: `service/README.md`) |
| Contract tests on the real service | `EMBARJO_SERVICE_URL=http://127.0.0.1:8743 pnpm vitest run --project contracts contracts/tests/service.test.ts` (start the service with `EMBARJO_VERIFICATION=1`) | |
| Service in the browser (decision record 0008) | `pnpm --filter @embarjo/verify pyodide`, `bundle`, `build`; then `node verify/serve.mjs`. Contract tests on it and the tour's own tests: `verify/README.md` | |
| Portable folder, smoke test, bill of materials | | `uv run python tools/release/build_portable.py --version X --out dist`, then `--smoke dist/app-X` (`--junit reports` records the result for the matrix), then `tools/release/sbom.py dist/app-X` |

## Tests

- Every test cites the SRD requirement IDs it covers, as `[FR-01]`-style tags in its
  title (pytest: the docstring's first line); `pnpm matrix` reads them.
- Bug fixes are test-first: a failing test that shows the bug, then the fix.
- Merge gates: lint, format, type checks, unit tests, Playwright journeys on the mock and
  on the real service, contract tests against the mock and the real service, tour
  completeness.
- A new or changed panel needs its tour updated; a test fails otherwise (FR-40).

## Documentation duties in every PR

Documentation is part of the change, not a follow-up: the PR that changes behaviour
carries the documentation for it. CI (`tools/check-spec.mjs`) fails a PR that changes
product code without any documentation, or a specified slice's sources without that
slice, unless a commit message says why with a `Docs-unaffected: <reason>` or
`Spec-unaffected: <reason>` line.

- Update system documentation the change affects, and correct any it made outdated
  (including `docs/architecture.md` and the glossary).
- **System specification (`docs/spec/`, D-15).** If the change alters behaviour a slice
  specifies, update that slice's rules and fixtures in the same PR; the conformance tests
  fail otherwise. `tools/spec/slices.json` maps each slice to its sources. The
  specification is clean-room: describe behaviour only, never quote or name our code,
  files or functions, and keep every link inside `docs/spec/`. Mark each rule
  **[Required]**, **[Incidental]** or **[Open]**; record undecided behaviour as an open
  question, not as a rule.
- Prefer a Mermaid diagram where it replaces paragraphs of prose.
- Every file path a doc mentions must exist (CI check, D-07). Diagrams are Mermaid.
- Update `docs/ai-contributions.md` when a human verified the work.

## Requirements, contract and decisions

You may edit `docs/srd.md`, `docs/api-contract.md` and `docs/decisions/` in the PR whose
change needs it. **Flag every such edit in the PR description** under a heading
"Needs owner sign-off", listing the IDs or sections touched. The owner signs off
anything touching interfaces or user data.

- Requirement IDs are permanent. Keep ID order within a section; mark withdrawn ones
  "withdrawn"; never reuse an ID.
- Values marked **[proposed]** stay marked until the owner confirms them.
- A contract change bumps the contract version.

## Never commit

Customer, programme or personal names; real data; secrets. Demo and test data is
synthetic and labelled as such. The repository will become public with its full history.

## Pull requests

- Short-lived branches off main; trunk-based.
- Each PR is reviewed by someone other than its author (a person, or a fresh agent
  session) against the checklist in `CONTRIBUTING.md`. Write the PR description so that
  reviewer can check each item.
- Report progress as PR comments with preview links.
