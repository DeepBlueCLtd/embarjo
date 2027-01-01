# Workspace

The analyst's workspace in the browser: the screen's layout, *contexts* (what data a
group of panels shows), the time window, replay, the dockable layout, undo, presets, saved queries,
data-of-interest records, copy state, browser persistence, shortcuts, tours and the
status footer. Everything here is held in the browser; the server is only read. Panels
are in [panels](../panels/README.md); filters in the
[filter builder](../filter-builder/README.md).

Traces to FR-15, FR-29, FR-30, FR-38 to FR-42, FR-48 to FR-51, FR-53, FR-54, FR-59, FR-61, AR-06, AR-08.

```mermaid
flowchart TB
  subgraph View[View: undoable, saved, copyable]
    C[Contexts: dataset, variant, window, parent + offset, selection, exact filter]
    F[Filter chips]
    S[Sliders]
    L[Layout + panel settings]
    R[Replay: position, speed, mode]
    D[Data of interest]
  end
  subgraph Session[Session: from the server, not undone]
    K[Catalogue] --- Q[Queryables] --- ST[System status] --- J[Jobs] --- A[Attention items]
  end
  View --> P[Presets]
  View --> CS[Copy state]
  View --> IDB[(Browser storage)]
```

## Contexts and the time window

- **WSP-01 [Required]** The view holds one or more contexts, each with `id`, `name`,
  `colour`, `dataset`, `variant` (a cold-start variant or null), `window` (`[start,
  end]` epoch seconds, or null), `parent` and `offset`, `selection` (PAN-06) and
  `exactFilter` (use exact filtering where offered, default on, FB rules). A new context
  is named "Context A", "Context B", … by its position and coloured in turn from
  `#4e9af1 #f1a34e #5cc46b #d65db1 #e0d04f #5fd4d4` **[Incidental]**. A fresh workspace
  has one context and no filters. The view also holds `loaded`, the list of dataset ids
  loaded for analysis (PAN-18); a view saved without it reads as an empty list. The
  datasets offered in a context's dataset list are the loaded ones plus any a context
  already shows.
- **WSP-02 [Required]** A context is *absolute* (its own window) or *relative*: its
  parent must be absolute, and its window is the parent's shifted by `offset` seconds.
  A relative context has no window while its parent has none.
- **WSP-03 [Required]** Opening a dataset in a context sets its dataset, clears its
  variant and selection, sets the window to the whole trip and resets the replay
  position to 0.
- **WSP-04 [Required]** Each absolute context sets its own window: on its lane of the
  time strip (WSP-18) by dragging the range (its length is kept and it stops at the ends of
  the trip) or its ends, dragging a new range (at least 60 s), or turning the wheel
  (WSP-20); on its card by typing
  start or end times (UTC unless a zone is given), buttons that halve or double it or
  take the whole trip, and picking a data-of-interest record. A relative context's
  window cannot be edited (WSP-02). The window is kept inside the trip's span and at
  least 60 s long. A lane shows the trip's data coverage and annotations, optionally
  one parameter. A drag is one undo step.
- **WSP-21 [Required]** When an analyst changes a context's window (drag, wheel, typed
  times, zoom buttons, whole trip, a data-of-interest record), the current time keeps
  its place on the trip: the replay position becomes the old current time measured from
  the new window's start. If the new window leaves the current time outside, it moves
  to the nearer end of the new window. This change to the position is not an undo step,
  and undoing the window change does not move the current time back **[Incidental]**.
- **WSP-20 [Required]** The wheel belongs to time, wherever the pointer is in the app.
  The larger of its two axes counts. A plain turn pans a window by a tenth of its
  length, later for a turn down or to the right, its length kept and held inside the
  trip. With Ctrl or Cmd held it zooms ×1.25 (down) or ×0.8 (up), about the pointer when
  over a lane and about the window's middle elsewhere. With Shift held it moves the
  current time (WSP-05) by a fiftieth of the window's length, held inside the window,
  and the window does not move. The window moved is that of the context whose lane or
  panel is under the pointer, otherwise the first context's; for a relative context,
  its parent's. The page itself neither scrolls nor zooms. Kept for themselves, so the
  wheel does none of this over them: the map (which zooms), dialogs and pop-ups, the
  Datasets browser (choosing data is not about time), and any list or pane with more
  content than fits (which scrolls).
- **WSP-19 [Required]** A lane marks the current time (WSP-05) with a line and a small
  grip. A press within six pixels of it, once replay has left the window's start, drags
  the current time: the replay position follows the pointer, held inside the window,
  and the window does not move. This takes precedence over the window's ends and body.
  While replay is at the window's start the marker lies on the start edge and a press
  there moves the edge. On a relative context's lane, whose window cannot be edited,
  only the current time can be dragged. Dragging the current time is not undoable. The
  pointer's shape shows what a press would grab.

