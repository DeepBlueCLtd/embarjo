# Model document template

Copy this file, name the copy after the model (for example `front_detector.md`) and
replace everything between « and ». Keep every section and its heading: write "None"
where a section does not apply, so a reader knows it was considered. How to fill each
section is in [Documenting a model](README.md).

**Model document:** «one line saying what the model works out»

| | |
|---|---|
| Name | `«model_name»` |
| Version | «version this document describes» |
| Status | «draft, reviewed, or accepted for reimplementation» |
| Scope | «per pack, or multi-pack» |
| Author | «role, not a personal name» |
| Reviewed by | «role and date, or "not yet reviewed"» |
| Original implementation | «language and where it is kept, or "none: this document is the definition"» |
| Verification cases | «link to the case file» |

## 1. Purpose

«Two to five sentences. What the model tells the analyst, which question it answers, and
what it is not meant for.»

## 2. Scientific basis

«Where the method comes from: the physical idea, a published reference, or "empirical,
tuned on these trips". Say what was tuned and on what data, without including real data.»

## 3. Inputs

| Name | Meaning | Unit | Kind | Expected range | If missing |
|---|---|---|---|---|---|
| `«input»` | «what it is and where it comes from» | «unit» | «continuous, circular or categorical» | «range the method was designed for» | «what the model does» |

«Also say whether the model uses time, position, the climatology or the mapping's units.»

## 4. Outputs

| Name | Meaning | Unit | Kind | Range | When it is missing |
|---|---|---|---|---|---|
| `«output»` | «what the value means to an analyst» | «unit» | «kind» | «possible values» | «the conditions that give no value» |

## 5. Annotations

| Type | Raised when | Start and end | Area | Note text |
|---|---|---|---|---|
| `«type»` | «the condition» | «how each time is worked out» | «how the shape is worked out» | «the exact wording, with any numbers and their format» |

## 6. Constants

| Symbol | Value | Unit | Meaning | Where it comes from |
|---|---|---|---|---|
| «symbol» | «value» | «unit» | «what it controls» | «reference, or how it was tuned» |

## 7. Method

«Numbered steps, in the order they happen for each reading, precise enough to code from
without seeing the original. Give equations in full. Name everything the model remembers
from earlier readings and its starting value. Add a Mermaid diagram where it replaces
paragraphs of prose.»

1. «first step»
2. «second step»

**Remembered between readings:** «each item, and its value before the first reading»

## 8. Edge cases

| Situation | What the model does |
|---|---|
| A missing input value | «...» |
| The first readings of a trip | «...» |
| A gap in time | «...» |
| The end of the trip | «...» |
| More than one sensor pack | «...» |
| «anything particular to this model, such as headings passing north» | «...» |

## 9. Assumptions and limits

«What must be true for the answers to mean anything: sensor types, sampling interval,
regions, seasons, depth range. Say what happens outside those limits, even if that is
"gives a number that should not be trusted".»

## 10. Numerical notes

«Tolerance a reimplementation must meet for each output and why. Any randomness and its
seed. Anything sensitive to the order of arithmetic, to rounding or to number precision.»

## 11. Verification cases

«A sentence on where the expected values came from. They must not come from the Python
reimplementation being verified.»

| Case | What it shows | Where the expected values come from |
|---|---|---|
| «XX-01» | «one line» | «hand calculation, the original implementation, or a reference» |

«Show at least one case worked through in full, so a reader can follow the arithmetic.»

## 12. Acceptance

«What must be true for a reimplementation to be accepted: every case within tolerance,
the same answers at any chunk size, and any check by eye the scientist wants on a real
trip.»

## 13. Open questions

«Numbered. Anything undecided, doubtful, or done only because the original did it. "None"
is a fine answer when it is true.»

## 14. Change history

| Version | Date | What changed |
|---|---|---|
| «1.0.0» | «date» | First documented version |
