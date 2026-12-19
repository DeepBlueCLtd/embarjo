# System specification

A behaviour-only specification of embarjo, written so that a developer or an AI model can
build a compatible implementation **without seeing any existing source code**. This folder
is self-contained: it can be handed over on its own, and nothing in it depends on files
outside it.

> **Status: complete draft.** Every part of the application has a slice, and the owner
> has decided every [open question](open-questions.md); the rules record the decisions.

## Read in this order

| # | Read | Why |
|---|---|---|
| 1 | [conventions.md](conventions.md) | Rule markers, pseudocode notation, fixture format |
| 2 | [glossary.md](glossary.md) | Terms used everywhere |
| 3 | [system.md](system.md) | The whole system in one diagram, and which slices exist |
| 4 | A slice's `README.md`, then the files it lists | One slice at a time |

## Slices

| Slice | Covers |
|---|---|
| [HTTP API basics](api/README.md) | Landing page, conformance, errors, the local-request guard, parameter naming |
| [Jobs and processes](jobs/README.md) | Processes, the build queue, cancel, failure and recovery |
| [Import](import/README.md) | Trip files per sensor pack, preview, quarantine, one row per pack reading |
| [Catalogue](catalogue/README.md) | The dataset record, statuses, staleness, relabel, delete, re-import |
| [Overview levels](levels/README.md) | Time buckets and their statistics; choosing a resolution |
| [Observation queries](observations/README.md) | Reading rows and buckets with windows, parameters and filters |
| [Filter Builder](filter-builder/README.md) | Building filters, filter chips, evaluating them on rows and buckets |
| [Models](models/README.md) | The model interface, the chunked runner, registration, cold-start variants |
| [Annotations and tags](annotations/README.md) | Manual and model annotations, validation, export, tag vocabulary |
| [Reference data](reference-data/README.md) | Parameter mapping, climatology, basemap |
| [Workspace](workspace/README.md) | Contexts, time window, replay, undo, presets, copy state, persistence, shortcuts, tours, footer |
| [Panels](panels/README.md) | What every panel shares, and each panel type |
| [Browser enrichments](enrichments/README.md) | Statistics computed in the browser |
| [Operations](operations/README.md) | Portable install, launcher, settings, user data, upgrade, status, logs |
| [Verification extension](verification/README.md) | Optional: trace events and read-only inspect routes, for verifying a running system |

Suggested order for a reimplementation: HTTP API basics, jobs, import, catalogue,
overview levels, observation queries, filter builder, models, annotations, reference
data; then the client slices; then operations. The verification extension is optional and
can come last.

## Proving an implementation

Each slice has a `fixtures/` folder of JSON files: inputs and the outputs a conforming
implementation must produce. They are language-neutral. Write a small runner in your
language that feeds each case to your implementation and compares the result.
[conventions.md](conventions.md#fixtures) says how. A case marked `required` must pass; a
case marked `incidental` or `open` records today's behaviour and may differ (say so).
Stateful behaviour is fixed by HTTP scenarios: sequences of requests against a fresh
service ([conventions.md](conventions.md#http-scenarios)).

The same fixtures run in this project's CI against the current implementation, so the
specification cannot drift from it unnoticed.
