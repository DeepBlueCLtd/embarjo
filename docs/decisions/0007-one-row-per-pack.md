# 0007. One row per sensor pack; models align packs themselves

**Status:** Accepted by the owner, 17 December 2026 (written by the owner as their own
record, then numbered 0003; renumbered here because 0003 was already taken). Applied to
the requirements and contract on 19 December 2026 (SRD v1.1, API contract v0.8).
**Not yet implemented:** the service, mock, client and system specification still pair
two sensors until the follow-up implementation PR.
**Supersedes:** sensor pairing at import (SRD FR-05 v1.0), the `{sensor}_{column}` naming
rule (API contract v0.7) and the "more than two sensors is refused" decision (system
specification open question OQ-07).

## Context

SRD v1.0 pairs the two sensors at import: each row of the readings table joins both
sensors' values, matched to the nearest reading within ±0.5 s, with measured columns
prefixed by sensor. Adding a third sensor pack would change the table layout, the
naming rule, the queryables and every model descriptor that names an input.

We expect more sensor packs. All packs carry the **same instruments** (the same columns)
and are always mounted on the **same vehicle**.

## Decision

1. **Store one row per pack reading.** Each dataset has one readings table keyed by
   `(pack, time)`, with the pack's own position and the shared instrument columns. A new
   pack adds rows, never columns. Derived values and overview levels are keyed the same
   way (`pack` plus `time` or bucket start).
2. **Import does not match packs.** It orders each pack's file sequence, checks time
   continuity per pack, and quarantines failing rows as before. Any number of packs is
   accepted; a folder whose packs do not share the same columns is refused.
3. **Overview levels are built per pack and per time bucket.**
4. **Models choose their scope.**
   - `scope = "pack"` (default): the runner calls the model once per pack stream, with
     separate state. Outputs land on that pack's rows.
   - `scope = "multi"`: the model receives all packs' rows for the same time span and
     calls the helper library's `align(chunk, tolerance=0.5)` to match them. Its
     outputs follow the timeline of the **first pack in id order** (owner's choice, 19
     December; the owner's draft had the descriptor name a pack, but pack ids differ
     between trips).
5. **Alignment lives in one place.** `align` matches on time only (packs share a
   vehicle), nearest reading within the tolerance, and leaves gaps empty; on a tie the
   earlier reading wins (owner's choice, 19 December). Models do not write their own alignment.
6. **The runner chunks by time, not row count**, so every pack's rows for a span arrive
   together; multi-pack models get an overlap of ±tolerance at chunk edges.
7. **API.** Parameters lose the sensor prefix (`temperature`; derived
   `{model}__{output}`). `pack` is a queryable; packs are selected by CQL2
   (`pack IN ('A','B')`). The catalogue lists each pack and its time span. The
   200 000-row raw limit counts rows across all packs requested.
8. **Client.** Plot and data grid gain a pack selector; colour by pack is the default.
   Cross-pack scatter (pack A against pack B) uses a multi-pack model's outputs, or a
   later server-side `align=` option reusing the same helper; it is not in the MVP.

## Consequences

- Adding packs needs no schema, naming or model changes; per-pack models (such as the
  outlier model) work unchanged for any number of packs.
- Per-parameter validity flags sit naturally on each pack's rows.
- One alignment implementation, verified once, including chunk edges and ties.
- Cost: cross-pack comparisons need a multi-pack model or a later server option. A
  filter tests one row, so it can no longer combine two packs' values; view-time
  enrichments across packs would need alignment in the browser, which this record rules
  out, so they wait for the `align=` option.
- Cost: raw windows hold fewer seconds when several packs are requested.
- The pairing-offset drift warning goes; CON-03 says the clocks do not drift.
- Saved state that names parameters (filters, presets and workspaces in IndexedDB;
  registered model inputs in `user.sqlite`) uses the old prefixed names and needs a
  migration in the implementation PR. Dataset files are rebuilt (new format version).
- If packs are ever mounted on separate vehicles, `align` needs a distance limit
  as well as the time tolerance; revisit this record then.

## Open points

Listed in SRD §9: how a pack is identified in its files or folder (assumed, by the
owner's choice on 19 December, to be the file-name prefix before the sequence number,
until real files arrive); whether annotations
carry a pack; whether filters may ever compare packs.

## Changes when implemented

- **Service, mock, helper:** ingest, dataset format version, runner scope and time
  chunks, `align`, catalogue packs, per-pack levels, unprefixed names.
- **Client:** pack selector and colour by pack in plots, pack column in the data table,
  migration of saved names.
- **System specification:** the import, observations, levels, models, catalogue,
  filter-builder, panels and enrichments slices, and OQ-07.
- **Delivery plan:** re-run Spike 5 on this layout; synthetic generator produces N packs
  with the same columns.
