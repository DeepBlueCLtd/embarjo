# Spike: the "scoped rails" shell (layout review, approach A)

**Status:** prototype, opt-in, not the app's layout. Built 2026-12-22 to let the owner and
analysts try a reorganised screen on the mock before any requirement changes.

## Why

A review of the screen found that the app has four levels of scope (app, session, context,
panel) and the layout shows none of them: a context's trip, filters, window and summary
sit in four different places, each context adds a full-width time bar, and every panel
repeats several rows of controls. Three approaches were compared; this one gives each
scope one edge of the screen and keeps the dock.

## How to open it

Add `?shell=rails` to the app's address. The choice is remembered in the browser;
`?shell=classic` goes back. Without the flag nothing changes: the default shell, its tours
and its journeys are as before.

## What it changes

```mermaid
flowchart TB
  top["Top bar: app and session<br/>layout, undo, add panel · Workspace / Trips · Annotations · Status · menu"]
  subgraph middle[" "]
    direction LR
    rail["Left rail: one card per context<br/>trip, run, window, filters, range sliders"]
    dock["Dock of panels<br/>context colour frames each panel"]
  end
  strip["Time strip: one lane per context, replay once"]
  footer["Status footer"]
  top --> middle --> strip --> footer
```

| Scope | Classic shell | Rails shell |
|---|---|---|
| App (theme, time zone, help, reset) | Header buttons | The ⋯ menu |
| Session (layout, undo, add panel) | Header, mixed with contexts | Left of the top bar |
| Context (trip, run, window, filters, sliders) | Header chip, filter row, time bar, sliders panel | One card in the left rail |
| Time and replay | A time bar per context; replay in the first | One strip, a lane per context, replay beside it |
| Panel settings | Always-visible toolbar | Folded behind **Settings** on plot, track stack, map, statistics and table |
| Choosing data | The Datasets panel, a panel type | The **Datasets browser**, opened with **Load data** at the top of the Contexts panel |
| Annotations | Only if a panel was added | A drawer from the top bar (the panel still exists) |

Two rules the prototype applies:

- **Context colour is a frame, never data.** Each panel has a border and header in its
  context's colour, with the context's name beside it. Lines, points and the map track are
  coloured by sensor pack or by a parameter. Pack colours were changed (in this shell only)
  so that none is the blue or orange of the first two contexts.
- **Selection actions sit on the frame.** Zoom and Annotate appear on the header of every
  panel on that context when a time range is selected, not in one panel's toolbar.

### Datasets browser

Choosing which dataset to view is separate from analysing it, so this shell has no
Datasets panel. **Load data** opens a browser that lists every dataset the backend reports
from its datasets folder, with search and filters (loaded, not loaded, stale, needs
attention). Each row shows two states: whether it is **loaded** in this session, and its
build state (current, stale, partial, building, failed, deleted with annotations kept,
sources missing). A details pane shows packs, source files, rows set aside, run variants
and versions, and holds the management actions (rebuild, cold start, relabel, delete,
summary) and **Import a new trip**.

Loading a dataset makes it available in the context dropdowns; only loaded datasets are
listed there. The first dataset loaded also opens in the first context. A dataset in use
by a context cannot be unloaded. The loaded list is part of the saved view.

It also adds an experimental **Track stack** panel, offered only in this shell: several
parameters as stacked tracks on one shared time axis and cursor, with two thin lanes
showing where data is present after the context's filters and where annotations lie.

## Known gaps

- The app tour and panel tours still describe the classic shell.
- Folding the map's toolbar also hides **Draw area**, which is a tool, not a setting.
- The "kept by filters" lane is derived from gaps in the returned rows, so it cannot tell
  rows a filter excluded from rows that were never recorded.
- The rail is 292 px wide and collapses to a strip of context letters; a collapsed rail
  hides the filters.
- The status footer still repeats the first context's trip and window (FR-50 as written).
- No journeys cover the rails shell.

## If it is adopted

The Datasets panel leaving the panel set, the loaded list in the saved view, the footer wording and the folded settings each
change behaviour the requirements and the system specification describe (FR-35, FR-50,
the panels and workspace slices). Those edits, the tours and the journeys belong to the
change that makes this the default, with the owner's sign-off.

## Bug found on the way

The shipped presets listed each panel's settings flat, but the plot, map and statistics
panels read theirs under a key of their own, so every preset opened with empty plots. This
change fixes that for both shells (`client/src/shell/presets.ts`).
