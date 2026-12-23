# 0010. Time gets its own panel: Timeline and Scatter plot

**Status:** Proposed, 23 December 2026. Decided by the owner in discussion the same day;
this record awaits the owner's sign-off.
**Decides:** which panel plots what (SRD FR-35), after decision record 0009 added a Track
stack beside a Plot that had a time-series mode and a scatter mode.

## Context

Two panels could draw a parameter against time: the Plot in its time-series mode, and the
Track stack. The Plot could also draw one parameter against another. The owner's
observation: time is a special measurement, because it only moves one way, while every
other measurement can go back on itself.

That has practical consequences:

- Time is the one axis every sensor pack, model output and annotation shares, so it is
  the only axis on which unrelated parameters can be stacked honestly.
- The window, replay, gaps, overview levels and relative contexts are all statements
  about time. None of them means anything on a plot of temperature against depth.
- A line through time is always a function, so stacked y-axes read well. On any other
  x-axis the line can loop back, and stacked axes do not help.

## Decision

```mermaid
flowchart LR
  subgraph Before
    P["Plot: time series or scatter"]
    T["Track stack"]
  end
  subgraph After
    TL["Timeline: anything against time<br/>a lane per parameter, shared axis and cursor"]
    S["Scatter plot: one parameter against another"]
  end
  P -- time-series mode --> TL
  T --> TL
  P -- scatter mode --> S
```

- The Track stack is renamed **Timeline** and takes over everything the Plot's
  time-series mode did: error bars on overview levels, a kept y-axis range per lane with
  "fit y", the "up to cursor" replay mode, the resolution line and the filter warning. It
  adds the value under the pointer beside each lane, and colour by a third parameter (Z)
  across all lanes, as the scatter plot offers.
- The Plot loses its time-series mode and is renamed **Scatter plot**.
- A saved view that holds a track stack or a time-series plot opens it as a Timeline.

## Consequences

- One parameter per lane. Several parameters can no longer share one y-axis, which the
  time-series plot allowed (told apart by line style). Comparing two parameters in the
  same units now means reading two lanes, or a scatter of one against the other.
- The one-step switch between a time series and a scatter of the same parameters is gone.
- Lanes get short when many parameters are chosen; there is no collapsing or scrolling of
  lanes yet.
- Still open, from the discussion: whether a lane should also be able to show one pack
  minus another, since packs on one vehicle mostly draw on top of each other.
- The shipped presets now use Timelines; they stay provisional until analysts review them.

## Alternatives not taken

- **One enriched Plot** with a generic x-axis and optional stacked axes: one component,
  but loaded with modes that are rarely mixed, and stacked axes are only sound on time.
- **Three panels** (Plot, Track stack and a new Timeline): two would overlap.
