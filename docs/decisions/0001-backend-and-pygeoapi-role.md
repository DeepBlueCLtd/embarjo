# 0001. Backend implementation and the role of pygeoapi

**Status:** Accepted, 10 December 2026.
**Decides:** whether pygeoapi remains the single backend, or is reduced or replaced.

## Context
The research spikes passed, but the passes depended on our own code coupled to pygeoapi
internals:
- Spike 1: our own CQL2→SQL translator (pygeofilter 0.4.0 gave silently wrong results).
- Spike 2: a columnar fast path relying on pygeoapi response internals; queries must be
  serialised (GIL).
- Spike 4: our own job layer (~380 lines), because stock Processes could not cancel,
  raced on submit and did not recover.
- A `raw-filter` vendor parameter.

Keeping pygeoapi for everything would mean pinning one version and regression-testing
every upgrade of internals we do not own, inside a support contract.

## Options considered
1. Keep pygeoapi, restricting coupling to its public plugin interfaces; accept slower
   paths.
2. Keep pygeoapi as is, pinned, with regression tests guarding the internals we depend
   on.
3. **A thin FastAPI service** of our own implementing the OGC-shaped API (Features +
   CQL2, Part 4 transactions, Processes-style jobs); pygeoapi kept only for EDR, or
   dropped.

## Decision
**Option 3.** The fast path, job layer and CQL2 translator are already our code;
pygeoapi mostly added upgrade risk and coupling. Our service implements
`docs/api-contract.md`, so the client and the mock are unaffected, and the shared
contract tests prove conformance.

**EDR sub-decision: keep pygeoapi for the climatology only.**
- pygeoapi is configured with a single collection, `climatology`, using its stock xarray
  EDR provider (`position`, `area`, `cube`, CoverageJSON). Only public configuration and
  the stock provider are used: no internals.
- It runs **in the same process and origin**: our FastAPI app mounts pygeoapi's ASGI app,
  routes `/collections/climatology/**` to it, and lists `climatology` in its own
  `/collections`.
- Ingest-time climatology comparison calls the same EDR queries.
- **Time-boxed to Spike 8.** If the stock provider cannot meet the needs (including
  reloading after a climatology install), the fallback is reading the NetCDF directly
  with xarray behind the same paths.
- Rejected alternative: writing the EDR queries ourselves from the start. Modest code,
  but it loses stock EDR conformance and learning value for little gain on a small 1°
  grid.

## Consequences
- We own the OGC conformance claim for Features, CQL2 and Processes: contract tests
  become the evidence. EDR conformance stays stock.
- pygeoapi remains a pinned dependency for one stock provider; its upgrade risk is much
  smaller.
- The Spike 2 fast path and Spike 4 job layer are re-hosted in our service without
  pygeoapi internals, and spikes 1, 2 and 4 are re-run against it (SRD AR-02).

## Inputs
Not gated on Windows measurements: no representative target hardware is available yet.
Windows performance is tracked separately (SRD NFR-14).
