# Front detector

A sample model document, following the [template](template.md). The model is a demo
placeholder tuned to SYNTHETIC trips; it makes no scientific claim.

**Model document:** marks stretches of a trip where surface-equivalent temperature changed
quickly, as candidate fronts.

| | |
|---|---|
| Name | `front_detector` |
| Version | 1.0.0 |
| Status | draft (sample) |
| Scope | per pack |
| Author | embarjo development team |
| Reviewed by | not yet reviewed |
| Original implementation | none: this document is the definition |
| Verification cases | [cases/front_detector.json](cases/front_detector.json) |

## 1. Purpose

Points the analyst at places where the vehicle crossed from one water mass into another.
It produces a rate of temperature change for every reading, and an annotation of type
`front` covering each stretch where the change over the last five minutes was large. The
annotations are prompts for the analyst to look, not confirmed fronts.

## 2. Scientific basis

Empirical. A front shows as a sharp change of temperature along the track. Working on
[surface-equivalent temperature](surface_temp.md) keeps the vehicle's own changes of
depth from being mistaken for fronts. The window, threshold and merging time were chosen
by eye so that the fronts planted in the synthetic demo trips are found.

## 3. Inputs

| Name | Meaning | Unit | Kind | Expected range | If missing |
|---|---|---|---|---|---|
| `surface_temp__temperature` | Surface-equivalent temperature, the output of the `surface_temp` model | °C | continuous | −2 to 38 | The output for that reading is missing and the reading is ignored entirely |

Each reading's time and position (latitude and longitude) are used. Climatology and the
mapping's units are not.

## 4. Outputs

| Name | Meaning | Unit | Kind | Range | When it is missing |
|---|---|---|---|---|---|
| `gradient` | Rate of change of temperature with time, between the oldest reading in the window and this one. Positive means warming | °C/min | continuous | Any | The input is missing, or the window holds no earlier reading |

Despite its name this is a change over time, not over distance.

## 5. Annotations

| Type | Raised when | Start and end | Area | Note text |
|---|---|---|---|---|
| `front` | The size of the temperature change across the window is greater than the threshold (section 7) | Start: 150 s before the first reading that met the condition. End: 150 s before the last one that did | The smallest latitude and longitude rectangle holding the positions of the readings that met the condition, as a closed polygon | "Front: surface-equivalent temperature changed by X °C over 300 s", where X is the peak change, signed, to two decimal places |

## 6. Constants

| Symbol | Value | Unit | Meaning | Where it comes from |
|---|---|---|---|---|
| W | 300 | s | Length of the window of past readings | Chosen by eye on the demo trips |
| C | 0.6 | °C | A change across the window greater than this marks a front | Chosen by eye on the demo trips |
| G | 120 | s | Two fronts closer together than this are reported as one | Chosen by eye on the demo trips |
| Δt_min | 1 | s | The shortest time span the rate is divided by | Recorder interval |

## 7. Method

The model keeps a window of recent readings (time and temperature), oldest first, and at
most one open front. For each reading, with time t, temperature v and its position:

1. If v is missing, `gradient` is missing and nothing else happens for this reading.
2. Remove from the window every reading whose time is earlier than t − W. A reading
   exactly W old is kept.
3. If the window is empty, the change d is 0 and `gradient` is missing. Otherwise take
   the oldest reading left in the window, with time t₀ and temperature v₀:
   d = v − v₀, and `gradient` = d / Δt × 60, where Δt is t − t₀, or Δt_min if larger.
4. Add this reading to the end of the window.
5. If the size of d is greater than C, the reading is part of a front. Let
   c = t − W / 2.
   - If no front is open, open one with start c, peak d and no positions.
   - Set the open front's end to c, and add this reading's position to it.
   - If the size of d is greater than the size of the front's peak, the peak becomes d.
6. Otherwise, if a front is open and (t − W / 2) − end is greater than G, close the
   front: raise the annotation described in section 5, and no front is open.
7. At the end of the trip, a front still open is closed in the same way.

```mermaid
stateDiagram-v2
  [*] --> NoFront
  NoFront --> Open: change greater than C
  Open --> Open: change greater than C (extend end, add position)
  Open --> NoFront: quiet for more than G (raise annotation)
  Open --> [*]: end of trip (raise annotation)
```

