# Software project plan

**Status:** Draft for the owner's review, 26 December 2026. One page by intent: it
points at where each thing is kept and does not repeat it. Arranged after the usual
outline of a software project management plan (ISO/IEC/IEEE 16326). Its companion is
`docs/quality-plan.md`.

## 1. What is delivered, and to whom

| Deliverable | For | Kept in |
|---|---|---|
| Analyst app, service, launcher (portable folder) | Analysts | `client/`, `service/`, `launcher/` |
| Model helper library, command-line tool, guide, example models | Scientists | `helper/`, `docs/scientist-guide.md`, `docs/models/README.md` |
| Requirements, interface, decisions | Owner, maintainers | `docs/srd.md`, `docs/api-contract.md`, `docs/decisions/` |
| Release report, bill of materials, licence scan | Quality reviewers | Built by `.github/workflows/release.yml` |

## 2. Who does what

| Role | Decides | Does |
|---|---|---|
| Owner (project tech lead) | Requirements, interfaces, anything touching user data, releases | Signs off; merges; tags releases |
| Developer (a person, or an AI coding agent) | Nothing in the column to the left | Proposes changes as pull requests, with tests and documents |
| Reviewer (not the author) | Whether a change meets the checklist in `CONTRIBUTING.md` | Reviews every pull request |
| Scientists | Whether a model is scientifically right | Write, test and register models |
| Analysts | Whether the app helps them find features | Use it; report through the feedback table |

**AI tools draft; people decide.** What AI may and may not do, and each occasion a person
verified its work, is recorded in `docs/ai-contributions.md`.

## 3. How a change travels

```mermaid
flowchart LR
  R["Requirement<br/>SRD ID"] --> P["Plan<br/>spec-kit or issue"]
  P --> B["Branch<br/>code + tests + docs"]
  B --> PR["Pull request"]
  PR --> G{"Automated<br/>gates"}
  G -- fail --> B
  G -- pass --> H{"Review, and<br/>owner sign-off<br/>where needed"}
  H -- changes --> B
  H -- accepted --> M["main"]
  M --> T["Tag"]
  T --> REL["Release:<br/>portable folder<br/>+ release report"]
```

## 4. Stages

| Stage | State | Ends when |
|---|---|---|
| First build on synthetic data | Done, December 2026 | All gates green on main |
| Requirements confirmed | Under way | No requirement or priority is still marked proposed |
| Real files and reference laptop | Waiting on others (`docs/delivery-plan.md` §5) | Import and timing checked on real trips, off any hosted system |
| Use by analysts and scientists | Not started | The three task presets pass; feedback triaged |
| First release | Not started | Release checklist in `docs/quality-plan.md` §5 is complete |

Dates are not set: they depend on the dependencies above.

## 5. Control

| Topic | Rule | Where |
|---|---|---|
| Versions | Trunk-based; releases are semantic-version tags on main | `CONTRIBUTING.md` |
| Requirements | IDs permanent; proposed values stay marked until confirmed | `docs/srd.md` |
| Interface | Any change bumps the contract version, with service, mock and tests together | `docs/api-contract.md` |
| Dependencies | Pinned and hash-locked | `pnpm-lock.yaml`, `uv.lock` |
| Risks | Reviewed at each release | `docs/delivery-plan.md` §7 |
| Data | Real data never on a hosted system; nothing real in the repository | `docs/srd.md` (CON-08) |

## 6. Checklist for every change

- [ ] Traces to a requirement ID, or says why none applies
- [ ] Tests cite the IDs they cover
- [ ] Documents changed in the same pull request
- [ ] Gates green
- [ ] Reviewed by someone other than the author
- [ ] Owner sign-off recorded if requirements, interface, decisions or user data changed
