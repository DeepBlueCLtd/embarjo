# Documenting a model

Every model needs a **model document**: a description of what the model works out, written
so that two things can be done from the document alone.

- **Reimplementation.** Someone who has never seen your code, or an AI model, writes the
  model in Python for embarjo.
- **Verification.** Someone checks that the Python model gives the right answers, using
  cases whose expected results you supplied.

This page explains how to write one. Writing and registering the Python model itself is
covered in the [scientist guide](../scientist-guide.md).

| | |
|---|---|
| [Template](template.md) | Copy this to start a model document |
| [Surface-equivalent temperature](surface_temp.md) | Sample: one equation, nothing remembered |
| [Turn rate](turn_rate.md) | Sample: remembers the previous reading; a text output |
| [Front detector](front_detector.md) | Sample: a time window, and annotations |
| [Verification case files](cases/) | The samples' cases, in the form the tests read |

The three samples document embarjo's demo models. Those models are placeholders tuned to
SYNTHETIC demo trips and make no scientific claim; they are here to show the level of
detail expected.

## How the document is used

```mermaid
flowchart LR
  S["Scientist's original model"] --> D["Model document"]
  S --> C["Verification cases<br/>(inputs and expected results)"]
  D --> P["Python model for embarjo"]
  C --> T["Automated check"]
  P --> T
  T --> A{"Every case within<br/>tolerance?"}
  A -- yes --> R["Scientist reviews, model is registered"]
  A -- no --> Q["Fix the model, or correct the document"]
  Q --> D
```

The expected results come from you, not from the Python model. If they were produced by
running the reimplementation they would only show that it agrees with itself.

## Before you start

You need, for the model as it stands today:

1. Its name and a version number. The document describes exactly one version.
2. The list of what it reads and what it produces, with units.
3. Every constant in it, with its value.
4. A handful of small input sets for which you know the right answers.

## Filling in the template

Keep every section. Write "None" where one does not apply.

**Header.** The name follows the model naming rule: lower case letters, digits and single
underscores. Give roles, not personal names; the repository will be public. Under
"Original implementation" say what the model was first written in and where that is kept.

**1. Purpose and 2. Scientific basis.** Write for an analyst and for a future scientist.
If the method is empirical, say so and say what it was tuned on. Never include real data.

**3. Inputs.** Use embarjo's parameter names. A measured parameter has the same name in
every sensor pack (for example `temperature`). Another model's output is written
`{model}__{output}` (for example `surface_temp__temperature`). For each input say what
the model does when the value is missing. In embarjo a missing value is never filled in,
so the usual answer is "the outputs for that reading are missing".

**4. Outputs.** One value per reading. The kind is `continuous`, `circular` (degrees) or
`categorical` (text); for categorical outputs list every possible value. Units must be
ones the mapping knows.

**5. Annotations.** Only for models that mark features such as fronts. Be exact about how
the start time, end time and area are worked out, and give the note's wording.

**6. Constants.** Every number in the method belongs here with a unit and a reason, even
"chosen by eye". A reimplementer must not have to guess whether 80 is metres or decibars.

**7. Method.** This is the section the reimplementation is written from. Write numbered
steps for what happens to each reading, in order. Keep these rules of embarjo's runner in
mind, because a method that breaks them cannot be reimplemented as written:

- Readings arrive in time order, in blocks called chunks. A model sees the past and the
  present, never the future. A method that needs later readings (a centred average, a
  smoothing pass over the whole trip) must be restated using past readings only, or
  raised as an open question.
- Anything carried from one reading to the next must be named, with its starting value.
  Results must not depend on where the chunks happen to split.
- The recorder interval is one reading a second today. Work from each reading's time,
  not from a count of readings, so that gaps and a faster recorder are handled.
- A per-pack model runs separately for each sensor pack. A multi-pack model lines packs
  up with the alignment function (nearest reading within 0.5 s; nothing is interpolated).
  Never write a pack's id into a method.
- Times are UTC.

Say "greater than" or "greater than or equal to", never "exceeds about". Say which way
differences are taken (new minus old). For angles, say how wrapping is handled.

**8. Edge cases.** Go through every row of the table. Most errors in a reimplementation
are found here, not in the main method.

**9. Assumptions and limits.** What must be true for the answers to mean anything.

**10. Numerical notes.** Give a tolerance for each numeric output: how far a
reimplementation may differ and still be accepted. Text outputs must match exactly.

**11. Verification cases.** See the next section.

**12. Acceptance.** The conditions under which you will accept the reimplementation.

**13. Open questions.** Anything undecided, or done only because the original code did
it. Recording a doubt is far more useful than hiding it: the reimplementer will copy the
behaviour exactly, doubtful or not.

**14. Change history.** A changed method means a new version and a new line here.

## Writing verification cases

A case is a small table of input readings and the results expected for each one.

- **Small.** Five to fifty readings is usual. Choose round numbers so the arithmetic can
  be followed by hand.
- **One point each.** One case for the ordinary situation, then one for each row of the
  edge-case table: a missing value, the first readings, a gap, the end of the trip,
  values exactly at a threshold, and two packs if the model is per pack.
- **Independent.** Expected values come from a hand calculation, your original
  implementation or a published reference. Say which, for each case.
- **Synthetic.** Never use real trip data in a case.
- **Numbered.** Give each case a short id with two letters for the model, such as FD-01.
  Ids are permanent.

List the cases in section 11 of the document, and put the numbers in a case file so they
can be run automatically. A case file is JSON:

| Field | Meaning |
|---|---|
| `model`, `version` | The model and version the cases belong to |
| `t0` | The UTC time that `time` values are counted from |
| `cases[].id`, `title`, `origin` | The case's id, what it shows, and where its expected values came from |
| `cases[].rows` | The input readings as columns: `time` (seconds after `t0`), `lat`, `lon`, optionally `pack`, and one column per input. `null` is a missing value |
| `cases[].expect.outputs` | One column per output, one value per reading |
| `cases[].expect.tolerance` | The allowed difference for each numeric output |
| `cases[].expect.annotations` | The annotations expected, each with `type`, `time_start` and `time_end` (seconds after `t0`), `note` and `bbox` (west, south, east, north) |

A spreadsheet or CSV table is a fine way to prepare a case; whoever reimplements the
model can turn it into this form. The sample case files are the ones linked at the top
of this page.

## Checking a model against its document

The demo models are checked against their documents on every change:

```
uv run pytest helper/tests/test_model_docs.py
```

This fails if a demo model has no document, if a document does not follow the template,
if the document and the model disagree about name, version, inputs or outputs, or if any
case gives a result outside its tolerance. Every case is run twice, once with the chunks
split every three readings, so a model that depends on chunk boundaries is caught.

## Checklist before review

- [ ] Every section of the template is present; none is blank.
- [ ] Every constant has a value, a unit and a source.
- [ ] The method uses only past and present readings.
- [ ] Everything remembered between readings is named, with a starting value.
- [ ] Every row of the edge-case table is answered, and has a case.
- [ ] Each numeric output has a tolerance.
- [ ] Expected values did not come from the Python reimplementation.
- [ ] No real data, and no customer, programme or personal names.
- [ ] Someone other than the author has read it and could explain the method back.

## Not yet decided

- Where the documents for scientists' own models will be kept (with the model scripts,
  or in this folder), and whether registering a model should require one.
- Whether a scientist's sign-off of the document is recorded in the model registry.
