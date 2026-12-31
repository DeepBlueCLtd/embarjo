# Design notes

How the analyst's screen meets the requirements in `docs/srd.md`. The SRD says **what
the analyst must be able to do**; this document says **how the screen does it today**.
A design note can change without changing a requirement, as long as the requirement it
serves is still met. Decision records in `docs/decisions/` say why each design was chosen.

Each note names the requirement it serves. Tests of the behaviour described here cite
that requirement's ID.

| Note | Serves | Decision record |
|---|---|---|
| DN-01 Datasets browser | FR-13 | 0009 |
| DN-02 Contexts rail and context colour | FR-29 | 0009 |
| DN-03 Time strip and its gestures | FR-30, FR-41 | 0009 |
| DN-04 Filter chips | FR-32 | 0005, 0009 |
| DN-05 Slider panel | FR-33 | 0009 |
| DN-06 Panel frame | FR-35 | 0009, 0010 |

## DN-01 Datasets browser

The catalogue is a page of its own, the **Datasets browser**, opened with **Load data**
at the top of the contexts rail. It is not a panel.

- The screen is always the size of the window and **never scrolls as a whole**, so the
  page's **Done** button cannot leave the screen. A part with more than fits (the
  dataset list, the details beside it, the contexts rail, the time strip) scrolls in
  its own box.
- The mouse wheel over the Datasets browser scrolls its lists; it does not move a
  context's time window (DN-03).

## DN-02 Contexts rail and context colour

- Each context has **one card in a rail at the left** holding its dataset, time window,
  filters, selection and run variant.
- A panel shows the context it is bound to by a **frame in the context's colour** and the
  context's name.
- Context colour is never used for lines or points.

## DN-03 Time strip and its gestures

- One **time strip** along the bottom holds a lane for each context.
- **Replay controls sit on the time strip, once.**
- The time strip and the status footer **always stay at the bottom of the visible
  screen**, on a tablet too, where the browser's own bars come and go. When there is too
  little height the panels and the rail give way; with many contexts the lanes scroll
  inside the strip once it reaches about a third of the screen's height.
- The window can be dragged on its lane. Dragging on the current-time marker moves the
  current time within the window.
- The **mouse wheel belongs to time wherever the pointer is**:

  | Gesture | Effect |
  |---|---|
  | Wheel | Pans the window |
  | Ctrl + wheel | Zooms the window |
  | Shift + wheel | Moves the current time |

  The map, scrolling lists and the Datasets browser keep the wheel for themselves.

## DN-04 Filter chips

- The current filter is shown as **filter chips on each context's card**, visible while
  the rail is open.
- Each chip is drawn as its parts (parameter, operator, value, AND/OR/NOT), with small
  controls to edit it (also by double-click) and to remove it.
- Building and editing happen in a popup, which shows the filter as chips too.
- A group is drawn as one bracketed chip and opened for editing one level at a time.

## DN-05 Slider panel

- The panel is tall and narrow, with its sliders side by side; it widens as sliders are
  added.
- Dragging a slider updates that slider's own chip (DN-04).
- The same sliders can be opened on the context's card, without adding a panel.

## DN-06 Panel frame

- **Add panel** stays prominent in the top bar.
- A panel's settings fold behind a **Settings** control, so a panel header is one row.
  Tools stay visible.
- Actions on the selection (zoom to it, annotate it, clear it) sit on the frame of every
  panel of that context.
- Map: projection and overlays are in its settings; **Draw area** is always visible.
- A panel that fails while drawing keeps its frame, which says the panel could not be
  drawn, why, and that the other panels are not affected, with a **Try again** button
  (NFR-16). The rest of the screen is untouched.
