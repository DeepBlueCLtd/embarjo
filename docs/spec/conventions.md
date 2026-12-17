# Conventions

## Rule markers

Every rule has an ID (for example `FB-12`) that fixtures and other rules cite, and one
marker:

| Marker | Meaning | A new implementation |
|---|---|---|
| **[Required]** | Behaviour users or other components rely on | Must match |
| **[Incidental]** | How the current implementation happens to behave (wording, order, an accident of a language's number parser) | May differ; matching it is harmless |
| **[Open]** | Undecided. Today's behaviour is recorded, with the question | Follow [open-questions.md](open-questions.md); flag the choice made |

Rule IDs are permanent. A withdrawn rule keeps its ID, marked "withdrawn".

## Pseudocode

Numbered steps in plain language, with these conventions:

- `name ← value` assigns. `return` ends the operation.
- `[a, b]` is a list (ordered, zero-based). `{key: value}` is a record. `null` is "no value".
- `trim(s)` removes leading and trailing white space. `split(s, ",")` splits on every comma
  and keeps empty pieces.
- `isNumberText(s)` is true when `trim(s)` matches the decimal number grammar
  `[+-]? ( digits [. digits?] | . digits ) ( [eE] [+-]? digits )?`.
  `toNumber(s)` is its value as an IEEE 754 double.
- `numberText(n)` is the shortest decimal text that reads back to the same double, with no
  exponent for magnitudes from 1e-6 up to 1e21 (`5`, `0.25`, `-3`, `1000`).
- Strings are compared by exact character equality, case-sensitively.

## Types

Signatures use a neutral notation: `name(arg: Type, …) -> Type`. `Type?` means the value may
be `null`. `List<T>` and `(A) -> B` (a function) are as usual. Data types are defined once,
by JSON Schema in the slice's `schemas/` folder, and named in signatures by their title.

## Diagrams

Diagrams are Mermaid. A diagram summarises; where a diagram and a rule disagree, the rule
wins.

## Fixtures

A fixture file is JSON matching [fixture.schema.json](fixture.schema.json):

```json
{
  "operation": "buildExpression",
  "description": "What the operation is and how to call it",
  "cases": [
    {
      "id": "BE-01",
      "rules": ["FB-13"],
      "status": "required",
      "title": "One numeric condition",
      "given": { "...": "operation inputs" },
      "expect": { "...": "operation output" }
    }
  ]
}
```

- `given` holds the operation's inputs by the names in the slice's `interfaces.md`.
- `expect` holds exactly one of: `result` (the return value), `error` (an error code), or
  an operation-specific key that the fixture's `description` names.
- Compare JSON values structurally: key order does not matter, list order does, and
  numbers compare by value (`5` equals `5.0`) after rounding both to 9 decimal places, so
  last-bit differences in floating-point arithmetic do not matter.
- `status` is `required`, `incidental` or `open`, as in the markers above. A runner reports
  every case, and fails only on `required` cases (a project may choose to fail on all).

## HTTP scenarios

Behaviour that needs state (a dataset, an annotation) is fixed by `httpScenario`
fixtures: a sequence of requests against a fresh service with no datasets, no
annotations and the default reference data.

- `given.trips` maps a folder name to its files (`{name, text}`); the runner creates
  each folder under the service's configured data folder before the first step.
- `given.headers` are sent with every request.
- Each item of `given.steps` is one of:
  - `{request: {method, path, headers?, body?}, wait?, save?}`. With `wait: true` the
    request must start a job (201 with `Location`); the runner waits until the job ends
    and the step's response is the final job document.
  - `{removeFile: {folder, name}}`: the runner deletes a source file; its expected
    response is `{}`.
- `save` maps a name to a dotted path in the response body (`features.0.id`); later
  steps and expectations use the value as `{name}`. `{trips}` is the data folder. A
  string that is exactly `{name}` becomes the saved value itself (a list stays a list).
- `expect.responses` holds one item per step: `status`, and optionally `code` (the
  error code), `contains` (as for `httpExchange`) and `text` (strings the body must
  include, for non-JSON bodies such as CSV).