**Remembered between readings:** the window (empty at first), and the open front if any
(none at first) with its start, end, peak and positions.

## 8. Edge cases

| Situation | What the model does |
|---|---|
| A missing input value | `gradient` is missing. The reading does not enter the window and cannot open, extend or close a front |
| The first readings of a trip | The first reading has no `gradient`. Until 300 s have passed the window is shorter than W, so the change is measured over less than 300 s |
| A front in the first 150 s | Its start is earlier than the first reading of the trip, because times are set 150 s back |
| A gap in time longer than W | The window empties: the first reading after the gap has no `gradient` and cannot be part of a front |
| The end of the trip | An open front is closed and reported |
| More than one sensor pack | Each pack has its own window and open front, and its annotations carry that pack |
| A change exactly equal to C | Not a front: the change must be greater |
| A front seen at a single reading | Start equals end, and the area is a rectangle of zero size |
| Warming then cooling within G | One front; the peak is whichever change was larger in size, with its sign. Of two equal in size, the earlier |

## 9. Assumptions and limits

Tuned to the synthetic demo trips only. Assumes readings about a second apart and a
vehicle moving steadily, so that a change over time stands for a change over distance; a
vehicle holding position in water that is warming would be reported as a front. The area
is a plain rectangle in latitude and longitude and is wrong for a track crossing the
180° meridian.

## 10. Numerical notes

`gradient` must agree to within 0.000000001 °C/min. Annotation times must agree to
within 0.000001 s, rectangle corners to within 0.000000001°, and note text exactly. No
randomness. Because the test is a strict comparison with 0.6, verification cases avoid
changes exactly at the threshold, where rounding could tip the result.

## 11. Verification cases

Expected values were worked out by hand from section 7, not taken from the model. All
cases use one reading every 30 s to keep them short; the method works from times, so the
spacing does not matter.

| Case | What it shows | Where the expected values come from |
|---|---|---|
| FD-01 | A 2 °C step is reported as one front | Hand calculation |
| FD-02 | A front still open when the trip ends is closed at the end | Hand calculation |
| FD-03 | A change that does not exceed 0.6 °C is not a front | Hand calculation |
| FD-04 | A missing reading, and a front in the first 150 s | Hand calculation |

Worked example, FD-01. Temperature is 10 °C until 570 s and 12 °C from 600 s on.

| Time (s) | Oldest reading in the window | d (°C) | `gradient` (°C/min) | Front |
|---|---|---|---|---|
| 0 | none | 0 | missing | |
| 30 to 570 | 10 °C | 0 | 0 | |
| 600 | 300 s, 10 °C | 2 | 2 / 300 × 60 = 0.4 | Opens: start = end = 600 − 150 = 450 |
| 630 to 870 | 330 s to 570 s, 10 °C | 2 | 0.4 | End moves on to 870 − 150 = 720 |
| 900 | 600 s, 12 °C | 0 | 0 | 750 − 720 = 30, not greater than 120: stays open |
| 990 | 690 s, 12 °C | 0 | 0 | 840 − 720 = 120, not greater than 120: stays open |
| 1020 | 720 s, 12 °C | 0 | 0 | 870 − 720 = 150: closed |

One annotation: start 450 s, end 720 s, peak 2.00 °C, and a rectangle around the
positions of the readings from 600 s to 870 s.

## 12. Acceptance

Every case within tolerance, with the same answers whatever the chunk size, and the
front planted in the synthetic test data found as a single annotation.

## 13. Open questions

1. The annotation's times are set back 150 s but its area uses the positions where the
   change was detected, so time span and area describe slightly different stretches of
   track. Which is intended?
2. A front's start can fall before the first reading of the trip (case FD-04). Should it
   be held at the trip's start?
3. The note always says "over 300 s", even when the window was shorter.
4. A missing reading cannot close an open front, so a long run of missing values delays
   the report. Should time passing be enough?
5. The threshold is on change over the window, not on `gradient`, so the same output
   value can be inside or outside a front depending on how full the window is.

## 14. Change history

| Version | Date | What changed |
|---|---|---|
| 1.0.0 | 25 December 2026 | First documented version |
