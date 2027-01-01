# Panels

The analyst works in dockable *panels*, each bound to one context
([workspace](../workspace/README.md)). This slice covers what every panel shares (data
reading, resolution, gaps, selection, colour, export) and what each panel type does.
Filtering is in the [filter builder](../filter-builder/README.md); statistics algorithms
are in [enrichments](../enrichments/README.md).

Traces to FR-13, FR-14, FR-28, FR-29, FR-31 to FR-37, FR-40, FR-42 to FR-46, FR-55, FR-56.

```mermaid
flowchart LR
  subgraph Context
    W[window + filter + selection]
  end
  W --> DL[Data layer: one query per context]
  DL --> P6[Timeline]
  DL --> P1[Scatter plot]
  DL --> P2[Map]
  DL --> P3[Table]
  DL --> P4[Statistics]
  DL --> P5[Sliders]
  P1 & P2 & P3 -->|select| W
```

## Shared behaviour

- **PAN-01 [Required]** Panel types, in this order in the "add panel" list: Timeline,
  Scatter plot, Map, Data table, Annotations, Sliders, Statistics. Any number of each may be
  open. Every panel binds to a context and can be moved to another context. A panel with
  no dataset in its context says "Choose a dataset for this context: use Load data in the
  Contexts panel." The catalogue of datasets is not a panel (PAN-18).
- **PAN-02 [Required]** A panel declares the parameters it needs; the data layer fetches
  the union for each context in one query (WSP-08). Raw rows carry a parameter under its
  name; an overview level carries `<name>_mean`, `_min`, `_max` (continuous),
  `<name>_cmean`, `_cspread` (circular, shown as mean ± spread) or `<name>_mode`
  (categorical) (LVL-04 to LVL-06). Panels read whichever is present.
- **PAN-03 [Required]** Every data panel states its resolution: "Raw rows" or "<n>
  s|min|h overview (mean, min–max)" (hours when the bucket is at least 3600 s, minutes
  when at least 60 s), and shows a separate warning when a filter ran on
  summaries and may include extra rows (FB-22, FR-32).
- **PAN-04 [Required]** Filter results are a mask: excluded rows are not drawn, and no
  line joins across excluded data or a gap.
- **PAN-05 [Required]** Gaps: the *typical step* of a time column is the median of the
  steps between rows (sampling at most about 2 000 steps at an even stride, never below
  10⁻⁶ s, 1 for fewer than two rows). A step longer than 1.5 typical steps starts a new
  *contiguous run*. Lines and rolling statistics never cross a run boundary.
- **PAN-06 [Required]** Linked selection: dragging a time range on a timeline, lassoing
  points on a scatter, drawing an area on the map or clicking a table row sets the
  context's selection (a time range, an area, or both, with the panel that made it);
  every panel of the context shows it. Selection changes are not undoable.
- **PAN-07 [Required]** Replay display (FR-42): in "whole window + cursor" mode a panel
  draws the whole window and marks the cursor; in "up to cursor" mode it draws only rows
  up to the cursor. No cursor is shown before replay has started (position 0, not
  playing).
- **PAN-08 [Required]** Colour scales read on both themes and are colour-blind safe:
  continuous values use viridis, interpolated linearly in RGB between ten stops
  (`#440154 #482878 #3e4989 #31688e #26828e #1f9e89 #35b779 #6ece58 #b5de2b #fde725`)
  with t clamped to [0, 1] and each channel rounded half up; missing is `#888888`.
  Categories and clusters cycle through Okabe-Ito (`#E69F00 #56B4E9 #009E73 #F0E442
  #0072B2 #D55E00 #CC79A7 #999999`).
- **PAN-09 [Incidental]** Display formats: durations under 120 s as "<n> s", under
  7 200 s as "<n> min", under 2 days as "<n.n> h", else "<n.n> days"; numbers to 5
  significant figures with trailing zeros dropped, in exponent form with 2 decimals when
  |x| ≥ 10⁶ or 0 < |x| < 10⁻³, "—" when missing. Times show as `YYYY-MM-DD HH:MM:SS`
  in the zone in force (UTC by default). A local time is followed by a space and the
  offset from UTC in force at that instant, as `+HH:MM` or `-HH:MM`, so the two sides of
  a clock change differ; a UTC time has no suffix. The tick labels of a time axis show
  the time of day alone.
- **PAN-10 [Required]** Every panel can be saved as a PNG image with the status footer
  burned in (FR-55), and has its own short tour from its help button (WSP-12).
- **PAN-11 [Required]** Parameter pickers never offer `pack`; packs are chosen with the
  panel's pack selector. Parameter pickers are searchable pop-ups, grouped into measured
  and derived (derived ones labelled with model and version), with the eight most
  recently used parameters first. Labels read "<title> [<unit>]".

## Panel types

