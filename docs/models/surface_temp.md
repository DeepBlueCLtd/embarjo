# Surface-equivalent temperature

A sample model document, following the [template](template.md). The model is a demo
placeholder tuned to SYNTHETIC trips; it makes no scientific claim.

**Model document:** removes the demo trips' depth effect from measured temperature.

| | |
|---|---|
| Name | `surface_temp` |
| Version | 1.0.0 |
| Status | draft (sample) |
| Scope | per pack |
| Author | embarjo development team |
| Reviewed by | not yet reviewed |
| Original implementation | none: this document is the definition |
| Verification cases | [cases/surface_temp.json](cases/surface_temp.json) |

## 1. Purpose

The vehicle changes depth during a trip, and water is colder at depth, so measured
temperature rises and falls with the dive profile. This model estimates the temperature
the vehicle would have measured at the surface at the same place, so that changes along
the track can be compared without the dive profile showing through. Its output feeds the
[front detector](front_detector.md). It is not an oceanographic correction and must not
be used on real data.

## 2. Scientific basis

Empirical. The synthetic demo trips are generated with a thermocline that cools the
water by up to 3 °C, approaching that limit exponentially with depth over a scale of
80 m. The model adds the same amount back. The constants were taken from the demo data
generator, not fitted to measurements.

## 3. Inputs

| Name | Meaning | Unit | Kind | Expected range | If missing |
|---|---|---|---|---|---|
| `temperature` | Measured water temperature at the vehicle | °C | continuous | −2 to 35 | The output for that reading is missing |
| `pressure` | Measured water pressure at the vehicle, zero at the surface | dbar | continuous | 0 to 1000 | The output for that reading is missing |

Time, position, climatology and the mapping's units are not used.

## 4. Outputs

| Name | Meaning | Unit | Kind | Range | When it is missing |
|---|---|---|---|---|---|
| `temperature` | Estimated temperature at the surface above the vehicle | °C | continuous | Measured temperature plus 0 to 3 | Either input is missing |

Other models read this output as `surface_temp__temperature`.

## 5. Annotations

None.

## 6. Constants

| Symbol | Value | Unit | Meaning | Where it comes from |
|---|---|---|---|---|
| A | 3 | °C | Greatest cooling at depth | Demo data generator |
| k | 1.0094 | dbar per m | Pressure rise per metre of depth | Approximate value for sea water |
| H | 80 | m | Depth scale of the thermocline | Demo data generator |

## 7. Method

For each reading, with measured temperature T and pressure p:

1. Depth in metres: z = p / k.
2. Surface-equivalent temperature: S = T + A × (1 − exp(−z / H)).
3. The output `temperature` is S.

**Remembered between readings:** nothing. Each reading is treated on its own.

## 8. Edge cases

| Situation | What the model does |
|---|---|
| A missing input value | The output is missing. Nothing is filled in |
| The first readings of a trip | No special treatment |
| A gap in time | No effect |
| The end of the trip | No special treatment |
| More than one sensor pack | Each pack's readings are treated on their own |
| Negative pressure (sensor above the surface, or offset) | Not clamped: the equation is applied as it stands, giving a value below the measured temperature |

## 9. Assumptions and limits

Valid only for the synthetic demo trips, whose thermocline has exactly this shape. On
any other data the output is a number with no physical meaning. Pressure is assumed to
be gauge pressure in decibars.

## 10. Numerical notes

A reimplementation must agree to within 0.000001 °C on every reading. No randomness.
Double-precision arithmetic is assumed; the result does not depend on the order of
readings.

## 11. Verification cases

Expected values were worked out by hand from the equation in section 7, not taken from
the model.

| Case | What it shows | Where the expected values come from |
|---|---|---|
| ST-01 | Pressures from the surface to deep water | Hand calculation |
| ST-02 | A missing input gives a missing output | By definition (section 8) |
| ST-03 | Negative pressure is not clamped | Hand calculation |

Worked example, from ST-01: T = 10 °C and p = 80.752 dbar. Depth z = 80.752 / 1.0094 =
80 m. S = 10 + 3 × (1 − exp(−80 / 80)) = 10 + 3 × 0.632121 = 11.896362 °C.

## 12. Acceptance

Every case within tolerance, with the same answers whatever the chunk size.

## 13. Open questions

1. Should negative pressure be treated as the surface (z = 0) rather than extrapolated?
2. The model is only meaningful for the demo data. It is to be replaced, not corrected,
   when the scientists supply a real method.

## 14. Change history

| Version | Date | What changed |
|---|---|---|
| 1.0.0 | 25 December 2026 | First documented version |
