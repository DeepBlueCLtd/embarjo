# verify: the service in the browser

The backend of the verification environment (decision record 0008, VV-14): the **real**
service and build worker running under Pyodide in two Web Workers, offered to a page as
a transport, plus a small page that proves it on a device. All data is synthetic. This
is for the project site only; it is never part of the portable app.

It shows the system's logic on Pyodide's library versions. It does not show Windows,
packaging, the launcher or the PC's speed.

## Run it

```
pnpm --filter @embarjo/verify pyodide    # download Pyodide, verified against tools/pyodide/lock.json
pnpm --filter @embarjo/verify bundle     # our Python sources and a synthetic trip (default: trip 0, 2 hours)
pnpm --filter @embarjo/verify build
node verify/serve.mjs                    # http://127.0.0.1:5183/ with the isolation headers
```

`pnpm --filter @embarjo/verify dev` serves the sources with the same headers.

## Contract tests on this target

```
pnpm --filter @embarjo/verify bundle --trips 0,1:6
pnpm --filter @embarjo/verify build
EMBARJO_PYODIDE_DIST=verify/dist pnpm vitest run --project contracts contracts/tests/pyodide.test.ts
```

The suite drives the page in headless Chromium, so it needs Playwright's Chromium
(`pnpm --filter @embarjo/e2e exec playwright install chromium`).

## Layout

| File | Role |
|---|---|
| `src/host.ts` | Page thread: starts both interpreters, joins them, replaces the build worker's when the job layer stops it; the transport |
| `src/service.worker.ts` | Web Worker 1: the service (`embarjo_service.hosted`), requests in, builds out |
| `src/build.worker.ts` | Web Worker 2: the build worker (`embarjo_service.hosted_worker`) |
| `src/syncHttp.ts` | The build worker's blocking climatology read, over a SharedArrayBuffer |
| `src/python.ts` | Starting one interpreter from the vendored Pyodide with our sources |
| `src/isolation.ts`, `public/coi.sw.js` | Cross-origin isolation where the server cannot send the headers (GitHub Pages) |
| `src/main.ts`, `index.html` | The backend check page; the tour and inspectors will replace it |
| `build-bundle.ts` | Writes `public/bundle/`: Python sources, resources, synthetic trips |
| `serve.mjs` | Static server with the isolation headers (local use and the contract tests) |

## Changing the Pyodide version or packages

Edit `version` or `packages` in `tools/pyodide/lock.json`, run
`node tools/pyodide/fetch.mjs --update`, review the changed hashes, and update the
version table in `docs/decisions/0008-verification-environment.md`.

## Limits

- Each interpreter has its own in-memory file system. A build's input files are copied
  to the worker's and the dataset file copied back; nothing survives a reload.
- A slow device is several times slower than a laptop; keep tour trips to an hour or two.
- The page must be cross-origin isolated, or a build cannot read climatology.