- **PAN-12 [Required]** **Map**: settings (PAN-21) with projection (Web
  Mercator, equirectangular, polar stereographic north and south) and overlays (track,
  graticule, annotations, climatology heatmap of temperature or salinity, off by
  default). The projection defaults to polar north when the trip's latitude is above
  75°, polar south below −75°, otherwise Web Mercator. Basemap land and coastline
  (REF-11). The track can be coloured by a parameter, breaks at gaps, and draws with
  hardware acceleration where available, falling back to plain drawing. The climatology
  heatmap draws one polygon per cell of the answer that has a value, over the trip's box
  widened by three degrees, for the month of the window's start; a cell reaches half
  the grid's spacing either side of its centre (one degree across when the answer has a
  single cell on both axes). Where the climatology has depth levels
  ([reference data](../reference-data/README.md), REF-21) a depth chooser lists them,
  shallowest first, each as "at N m"; the heatmap draws the level chosen, by default the
  shallowest, and the shallowest again if the climatology in use does not have the
  level chosen. Every level is coloured on one scale, from the smallest to the largest
  value of all the levels over the box, so that one level can be told from another by
  its colours: the box is asked for once with no depth, and choosing a level asks
  nothing more. The legend shows that scale, names the level, and gives the smallest and
  largest value of the level drawn, or says that it has no values there. If every level
  at once is refused, the level chosen is asked for alone and coloured on its own
  smallest and largest. Where the climatology has no levels, there is no chooser and no
  depth is asked for. Drawing an area selects it; the replay cursor
  is a ring at the cursor position. Every pack rides on the same vehicle, so the map
  draws one pack's rows: a pack chooser (shown when the trip has more than one pack)
  picks it, the first in id order by default.
- **PAN-13 [Required]** **Scatter plot**: one numeric parameter against another (x, y,
  optional z). It never plots against time; that is the Timeline (PAN-19). Points can be
  coloured by z or by k-means cluster (ENR-07, default k = 3, centroids saved). A **pack
  selector** (tick boxes, shown when the trip has more than one pack) chooses the packs
  drawn, all by default, and at least one; **colour by pack** is offered in place of a
  single colour when the trip has more than one pack.
  Plotting one pack against another needs a multi-pack model's outputs. Settings live in
  the view, so undo and presets carry them.
- **PAN-14 [Required]** **Data table**: time, pack (when the trip has packs) and
  position always, a pack selector as on the timeline, plus chosen
  parameters, values exactly as stored; rows in the selection highlighted; the cursor
  row marked; clicking a row selects its time. It scrolls smoothly through 200 000 rows
  and states the row or bucket count.
- **PAN-15 [Required]** **Annotations**: a Gantt of time-ranged annotations over the
  window, one row per first tag ("untagged" if none) or per model ("model: <name>"); a
  list including annotations with only an area (such an annotation has no bar in the
  Gantt, whatever else its row holds); a text filter over tags, model and note;
  create from the current selection with a note and tags (picked from existing tags or
  new, matched ignoring case as the analyst types); edit and delete manual ones (delete
  asks first and cannot be undone, FR-38); model annotations read-only; tag rename (one
  tag picked) or merge (several); export of the trip's annotations as CSV or GeoJSON
  (ANN-09). Clicking an annotation selects its time and area.
- **PAN-16 [Required]** **Sliders**: a tall, narrow panel of vertical range sliders side
  by side, widening as sliders are added; each has a numeric parameter, a histogram of
  the window's values (unfiltered, 30 equal bins between the finite minimum and maximum,
  the maximum in the last bin, a range of 1 if all values are equal, missing values
  counted apart) and a remove button. A slider's range makes one filter chip for its
  context: `between` with both handles set, `>=` or `<=` with one, none with neither;
  dragging updates that chip in place. Sliders combine with AND.
- **PAN-17 [Required]** **Statistics**: one enrichment at a time (descriptive, rolling
  mean with a window of 600 s by default, regression, correlation matrix, k-means with
  k = 3 by default) over chosen parameters of the context's data in view, for one chosen
  pack (the first in id order by default; mixing packs would count each moment once per
  pack), recomputed when the view changes; settings saved, results not; "n of N points" when down-sampled.
- **PAN-18 [Required]** **Datasets browser**: a page over the dock, not a panel, opened
  and closed with a large "Load data" control at the top of the contexts rail (WSP-18).
  It lists every dataset in the catalogue with its label, span, size, a text search and
  a choice of all, loaded, not loaded, stale or needing attention. Each row shows two
  states: *loaded* or *not loaded* in this session (WSP-01), and its build state
  (current, stale, partial, building, failed, deleted with annotations kept, sources
  missing) with any running job. Only a dataset that is ready or partial can be loaded.
  Choosing a row shows its details (packs and their
  spans, source files, rows set aside, run variants, versions, and each model with its
  version and the first 12 characters of its code hash) and the management
  actions: relabel, delete (asks first), rebuild now (or later, for a stale dataset),
  keep or discard a build awaiting a choice, start and delete cold-start variants. The
  page also starts the import of a new trip: its folder picker opens on the most
  recently used folder (the first configured data folder if none), and a path typed or
  pasted into it is sent without the white space round it and without one pair of double
  quotes round it; the label it suggests is the folder's own name, whichever way the
  path's separators lean. Loading a dataset adds it to the loaded
  list; the first dataset loaded while the first context has none also opens in that
  context (WSP-03). A dataset shown by a context cannot be unloaded.