## Replay

- **WSP-05 [Required]** One master clock: `position` is elapsed seconds since each
  context's window start, the same for every context (FR-41). Playing advances it by
  elapsed real time × `speed` (1, 10, 60, 300 or 1 800 times real time; default 60) and
  stops at the length of the shortest context window. Stepping moves it by `speed`
  seconds (not below 0); "rewind" sets it to 0. Display mode is "whole window + cursor"
  (default) or "up to cursor" (PAN-07). Replay reads stored results only; it never runs
  models. Replay changes are not undoable.
- **WSP-06 [Required]** Next and previous annotation: moves the position to the start of
  the nearest annotation of the first context's dataset that starts inside the window
  and more than 0.5 s after (or before) the cursor. Nothing happens when there is none.

## Layout and data

- **WSP-07 [Required]** Panels dock in a layout the analyst rearranges (tabs, splits);
  the layout is part of the view. Its serialised form belongs to the docking component
  and is opaque to everything else **[Incidental]**.
- **WSP-08 [Required]** The data layer is the only part that queries observations. For
  each context it asks for the union of the parameters its panels need, for the
  context's effective window, choosing raw rows or an overview level by LVL-08, with the
  context's filter (the AND of its enabled chips) and exact filtering when the context
  asks for it and the window is at most the exact-filter limit (31 days). Queries go one at
  a time, in context order; a result that went out of date while loading is discarded
  and the query repeated. A failed query shows an error notice; a query that is tried
  again and fails the same way does not repeat the notice.

## Undo and notices

- **WSP-09 [Required]** Undo and redo cover the view (filters, sliders, layout, panel
  settings, contexts, windows), at most 100 steps. A new undoable change clears redo.
  Some view changes are not undoable: replay, selection, intermediate drag positions.
  Server changes (annotations, datasets) are never undone; deleting asks first.
- **WSP-10 [Required]** Every client error shows a visible notice with a short message
  the analyst can copy, and is also written to the browser console; at most five
  notices show at once. Nothing takes over the screen.

## Copy state, presets and persistence

- **WSP-11 [Required]** Copy state puts on the clipboard `embarjo-state:1:` followed by
  the base64 of the view's UTF-8 JSON. Restoring trims white space, refuses text without
  the prefix ("not a copied state string") or a view without a contexts list ("damaged"),
  replaces the view and layout, and names any datasets this installation lacks; text
  that is refused changes nothing. Preferences (theme, time zone) are not part of the
  state. Dataset
  ids derive from file hashes (CAT-04), so a state string works on another installation
  holding the same trips.
- **WSP-12 [Required]** Presets bundle layout, panel settings, parameters, filters and
  contexts. Shipped presets are read-only recipes (panels with their context, settings
  and placement right of, below or within the previous one; the number of contexts; for
  two, whether the second is relative to the first by one hour). Applying one keeps
  existing contexts up to that number, clears filters and sliders, builds the panels and
  opens the chosen dataset (or the first context's, or the first ready one). Analysts
  "save as" their own presets, which hold a full copy of the view. The shipped presets
  are **[Incidental]** (provisional until analysts review them): trip overview
  (temperature timeline, map), front survey, climatology comparison, compare two
  windows.
- **WSP-13 [Required]** A saved query is a named copy of one context's filter chips;
  loading it into a context replaces that context's chips. A data-of-interest record is
  `{id, label, dataset, window}`.
- **WSP-14 [Required]** Browser persistence: presets, saved queries and data-of-interest
  records are kept in the browser's database; the view and preferences (theme, time
  zone) survive a reload. "Export all" writes `{kind: "embarjo-browser-data", version,
  exported, presets, savedQueries, dataOfInterest, prefs, tours}` to a file; importing
  refuses another `kind` or a newer `version`, then adds or replaces items by id. A
  reset request in the app's address (from the launcher's rollback, [operations](../operations/README.md)) deletes
  the browser database before anything opens it.

- **WSP-22 [Required]** A kept view can name parameters its data no longer has: names
  change between versions of the system, and a model can be withdrawn. Whenever a kept
  view is opened (the view restored on starting the app, an analyst's own preset, a saved
  query loaded into a context, a restored state string), each context whose dataset's
  parameters are known (the names its queryables declare, including time, geometry and
  pack) is checked, and what names a parameter outside that set is removed:
  a filter chip whose expression refers to one anywhere (the whole chip), a slider on
  one together with its chip, and each such parameter chosen in a panel showing that
  context or as the context's time-strip overview (the panel stays, with its other
  choices; a kept axis range goes with its lane, and saved cluster centres are cleared
  when the parameters they were computed over change). A context whose dataset's
  parameters are not known (no such dataset, not yet built, server unreachable) is left
  as it is. When anything was removed, one information notice says so in one sentence:
  the number of filters, sliders and panel choices, in that order and leaving out a zero
  count, and the missing names in alphabetical order, for example "Removed 2 filters and 1 panel
  choice that used names this data no longer has: a, b" ("a name" for one name). The
  exact wording is **[Incidental]**. On starting the app the removal is not an undo
  step and the tidied view is the one kept; elsewhere it is part of the step that opened
  the view. Stored presets and saved queries are not rewritten.

