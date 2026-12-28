# embarjo

An offline, single-user desktop tool for exploring recorded underwater-vehicle sensor
data: a React and TypeScript client in the browser, and a Python (FastAPI) service on
`127.0.0.1`. Pre-release; built and tested on synthetic data only.

**Not here to work on the code?** The
[project site](https://deepbluecltd.github.io/embarjo/) introduces the tool, lets you try
it in a browser, and shows how to check it. This page is for developers and maintainers.

![The app showing a synthetic six-hour trip](docs/images/app-front-survey.png)

## Quick start

You need Node 22 or later, pnpm 10, uv and Python 3.12 or later.

```
pnpm install && uv sync
pnpm --filter @embarjo/client dev:mock    # the app on a mock backend, synthetic trips
uv run embarjo-service                    # the real service on 127.0.0.1:8743
pnpm test && uv run pytest                # unit and contract tests
```

Every command, including the end-to-end journeys, the contract tests against the real
service and the portable build, is in the table in [AGENTS.md](AGENTS.md).

## Where things are

| Folder | What it holds |
|---|---|
| `client/` | The app: React, TypeScript, Vite |
| `service/` | The real backend: FastAPI, build worker |
| `mock/` | A browser-only backend that implements the same API contract |
| `helper/` | Library and command-line tool for scientists' models |
| `launcher/` | Starts the service and opens the browser on the user's PC |
| `contracts/` | Contract tests run against both backends |
| `e2e/` | Playwright journeys, on the mock and on the real service |
| `verify/` | The real service running in the browser, for demonstration and checking |
| `synth/` | Synthetic trip generator |
| `tools/` | Requirement matrix, document checks, release and site builders |
| `docs/` | Requirements, contract, architecture, decisions, plans, guides |

## What to read

| Read | For |
|---|---|
| [Two-page overview](docs/overview.md) | The system in brief |
| [Architecture](docs/architecture.md) | Components, seams, and a "Where to look" table |
| [Requirements](docs/srd.md) | What it must do; each requirement has an ID, a priority and a source |
| [API contract](docs/api-contract.md) | The interface the service and the mock both implement |
| [Verification strategy](docs/vv-strategy.md) | How it is tested |
| [Decision records](docs/decisions/) | Why things are as they are |
| [System specification](docs/spec/README.md) | Behaviour, described without reference to the code |
| [Glossary](docs/glossary.md) | Terms |

## How changes are made

- [CONTRIBUTING.md](CONTRIBUTING.md) is how we work; [AGENTS.md](AGENTS.md) holds the
  rules for AI coding agents. Much of the code was drafted by one, directed and reviewed
  by the owner ([record](docs/ai-contributions.md)).
- Changes reach `main` only by pull request, and only when the automated checks pass
  ([quality plan](docs/quality-plan.md), [project plan](docs/project-plan.md)).
- Every test cites the requirement it covers. The
  [release report](https://deepbluecltd.github.io/embarjo/main/report/) shows each
  requirement's evidence.
- Documentation changes travel in the same pull request as the code.

## Licence

Apache License 2.0: see `LICENSE`, and `NOTICE` for the copyright line and the
third-party material in this repository.
