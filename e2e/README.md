# e2e/

Playwright journeys (SRD V-06): the analyst's work from start to finish, in a real
browser. All data is SYNTHETIC, written by the synthetic trip generator.

The same journeys run against two targets:

| Target | Command (from the repository root) | What runs |
|---|---|---|
| The mock | `pnpm --filter @embarjo/e2e test` | The client built with the in-browser mock, one fresh mock per test |
| The real service | `uv sync`, then `pnpm --filter @embarjo/e2e test:service` | The client served by the real service at `/app/`, one fresh service per test |

```mermaid
flowchart LR
  T[tests/*.spec.ts] --> M[Client + mock in the browser]
  T --> S[Client served by the real service]
  X[tests/service/*.spec.ts] --> S
  X --> C[Command line, launcher, user data folder]
```

## Layout

| Path | Role |
|---|---|
| `e2e/tests/*.spec.ts` | Journeys that run on both targets (`panels.spec.ts`: the panel types no other journey opens, the map without WebGL, in each projection and with an area drawn on it, the kept y-axis range, error bars; `contexts.spec.ts`: a relative context, several sliders; `display.spec.ts`: themes, units, saved images, a session with no request to another computer) |
| `e2e/tests/service/` | Journeys that need the real service, the scientist's command line, the launcher or the user data folder on disk; real service only |
| `e2e/tests/fixtures.ts` | The `test` every journey imports: the backend for the target, the offline check, shared steps |
| `e2e/service/harness.ts` | Starts and stops the real service, the command line and the launcher |
| `e2e/service/global-setup.ts` | Builds the client, writes the demo trips, imports them once |
| `e2e/playwright.config.ts`, `e2e/playwright.service.config.ts` | One configuration per target |

## Rules for a journey

- Import `test` and `expect` from `e2e/tests/fixtures.ts`, never from `@playwright/test`, so
  that the journey gets its backend and the offline check.
- Open the app with `home(page)` (three demo trips imported) or `home(page, 'empty')`,
  and name a trip folder with `tripFolder(page, name)`. The mock and the real service
  name folders differently.
- Every journey fails if the page asks any host other than `127.0.0.1` for anything
  (NFR-04).
- Cite the requirement IDs a journey proves in its title.

## On the real service

Each test starts its own service on a copy of a prepared user data folder (or an empty
one) and on its own port from 8760, so tests do not share state and can run in parallel.
The upgrade journey is the exception: it uses the launcher, which always takes port 8743,
so that port must be free.

Not run on the real service: the reset demo button (D-12) and the stakeholder walkthrough
(D-13), which exist only in the mock build.

`EMBARJO_E2E_SKIP_BUILD=1` reuses the client build from an earlier run instead of building it again.
