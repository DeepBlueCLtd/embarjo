# Software quality plan

**Status:** Draft for the owner's review, 26 December 2026. One page by intent. Arranged
after the usual outline of a software quality assurance plan (IEEE 730). Its companion
is `docs/project-plan.md`; how testing is designed is in `docs/vv-strategy.md`.

## 1. What quality means here

| Aim | Shown by |
|---|---|
| Answers are right | Expected values worked out independently of the code (`docs/vv-strategy.md`, VV-15) |
| Nothing is changed silently | Quarantine, stale flags and rebuild rules, each with tests |
| Every requirement is accounted for | Release report: each requirement, its method, its evidence |
| A second person can take it over | `docs/architecture.md`, `docs/decisions/`, `docs/overview.md` |
| It stays private and offline | Local-request guard, no network calls, pinned dependencies |

## 2. Commitments and what enforces them

**Automatic** means a machine refuses or flags the change. **By hand** means a person
must remember. **Not yet** means nothing enforces it today.

| Commitment | Enforced by | State |
|---|---|---|
| Code is linted, formatted and type-checked | CI job `gates` | Automatic |
| Unit and contract tests pass, on the mock and the real service | CI jobs `gates`, `contract-service`, `contract-pyodide` | Automatic |
| Browser journeys pass, on the mock and the real service | CI jobs `e2e`, `e2e-service` | Automatic |
| It runs on Windows from a portable folder | CI jobs `windows`, `portable` | Automatic |
| No duplicated code | CI job `gates` | Automatic |
| Documents change with the code; every path they name exists | `tools/check-spec.mjs`, `tools/check-doc-paths.mjs` | Automatic |
| Every requirement verified by test has a passing test | `tools/req-matrix.mjs`, release report | Automatic (reported, not blocking) |
| Each release carries a bill of materials and licence scan | `.github/workflows/release.yml` | Automatic |
| Failing gates block a merge; main changes only through a pull request | Ruleset on main requiring the seven CI jobs above | Automatic, since 26 December 2026 |
| Every change is reviewed by someone other than its author | Required approving review | **Not yet**: nothing requires it |
| Owner signs off requirements, interface and decisions | "Needs owner sign-off" in each pull request | By hand |
| Human verification of AI work is recorded | `docs/ai-contributions.md` | By hand; last entry 26 December 2026 |
| Problems are tracked to closure | Issue tracker | **Not yet**: no issues are in use |
| Risks are reviewed | `docs/delivery-plan.md` §7 | By hand; no review date kept |
| Timing meets its targets on the real laptop | Check before each release | **Not yet**: no reference laptop |
| Analysts and scientists accept it | Task presets as acceptance tests; feedback table | **Not yet**: no user has tried it |
| The licence and ownership are stated | `LICENSE` (Apache License 2.0) and `NOTICE`, copied into every released app folder | By hand: the owner chose the licence and named the copyright holder (28 December 2026) |

## 3. Measures to close the gaps

- [x] Protect main: require the CI jobs above and a pull request (done 26 December 2026)
- [ ] Require one approving review on main, once there is a second reviewer (a repository setting)
- [ ] Name owners for `docs/srd.md`, `docs/api-contract.md` and `docs/decisions/`, so their review is required automatically
- [ ] Add a line to `docs/ai-contributions.md` for every merged pull request a person reviewed, and have CI flag a release whose log is older than its last change
- [ ] Track every defect and feedback item as an issue; bug fixes stay test-first
- [ ] Date each review of the risks
- [x] Settle ownership and licence: Apache License 2.0, stated in `LICENSE` and `NOTICE` (done 28 December 2026)

## 4. When something is wrong

```mermaid
flowchart LR
  F["Problem found"] --> I["Issue raised"]
  I --> T["Test written<br/>that shows it"]
  T --> X["Fix"]
  X --> G["Gates + review"]
  G --> C["Issue closed,<br/>linked to the change"]
```

A disagreement between the software and an independently worked answer is settled by
reading the requirement, never by changing the expected answer to match.

## 5. Release checklist

- [ ] All gates green on the tagged commit
- [ ] Release report shows no requirement verified by test without a passing test, or each exception is accepted by the owner in writing
- [ ] No requirement the release relies on is still marked proposed
- [ ] Bill of materials and licence scan attached and read
- [ ] Timing checked on the reference laptop
- [ ] Upgrade and rollback rehearsed on a copy of real user data
- [ ] `docs/ai-contributions.md` is current
- [ ] Owner approves the release

## 6. Records

| Record | Where | Kept by |
|---|---|---|
| Test results and requirement evidence | Release report, per build | CI |
| Reviews and sign-offs | Pull requests | Reviewer, owner |
| Decisions and their reasons | `docs/decisions/` | Owner |
| Human verification of AI work | `docs/ai-contributions.md` | Owner |
| Problems and feedback | Issue tracker | Everyone |
