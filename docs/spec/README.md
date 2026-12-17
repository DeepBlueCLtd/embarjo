# System specification

A behaviour-only specification of embarjo, written so that a developer or an AI model can
build a compatible implementation **without seeing any existing source code**. This folder
is self-contained: it can be handed over on its own, and nothing in it depends on files
outside it.

> **Status: pilot.** Only the Filter Builder slice is specified. The format is under
> review; other slices follow once it is agreed.

## Read in this order

| # | Read | Why |
|---|---|---|
| 1 | [conventions.md](conventions.md) | Rule markers, pseudocode notation, fixture format |
| 2 | [glossary.md](glossary.md) | Terms used everywhere |
| 3 | [system.md](system.md) | The whole system in one diagram, and which slices exist |
| 4 | A slice's `README.md`, then the files it lists | One slice at a time |

## Slices

| Slice | Status | Covers |
|---|---|---|
| [Filter Builder](filter-builder/README.md) | Pilot, for review | Building filters, filter chips, sending them, evaluating them on rows and overview buckets |
| Catalogue, import, overview levels, panels, replay, annotations, models, jobs | Not yet specified | |

## Proving an implementation

Each slice has a `fixtures/` folder of JSON files: inputs and the outputs a conforming
implementation must produce. They are language-neutral. Write a small runner in your
language that feeds each case to your implementation and compares the result.
[conventions.md](conventions.md#fixtures) says how. A case marked `required` must pass; a
case marked `incidental` or `open` records today's behaviour and may differ (say so).

The same fixtures run in this project's CI against the current implementation, so the
specification cannot drift from it unnoticed.