- **PAN-19 [Required]** **Timeline**: everything plotted against time. One or more
  numeric parameters, each drawn as its own lane with its own y-axis, stacked on one
  shared time axis that spans the context's window; one pointer position and one replay
  cursor cross every lane, and dragging on any lane selects a time range (PAN-06). A
  **pack selector** (tick boxes, shown when the trip has more than one pack) chooses the
  packs drawn, all by default, and at least one; each pack is a line in its pack colour
  (PAN-20) in every lane, and each pack's line breaks only at that pack's own gaps.
  **Colour by Z**: in place of pack colours, every line in every lane can take, along
  its length, the colour of one chosen numeric parameter's value at that time (PAN-08),
  on a single scale spanning that parameter's finite minimum to maximum over the packs
  drawn; a colour bar names the parameter and the two ends of the scale. The colour is
  sampled from at most 256 readings per pack, evenly spaced through its rows, and blends
  between them **[Incidental]**; a missing value is the "missing" grey. While colour
  shows Z, packs after the first are told apart by dashes and error bands are grey.
  Lanes of overview levels show error bars as a shaded band (min to max, or mean ±
  spread for circular) unless turned off. A lane's y-axis range, once set, is kept when
  the resolution changes (FR-31) until "fit y" clears every lane's range. Beside each
  lane are the parameter's label and each drawn pack's value under the pointer. In "up
  to cursor" replay mode (PAN-07) nothing after the cursor shows. The saved image
  (PAN-10) holds every parameter lane, each under its label, stacked as on screen. Settings live in the
  view, so undo and presets carry them. Two thin lanes above the parameters show where
  rows are present after the context's filters, and where the trip's time-ranged
  annotations lie. The
  presence lane is drawn from gaps between the returned rows (PAN-05), so it does not
  tell rows a filter excluded from rows never recorded **[Incidental]**.
- **PAN-22 [Required]** Older saved views. A saved view or preset made before the
  Timeline existed may hold a "track stack" panel, or a "plot" panel set to time series.
  Each opens as a Timeline with the same parameters as its lanes, the same packs and the
  same error-bar choice, and takes the Timeline's name. A plot that was a scatter opens
  as a Scatter plot. Nothing is rewritten until the analyst changes the panel.
- **PAN-23 [Required]** A panel that fails. If a panel fails while drawing, only that
  panel is affected. Its frame, with its context name and its buttons, stays; in place of
  its content the frame says that the panel (by its name) could not be drawn, that the
  other panels are not affected, and the reason given by the failure, and offers "Try
  again", which draws the panel afresh. Every other panel, the filter bar and the time
  bar carry on working. Wording **[Incidental]**.
- **PAN-20 [Required]** Frames. Every panel is framed in its context's colour and names
  the context in its header. Context colour is never used for a line, a point or a
  track; colour inside a panel belongs to the data. Packs are coloured in id order from
  `#2fc4ad #b98cf5 #a8c937 #f2708f #9aa3ad`, cycling **[Incidental]**: none is a
  context colour (WSP-01). The map's track is drawn in its pack's colour unless coloured
  by a parameter.
- **PAN-21 [Required]** Header and settings. A panel header is one row: title, context,
  resolution, selection actions, a settings control, help, save as image, close. On the
  timeline, scatter plot, map, statistics and data table the panel's settings are hidden
  until the settings control is pressed; opening a panel's tour opens them. Tools are
  not settings and stay visible: the map's "Draw area". While the context has a
  selection, every panel of that context shows on its frame what is selected (the length
  of a time range, or "Area selected") with zoom to it (time ranges only), annotate it,
  and clear it.

## Fixtures

| File | Operation |
|---|---|
| [histogram.json](fixtures/histogram.json) | `histogram(values, bins)` |
| [slider-expression.json](fixtures/slider-expression.json) | `sliderExpression(parameter, lo, hi)` |
| [contiguous-runs.json](fixtures/contiguous-runs.json) | `contiguousRuns(time, step)` |
| [typical-step.json](fixtures/typical-step.json) | `typicalStep(time)` |
| [viridis.json](fixtures/viridis.json), [categorical.json](fixtures/categorical.json) | `viridis(t)`, `categoricalColour(i)` |
| [auto-projection.json](fixtures/auto-projection.json) | `autoProjection(lat)` |
| [resolution-label.json](fixtures/resolution-label.json) | `resolutionLabel(collection, bucketSeconds)` |
| [format-duration.json](fixtures/format-duration.json), [format-number.json](fixtures/format-number.json) | `formatDuration(seconds)`, `formatNumber(x)` |
