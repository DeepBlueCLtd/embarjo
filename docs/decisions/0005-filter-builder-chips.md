# 0005. Chips for the Filter Builder

**Status:** Accepted by the owner, 17 December 2026.
**Decides:** how a person sees and edits a query in the Filter Builder (SRD FR-32), out of
the five designs compared in the query lab blog post (`docs/blog/query-builders.md`).

## Context

The Filter Builder shows each filter as a chip and edits it in a popup. A chip can hold
only one level of AND or OR. The query lab built five designs over one query model:
chips, rule groups, a typed CQL2 query, filter/flow and facets. It compared them on
expressiveness, space, learnability, speed for experts and use on a tablet.

## Decision

The Filter Builder keeps **chips**, extended as the query lab's chips design:

```mermaid
flowchart LR
  Row["Line of chips: one per condition or group"] -->|tap a condition| Card["Small edit card"]
  Row -->|tap a group| Group["The group's own line of chips"]
  Group -->|breadcrumb| Row
```

| Aspect | Choice |
|---|---|
| Condition | One chip, drawn as its parts (parameter, operator, value) |
| Combining | One AND/OR per line, shown between chips and switched by tapping it; NOT per line |
| Group | One chip, drawn as a bracketed row of its conditions, such as `( Sensor = Sonar AND Depth > 150 )`, with NOT in front when negated |
| Nesting | Any depth; a group inside a group chip shows folded as `(…n)`; tapping a group opens its own line, one level at a time, with a breadcrumb back |
| Editing a condition | A small card for the tapped chip |

The other four designs are **not adopted**:
- **Rule groups:** not adopted for the Filter Builder.
- **Typed query:** not adopted for the Filter Builder.
- **Filter/flow:** not adopted for the Filter Builder.
- **Facets:** remain only as they already exist in the parameter slider panel (FR-33).

The query lab stays published with the blog post, so any of the four can be revisited.

## Consequences

- Chips are the most compact design and work well on touch. They are also what analysts
  already have, so the change is an extension, not a replacement.
- The one-level limit goes. Implementing nesting is follow-up work. It needs:
  - FR-32's wording extended;
  - the Filter Builder slice of the system specification (`docs/spec/filter-builder/`)
    changed, since its rule for reading an expression back accepts only one level today;
  - the tour updated.
- Known costs carried forward from the comparison:
  - Opening a group hides the rest of the query.
  - Folded inner groups show deep queries only in part.
  - A busy line wraps.
- NOT on a group follows the three-valued rule already decided for missing values
  (`docs/spec/open-questions.md`, OQ-01): a row whose value is missing is unknown, and
  NOT of unknown does not match.
