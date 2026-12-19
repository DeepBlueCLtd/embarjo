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
  DL --> P1[Plot]
  DL --> P2[Map]
  DL --> P3[Table]
  DL --> P4[Statistics]
  DL --> P5[Sliders]
  P1 & P2 & P3 -->|select| W
```

## Shared behaviour

- **PAN-01 [Required]** Panel types, in this order in the "add panel" list: Datasets,
  Plot, Map, Data table, Annotations, Sliders, Statistics. Any number of each may be
  open. Every panel except Datasets binds to a context, shown by the context's colour
  badge, and can be moved to another context. A panel with no dataset in its context
  says "Open a trip in this context from the Datasets panel."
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
- **PAN-06 [Required]** Linked selection: dragging a time range on a plot, lassoing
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
  in the zone in force (UTC by default).
- **PAN-10 [Required]** Every panel can be saved as a PNG image with the status footer
  burned in (FR-55), and has its own short tour from its help button (WSP-12).
- **PAN-11 [Required]** Parameter pickers never offer `pack`; packs are chosen with the
  panel's pack selector. Parameter pickers are searchable pop-ups, grouped into measured
  and derived (derived ones labelled with model and version), with the eight most
  recently used parameters first. Labels read "<title> [<unit>]".

## Panel types

- **PAN-12 [Required]** **Map**: a small always-visible toolbar with projection (Web
  Mercator, equirectangular, polar stereographic north and south) and overlays (track,
  graticule, annotations, climatology heatmap of temperature or salinity, off by
  default). The projection defaults to polar north when the trip's latitude is above
  75°, polar south below −75°, otherwise Web Mercator. Basemap land and coastline
  (REF-11). The track can be coloured by a parameter, breaks at gaps, and draws with
  hardware acceleration where available, falling back to plain drawing. The climatology
  heatmap draws one polygon per 1° cell. Drawing an area selects it; the replay cursor
  is a ring at the cursor position. Every pack rides on the same vehicle, so the map
  draws one pack's rows: a pack chooser (shown when the trip has more than one pack)
  picks it, the first in id order by default.
- **PAN-13 [Required]** **Plot**: a time series (one or more y parameters) or a scatter
  (x, y, optional z). Time series of overview levels show error bars (min to max, or
  mean ± spread for circular) unless turned off. A scatter can be coloured by z or by
  k-means cluster (ENR-07, default k = 3, centroids saved). The y-axis range, once set,
  is kept when the resolution changes (FR-31). A **pack selector** (tick boxes, shown
  when the trip has more than one pack) chooses the packs drawn, all by default, and at
  least one; **colour by pack** is the default when more than one pack is drawn (a time
  series then tells parameters apart by line style; a scatter offers colour by pack in
  place of a single colour). Each pack's line breaks only at that pack's own gaps.
  Plotting one pack against another needs a multi-pack model's outputs. Settings live in
  the view, so undo and presets carry them.
- **PAN-14 [Required]** **Data table**: time, pack (when the trip has packs) and
  position always, a pack selector as on the plot, plus chosen
  parameters, values exactly as stored; rows in the selection highlighted; the cursor
  row marked; clicking a row selects its time. It scrolls smoothly through 200 000 rows
  and states the row or bucket count.
- **PAN-15 [Required]** **Annotations**: a Gantt of time-ranged annotations over the
  window, one row per first tag ("untagged" if none) or per model ("model: <name>"); a
  list including annotations with only an area; a text filter over tags, model and note;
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
- **PAN-18 [Required]** **Datasets**: the catalogue with each trip's label, span,
  status, stale flag and running job; actions open (in a context, with the whole trip as
  the window), import, relabel, delete (asks first), rebuild now (or later, for a stale
  dataset), keep or discard a build awaiting a choice, start and delete cold-start
  variants, and open a variant in a context.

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