## Shortcuts, tours and the footer

- **WSP-15 [Required]** Keyboard shortcuts, ignored while typing in a field: Space
  play/pause; ← → step the cursor; N / Shift+N next or previous annotation; Ctrl+Z undo;
  Ctrl+Y or Ctrl+Shift+Z redo; F add a filter; I import a trip; S status panel; ? guide
  and shortcuts; T app tour. Cmd counts as Ctrl. The in-app help lists them.
- **WSP-16 [Required]** Tours: a tour is a list of steps, each pointing at a named
  element with a title and body; they do not depend on live data. The app tour starts
  by itself the first time; when the catalogue is empty its second step is "Load data",
  where a first trip is imported. It can be restarted from the app menu. A tour's card
  is always wholly on screen. Each panel has its own tour. Finished tours are remembered
  in the browser. A test fails if a panel has no tour or a step points at nothing.
- **WSP-17 [Required]** The status footer always shows the app version, the first
  context's dataset label, window, context name, preset name and time zone. It changes
  colour while there are attention items: a dataset newly ready after a first build, a
  failed import, a build awaiting keep or discard (shown until resolved), and any job
  this client started that ended as failed. The client follows each job it starts until
  it ends, and reports a failure with the process, the dataset label and the reason the
  backend gave; this is the only sign of a build that is refused before it starts (for
  example a model changed since registration), because such a build leaves its dataset
  unchanged. Where the same failed import is also seen in the catalogue, only the item
  that carries the reason is kept. It opens the
  status panel (server up, running job and progress, queued jobs, recent model failures,
  disk space, missing paths). The catalogue and status are refreshed every 4 s, every
  0.7 s while a job runs or is queued, and soon after starting a job.

## Screen layout

```mermaid
flowchart TB
  top["Top bar: app and session"]
  subgraph middle[" "]
    direction LR
    rail["Contexts rail: Load data, one card per context"]
    dock["Dock of panels, or the Datasets browser over it"]
  end
  strip["Time strip: a lane per context, replay once"]
  footer["Status footer"]
  top --> middle --> strip --> footer
```

- **WSP-18 [Required]** The screen gives each scope one place. The **top bar** holds
  what belongs to the session and the app: the layout (preset) menu, undo and redo, add
  panel, annotations (a drawer beside the dock), status, and one menu with time zone,
  theme, the app tour, guide and shortcuts, copy state, export and import of browser
  data. The **contexts rail** at the left starts with "Load data" (PAN-18) and holds one
  card per context, in the context's colour: dataset (loaded ones only), run variant,
  window start and end, zoom and whole-trip buttons, data of interest, that context's
  filter chips with "add filter", and its range sliders (PAN-16) on request; below the
  cards, add a context, add a context relative to the first, and saved queries. The
  rail can be narrowed to a strip of context letters **[Incidental]**. The **time
  strip** along the bottom has one lane per context (WSP-04) and the replay controls
  once (WSP-05). The **status footer** is last (WSP-17). The dock of panels fills the
  rest. There is one layout only. The screen is the size of the window and never
  scrolls as a whole, whatever its parts hold: a part with more than fits (the rail,
  the time strip, a list or pane of the Datasets browser) scrolls in its own box, so
  every part's controls stay reachable without scrolling the screen. The screen is as
  tall as the visible part of the window (where a browser's own bars come and go, the
  height with them showing), so the time strip and the status footer are always in
  view; when height is short the dock and the rail give way first, and a time strip
  taller than about a third of the screen scrolls its lanes **[Incidental]**.

## Fixtures

| File | Operation |
|---|---|
| [effective-window.json](fixtures/effective-window.json) | `effectiveWindow(contexts, context)` |
| [context-defaults.json](fixtures/context-defaults.json) | `contextDefaults(index)` |
| [undo.json](fixtures/undo.json) | `undoRedo(steps)` |
| [state-string.json](fixtures/state-string.json), [state-string-read.json](fixtures/state-string-read.json) | `encodeState(view)`, `decodeState(text)` (errors `NotAStateString`, `DamagedStateString`) |
| [next-annotation.json](fixtures/next-annotation.json) | `nextAnnotation(windowStart, position, starts, direction)` |
| [out-of-date.json](fixtures/out-of-date.json) | `dropOutOfDate(contexts, filters, sliders, parameters)`: the ids kept and the notice |
