# 0012. A climatology may have depth levels

**Status:** Proposed, 31 December 2026. The owner chose to build it ahead of the
scientists' file ("queries and the comparison"); every detail below is our proposal and
needs the owner's sign-off, and the scientists' once their file is seen.
**Decides:** specification open question OQ-23, and the lookup of SRD FR-67.

## Context

The climatology was surface monthly means only, and a file with a depth dimension was
refused. The vehicle works at depth (the synthetic trips run from 10 m to 190 m), so a
comparison with surface values says little, and the owner expects analysts to want
horizontal slices through the ocean. The scientists' file has not arrived; if it has
depth levels, a tested implementation should be waiting for it.

## Decision

```mermaid
flowchart LR
  F[("NetCDF<br/>time × depth × lat × lon")] -- "climatology-install<br/>(checked)" --> S["Service field<br/>every level in memory"]
  S -- "EDR: z = depth, list or range" --> Q["position · radius · area · cube · trajectory"]
  S -- "cube, every level,<br/>once per build" --> B["Build"]
  B -- "level nearest each reading's depth" --> A["climatology value and anomaly"]
```

- **The file.** A depth coordinate in metres below the surface, positive down, on any
  spacing. Depths are never converted or turned over: other units, `positive: up` or a
  negative depth are refused with a reason.
- **The level for a depth** is the nearest; a tie goes to the deeper; above the
  shallowest level, the shallowest; below the deepest level, or with no depth, none.
  Nothing is interpolated. One function holds the rule for the service and the build.
- **Queries** take the EDR parameter `z`: a depth, a list or a range. `cube` and `area`
  default to every level; `position`, `radius` and `trajectory` answer one level, the
  shallowest by default, and say which.
- **The comparison** takes each reading's `depth` parameter. With levels installed, a
  reading without a depth gets no climatology value: nothing is assumed to be at the
  surface.
- **Models** may pass a depth to `ctx.climatology` as a fifth argument; without it they
  get the shallowest level, so existing models run unchanged.
- **A climatology without levels** behaves exactly as before, and refuses `z`.

## Alternatives not taken

| Alternative | Why not |
|---|---|
| Wait for the file | The owner asked for a working, tested implementation to be ready |
| Interpolate between levels | Changes every value, and is the scientists' choice; nearest matches how position and month are already looked up |
| Take the deepest level below it | A reading at 800 m is not described by a 500 m mean; no value is the honest answer |
| Surface values for a reading without depth | A silent assumption; the same fault as answering `z` with surface values |
| A depth for each point of a path (`LINESTRINGZ`) | Left until something needs it; a path answers one level |

## Consequences

- The collection, the build's read and the comparison handle one more axis. A build
  reads the trip's box one month and one level at a time, so the number of levels does
  not bring an answer nearer the 500 000 values a query may return; a year-long trip on
  twelve levels makes 144 requests, and holds every level of its box in memory.
- Installing a climatology with levels marks existing datasets stale, as any install
  does; a rebuild then compares at depth.
- The synthetic field has depth levels too (twelve, from the surface to 500 m), in the
  service and in the mock alike, added the same day at the owner's request that the
  mock have the correct shape. The two therefore still pass the same contract tests,
  the demo trips are compared at their own depths, and the app's preview on the mock
  shows the depth choice. A surface-only climatology is now reached only by installing
  a file without levels, which the service's own tests do; the mock cannot be surface
  only.
- The map's climatology overlay asks for one level, which the analyst chooses from the
  levels the collection lists. Nothing else in the analyst client uses `z`.

## To confirm with the scientists

The depth coordinate's name, units and direction in the real file; nearest level or
interpolation; what a reading just below the deepest level should take; whether some
variables have no depth; which recorded parameter is the vehicle's depth.
