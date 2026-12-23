# 0009. One screen layout, organised by scope

**Status:** Accepted by the owner, 22 December 2026. The owner chose the approach, tried
it as an opt-in prototype, asked for it to become the default and accepted this record
the same day.
**Decides:** how the analyst's screen is organised (SRD FR-13, FR-29, FR-30, FR-32, FR-33,
FR-35), and where choosing data lives.

## Context

The app had every capability it needed, but the screen did not show how they belong
together. It works at four scopes (app, session, context, panel), and the layout showed
none of them: one context's dataset, filters, window and summary sat in four different
places; each context added a full-width time bar; every panel repeated several rows of
controls; the catalogue of datasets was a panel among the analysis panels. Measured at
1600 × 900 with two contexts, more than half of the height was controls.

Three approaches were compared: **scoped rails** (keep the dock, give each scope one
edge), **task workspaces** (a fixed screen per task) and a **timeline spine** (everything
stacked on one time axis). The owner chose scoped rails, with the trips page from the
second and stacked tracks from the third as a panel type.

## Decision

```mermaid
flowchart TB
  top["Top bar: app and session<br/>layout, undo, add panel, annotations, status, menu"]
  subgraph middle[" "]
    direction LR
    rail["Contexts rail<br/>Load data, then one card per context:<br/>dataset, run, window, filters, range sliders"]
    dock["Dock of panels<br/>each framed in its context's colour"]
  end
  strip["Time strip: one lane per context, replay once"]
  footer["Status footer"]
  top --> middle --> strip --> footer
```

| Scope | Where it lives |
|---|---|
| App (theme, time zone, help, export, reset) | One menu at the right of the top bar |
| Session (layout, undo, add panel, annotations, status) | The top bar |
| Context (dataset, run, window, filters, sliders) | One card in the rail at the left |
| Time and replay | One strip along the bottom: a lane per context, replay once |
| Panel | Its frame: a one-row header, settings folded behind **Settings** |
| Choosing data | The **Datasets browser**, opened with **Load data** at the top of the rail |

Rules that go with it:

1. **Context colour is a frame, never data.** A panel is framed in its context's colour.
   Lines, points and tracks are never coloured by context, so that colour inside a panel
   stays free for a third dimension (packs, a colour scale). Pack colours were changed so
   that none is a context colour.
2. **Choosing data is separate from analysing it.** There is no Datasets panel. The
   Datasets browser lists every dataset the backend reports, each with two states: loaded
   or not loaded for this session, and its build state. Only loaded datasets are offered
   in a context's dataset list. The loaded list is part of the saved view. Importing a new
   trip and managing datasets (rebuild, relabel, delete, cold start) happen there.
3. **Selection actions sit on the frame** of every panel of the context, not in one
   panel's toolbar.
4. **Tools are not settings.** Folding a panel's settings never hides a tool (the map's
   Draw area).
5. **There is one layout.** The earlier layout and the switch between the two are removed,
   so there is one set of tours, journeys and documents to keep true.

A **Track stack** panel type is added: several parameters on one shared time axis
(renamed **Timeline** by decision record 0010).

## Consequences

- No contract change: the browser reads the existing catalogue. The saved view gains an
  optional `loaded` list; older saved views and presets still open (a dataset a context
  shows counts as loaded).
- A saved view or user preset that held a Datasets panel opens without it.
- The rail takes about 290 px of width (it narrows to a strip); two contexts no longer
  cost a second time bar. A narrowed rail hides the filter chips.
- The status footer still repeats the first context's dataset and window (FR-50 is
  unchanged). With several contexts that is partial; left for a later decision.
- The track stack's "data present" lane is drawn from gaps in the returned rows, so it
  cannot tell rows a filter excluded from rows never recorded.
- The layout has been reviewed by the owner on the mock with synthetic trips, not yet by
  analysts; the shipped presets remain provisional until the analyst walkthrough.

## Alternatives not taken

- **Task workspaces:** clearer for the three repeated tasks, but fixes what a screen can
  hold; presets already give task screens without removing the dock.
- **Timeline spine:** strongest for time-ordered work, weak for scatter and statistics;
  kept as the Track stack panel.
- **Keeping both layouts behind a switch:** doubles the tours, journeys and documents.
