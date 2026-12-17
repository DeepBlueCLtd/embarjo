# 0004. A clean-room system specification

**Status:** Proposed, 17 December 2026. The owner chose the clean-room approach and a
one-slice pilot, accepted the pilot's format and asked for the rest of the application
(17 December 2026).
**Decides:** how the system's behaviour is recorded so it can be reimplemented without
this repository's source code (delivery plan D-15).

## Context

The source code may not be usable for intellectual-property or licensing reasons, and
the system may be reimplemented, possibly by a different AI model. A reimplementer needs
data structures, interfaces and algorithms in a form both people and models can use, and
must not depend on reading the current code.

## Decision

| Aspect | Choice | Why |
|---|---|---|
| Location | `docs/spec/`, self-contained; CI refuses links out of it and names of our paths | It can be handed over alone |
| Content | Behaviour only: no code excerpts, file or function names | Clean room |
| Data | JSON Schema, one file per type | Readable by people, checkable by tools, understood by models |
| Operations | Neutral signatures with pre- and postconditions and errors | Language-neutral |
| Algorithms | Numbered pseudocode with worked examples | Unambiguous without code |
| Diagrams | Mermaid, where they replace prose | Renders on the project site; text that models read |
| Rule markers | **[Required]**, **[Incidental]**, **[Open]** per rule | A spec read off one implementation otherwise turns its accidents into requirements |
| Proof | Language-neutral JSON fixtures, run in CI against the client, the mock (TypeScript) and the service (Python) | The spec cannot drift unnoticed; a reimplementation can prove itself |
| Size | Small files per slice, an index saying what to read in what order | Fits a model's context; easy review on a tablet |
| State | Stateful behaviour as HTTP scenarios: request sequences against a fresh service, run on the mock and the service | Covers flows (import, delete, re-import, tags) that single calls cannot |
| Upkeep | A PR that changes a slice's sources updates the slice, or one of them where several describe a file (`tools/check-spec.mjs`, mapping in `tools/spec/slices.json`) | Documentation travels with the change |

## Consequences

- The pilot slice (Filter Builder) found undecided behaviour, now recorded as open
  questions rather than rules, among them comparison with null (OQ-01).
- Writing the specification from the current code may carry the same IP concern; that is
  for the owner to settle and does not block the work.
- Every part of the application now has a slice (14 slices). Where the mock and the
  service disagree, the fixture records one side as **[Open]**, the other runner marks
  it as a strict expected failure, and an open question asks which is right.
- Two mock defects found by the scenarios were fixed (absent annotation times, a start
  without an end).
- The owner answered all 22 open questions on 17 December 2026. The service and the mock
  now follow the decisions, so no fixture is open and no runner expects a failure.
