# Data structures

```mermaid
classDiagram
  class FilterChip {
    id: string
    context: string
    label: string
    expr: Expression
    enabled: boolean
    source: builder | slider
  }
  class Query {
    combinator: and | or
    negate: boolean
  }
  class Condition {
    parameter: string
    op: string
    value: string
    value2: string
  }
  class QueryableProperty {
    type: string
    title: string
  }
  FilterChip "1" --> "1" Expression : holds
  Query "1" *-- "0..*" Condition : conditions (items)
  Query "1" *-- "0..*" Query : conditions (nested groups)
  Query ..> Expression : buildExpression
  Expression ..> Query : readExpression
  Condition ..> QueryableProperty : parameter names one
```

| Type | Schema | Notes |
|---|---|---|
| Condition | [condition.schema.json](schemas/condition.schema.json) | Values are kept as the text the analyst typed. `value2` is used only by `between`. |
| Query | [query.schema.json](schemas/query.schema.json) | What the builder popup edits. Its items (at least one) are conditions or nested groups, which are queries themselves, to any depth (FB-08). Never stored: a chip stores only its expression and label. |
| Expression | [expression.schema.json](schemas/expression.schema.json) | CQL2-JSON. The schema covers the subset this slice produces and evaluates. |
| FilterChip | [filter-chip.schema.json](schemas/filter-chip.schema.json) | Belongs to one context; lives in the saved view. |
| QueryableProperty | [queryable.schema.json](schemas/queryable.schema.json) | One entry of a trip's queryables, as the service publishes it. |

## Expression shape

An expression is `{"op": <operator>, "args": [<operand>, …]}`. An operand is a property
reference `{"property": <name>}`, a number, a string, a list of those (for `in`), or
another expression. Examples:

```json
{ "op": ">", "args": [{ "property": "depth" }, 20] }
{ "op": "between", "args": [{ "property": "depth" }, 10, 40] }
{ "op": "in", "args": [{ "property": "label" }, ["calm", "rough"]] }
{ "op": "isNull", "args": [{ "property": "temp" }] }
{ "op": "not", "args": [{ "op": "or", "args": [
  { "op": "<", "args": [{ "property": "depth" }, 5] },
  { "op": "isNull", "args": [{ "property": "temp" }] }
] }] }
```

## Envelopes (service side)

| Envelope | Built from | Rows | Buckets |
|---|---|---|---|
| Interval `[lo, hi]` | Numeric parameter | `lo = hi = value` | `lo = min`, `hi = max` |
| Set of strings | Text or categorical parameter | One value | Every value present |
| Null | No value (missing, empty or not-a-number) | | Bucket with no values |

A bucket's interval or set also carries one flag, *some rows have no value*: true when the
bucket holds fewer values of the parameter than rows (LVL-04). Rows never carry it.
