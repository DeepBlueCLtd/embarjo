# Analyst guide

One source for the project site and the app's built-in help (delivery plan D-04). The
guided tours teach the screen; this guide explains the work.

## Importing a trip

- Choose **Load data** at the top of the Contexts panel, then **Import a new trip…** (or press I). The picker is drawn by the app and lists folders on this PC; you can also paste a folder path copied from Explorer. It opens on the folder you used last.
- The **trip preview** lists each sensor's files in order, their time spans and an estimated number of rows, gaps and overlaps in time between files, the estimated size and the free disk space, with a warning if less than 2 GB would be left. The preview is a quick look at the start and end of each file, so it is fast for long trips; rows that cannot be used (quarantined) and exact repeats are found during the import and listed in the import summary. Quarantined rows never stop an import. A folder with files from more than two sensors, or with two columns that would get the same parameter name, is refused with a message saying what to fix. Accented letters in column names become plain letters (`Température` → `temperature`). Nothing is imported until you confirm.
- Give the trip a **label**. File names do not identify a trip; the folder and the label do.
- If the same files were imported before, choose **Open existing** or **Rebuild** instead of creating a duplicate.
- The import runs in the background. The footer changes colour when the new dataset is ready; click it for the import summary, including any quarantined rows, and to open the dataset with a preset.

## Contexts, windows and replay

- A **context** holds a dataset, a time window, filters, a selection and a run variant. Each context has a card in the **Contexts** panel at the left, holding all of these. Each panel follows one context, shown by a frame in the context's colour; colours inside a panel belong to the data, never to the context. A **relative** context follows an absolute one with a time offset, to compare two stretches.
- **Time is the window, not a filter.** Each context has a lane on the time strip along the bottom: drag the window there or drag its edges; the mouse wheel pans the window, Ctrl+wheel zooms it and Shift+wheel moves the current time. The wheel does this wherever the pointer is, acting on the context of the panel under it, except over the map (which zooms), over the Datasets browser and over lists that scroll. Drag the red current-time marker to move the current time inside the window. When you move or shrink the window the current time stays where it is on the trip; if that would leave it outside the window, it moves to the nearer end. On the context's card, type start and end times, zoom, take the whole trip, or choose a saved data-of-interest record.
- A **Timeline** panel plots parameters against time, one lane each on a shared time axis, with the value under the pointer beside each lane. **Colour by Z** colours every lane's line by a third parameter on one scale, for example depth. A **Scatter plot** plots one parameter against another. Use the Timeline for anything against time.
- Long windows are shown as **overview levels** (10 s, 1 min, 10 min, 1 h summaries); each panel states its resolution.
- **Replay** sits once on the time strip, because one clock drives every context. It runs inside the window from stored results. Panels show either the whole window with a cursor, or data up to the cursor.

## Filters

- The current query is the **filter chips** on each context's card. Each chip shows its filter as parts: parameter, operator, value, and AND, OR or NOT between them.
- Choose **+ Filter** (or press F) to build a filter in the **Filter Builder** popup: pick the context, add conditions, choose whether all or any must match, and tick NOT to exclude the matches.
- In the popup the filter is a line of chips too. Tap a condition chip to edit it in the card below. For mixed logic such as *depth > 100 AND (speed < 1 OR sensor = Sonar)*, choose **+ Group**: a group has its own *all* or *any* and NOT, and shows as one bracketed chip. Tap a group chip to open it; the path above the chips leads back. Groups can hold groups.
- On a chip, the pencil (or a double-click) reopens it in the Filter Builder, × removes it, and the tick box switches it off. Slider chips are adjusted with **Range sliders** on the context's card, or in a Sliders panel.
- Filtered data is a **mask**: lines never join across excluded data.
- A condition never matches rows where its parameter is missing, even under NOT. To include them, add an **is empty** condition and choose *any*. Text parameters offer equals and lists, not less than or greater than.
- On overview levels a filter keeps whole summary buckets, so it may include extra rows; the panel shows a warning. Short spikes are never missed, because each bucket keeps its minimum and maximum. For windows up to 31 days the app filters exact rows instead.
- The **parameter slider panel** gives quick range filters with a histogram per parameter. Sliders combine with AND; use the Filter Builder for OR and other logic.

## Annotations

- Select a time range on a timeline or the time strip, or draw an area on the map, then **Annotate**. Add a note and one or more tags.
- Tags match as you type, ignoring case. Rename or merge tags from the annotations panel.
- Model annotations come from the scientists' models; they show the model and version and cannot be edited. If you disagree, add your own.
- Export annotations as CSV or GeoJSON from the annotations panel.

## Datasets, rebuilds and models

- **Load data** opens the **Datasets browser**. It lists every trip with two states: whether it is **loaded** for this session, and its build state (current, partial, stale, building, failed, or deleted with annotations retained). Only loaded datasets appear in a context's dataset list; **Load** adds one, and the first one loaded opens in Context A. Choose a row for its details and to rebuild, relabel or delete it.
- On the **Map**, Settings offers a climatology overlay (temperature or salinity) for the month at the start of the window. If the climatology has depth levels (the synthetic one does), a second list beside it chooses the depth drawn; it starts at the shallowest. Every depth is coloured on the same scale, so colours can be compared between depths; the legend gives the scale and, in brackets, the values at the depth drawn.
- A **stale** dataset was built with a superseded model, climatology, mapping or format. It stays viewable; you choose **Rebuild now** or later. Nothing is rebuilt silently.
- If a model fails during a build, you choose to **keep** the partial build or **discard** it.
- A **cold start** reruns the models from a chosen time with their state reset, stored as a run variant you can select per context.
- Models are added by scientists from the command line, never from this app.

## Saving your work

- The app opens with no panels. Its start screen offers every panel type and the stored layouts; **Add panel** in the top bar adds any panel later. A panel's settings are behind its **⚙ Settings** button; when something is selected, **Zoom** and **Annotate…** appear on the frame of every panel of that context.
- **Presets** (stored layouts) bundle layout, panels, parameters, filters and contexts. Four are shipped (marked provisional until the analyst walkthrough); use **Save as** for your own.
- Presets, layouts, saved queries and data-of-interest records live in this browser. Before backing up the user data folder, use **Export all / import browser data** in the **⋯** menu.
- A kept view (the last session, your own preset, a saved query, a copied state) can be older than the data: a parameter may have been renamed or withdrawn since. When such a view is opened, the filters, sliders and panel choices that used a missing name are removed, and one message says how many and which names. The rest of the view is kept.
- **Copy state** puts a string on the clipboard that restores the full session on any installation holding the same datasets.

## Reporting a problem

- Every error shows a notice with a short message; **Copy** it into the feedback table with a screenshot. The footer in every exported PNG shows version, dataset, window and time zone.
