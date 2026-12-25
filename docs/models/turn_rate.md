# Turn rate

A sample model document, following the [template](template.md). The model is a demo
placeholder tuned to SYNTHETIC trips; it makes no scientific claim.

**Model document:** works out how fast the vehicle is turning, and labels each reading as
turning or straight.

| | |
|---|---|
| Name | `turn_rate` |
| Version | 1.0.0 |
| Status | draft (sample) |
| Scope | per pack |
| Author | embarjo development team |
| Reviewed by | not yet reviewed |
| Original implementation | none: this document is the definition |
| Verification cases | [cases/turn_rate.json](cases/turn_rate.json) |

## 1. Purpose

Lets an analyst find and filter the parts of a trip where the vehicle was manoeuvring,
since sensor readings taken in a turn are often treated differently from those on a
straight leg. It gives a signed rate and a simple two-way label. It does not smooth the
heading, so a noisy compass gives a noisy label.

## 2. Scientific basis

Simple arithmetic: the change in heading between one reading and the next, divided by
the time between them. The threshold separating turning from straight was chosen by eye
on the synthetic demo trips.

## 3. Inputs

| Name | Meaning | Unit | Kind | Expected range | If missing |
|---|---|---|---|---|---|
| `heading` | Direction the vehicle is pointing, clockwise from north | ° | circular | 0 up to, not including, 360 | Both outputs for that reading are missing; the reading is otherwise ignored |

Each reading's time is used. Position, climatology and the mapping's units are not.

## 4. Outputs

| Name | Meaning | Unit | Kind | Range | When it is missing |
|---|---|---|---|---|---|
| `rate` | Rate of change of heading; positive is a turn to starboard (clockwise) | °/s | continuous | −180 to just under 180 | Heading is missing, or no earlier heading is known |
| `manoeuvre` | Whether the vehicle is turning | none | categorical | `turning` or `straight` | Whenever `rate` is missing |

## 5. Annotations

None.

## 6. Constants

| Symbol | Value | Unit | Meaning | Where it comes from |
|---|---|---|---|---|
| R | 0.015 | °/s | A reading is `turning` when the size of the rate is greater than this | Chosen by eye on the demo trips |
| Δt_min | 1 | s | The shortest time step the rate is divided by | Recorder interval |

## 7. Method

For each reading, with time t and heading h:

1. If h is missing, both outputs are missing and nothing else happens: the remembered
   heading and time are left as they were.
2. If no heading is remembered yet, both outputs are missing. Go to step 6.
3. Heading change the short way round: d = ((h − h_prev + 180) mod 360) − 180, where mod
   gives a result from 0 up to, not including, 360. So d lies from −180 up to, not
   including, 180.
4. `rate` = d / Δt, where Δt is t − t_prev, or Δt_min if that is larger.
5. `manoeuvre` is `turning` if the size of `rate` is greater than R, otherwise
   `straight`.
6. Remember h as h_prev and t as t_prev.

**Remembered between readings:** h_prev and t_prev, the heading and time of the most
recent reading that had a heading. Before the first such reading there is neither.

## 8. Edge cases

| Situation | What the model does |
|---|---|
| A missing input value | Outputs missing for that reading. The next reading with a heading is compared with the last one that had a heading |
| The first readings of a trip | Outputs are missing until a second reading with a heading arrives |
| A gap in time | The rate is the heading change across the gap divided by the length of the gap: an average, which hides any turn of more than half a circle |
| The end of the trip | No special treatment |
| More than one sensor pack | Each pack has its own remembered heading and time |
| Heading passing north (350° to 10°) | Treated as a 20° turn to starboard, not a 340° turn to port |
| An exact reversal (0° to 180°) | The change is −180°, never +180° |
| Two readings less than a second apart | The rate is divided by 1 s, not by the true interval |

## 9. Assumptions and limits

Assumes readings about a second apart and a heading that changes by less than half a
circle between readings. The label is only as good as the compass: there is no
smoothing and no hysteresis, so a rate close to the threshold flickers between the two
labels.

## 10. Numerical notes

`rate` must agree to within 0.000000001 °/s; `manoeuvre` must match exactly. No
randomness. Because the label depends on a strict comparison with 0.015, verification
cases avoid rates exactly at the threshold, where rounding could tip the result.

## 11. Verification cases

Expected values were worked out by hand from section 7, not taken from the model.

| Case | What it shows | Where the expected values come from |
|---|---|---|
| TR-01 | Steady, slow and fast turns at one reading a second | Hand calculation |
| TR-02 | Turns through north take the short way round | Hand calculation |
| TR-03 | A missing heading and a gap in time | Hand calculation |
| TR-04 | Readings less than a second apart are treated as one second apart | Hand calculation |
| TR-05 | Each sensor pack is treated on its own | Hand calculation |

Worked example, TR-02, readings one second apart:

| Heading | d | `rate` | `manoeuvre` |
|---|---|---|---|
| 350 | | missing | missing |
| 10 | ((10 − 350 + 180) mod 360) − 180 = 200 − 180 = 20 | 20 | `turning` |
| 350 | ((350 − 10 + 180) mod 360) − 180 = 160 − 180 = −20 | −20 | `turning` |
| 0 | ((0 − 350 + 180) mod 360) − 180 = 190 − 180 = 10 | 10 | `turning` |
| 180 | ((180 − 0 + 180) mod 360) − 180 = 0 − 180 = −180 | −180 | `turning` |

## 12. Acceptance

Every case within tolerance, with the same answers whatever the chunk size.

## 13. Open questions

1. After a long gap, should the first rate be missing rather than an average over the
   gap? As written, a ten-minute gap can yield a `straight` label for a vehicle that
   turned a full circle.
2. Should readings closer together than a second use the true interval? This matters
   only if a faster recorder is introduced.
3. Should the label have hysteresis or smoothing to stop it flickering near the
   threshold?

## 14. Change history

| Version | Date | What changed |
|---|---|---|
| 1.0.0 | 25 December 2026 | First documented version |
