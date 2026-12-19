# Builder and chips

Rules FB-01 to FB-23. Operation signatures are in [interfaces.md](interfaces.md); data
types in [data.md](data.md).

## What the builder offers

- **FB-01 [Required]** The parameters offered are the queryables of the context's trip,
  except `time` and `geometry`, in the order the service lists them. `pack` is offered
  as a text parameter, so a filter can keep some packs (`pack = "pack2"`, `pack in …`).
  With none (no trip open), the builder says so and cannot add conditions.
- **FB-02 [Required]** A parameter is *numeric* when its queryable `type` is `number` or
  `integer`; every other parameter is *text*.
- **FB-03 [Required]** Operators offered (`operatorsFor`):

  | Kind | Operators, in this order |
  |---|---|
  | Numeric | `>` `>=` `<` `<=` `=` `<>` `between` `isNull` |
  | Text | `=` `<>` `in` `like` `isNull` |

  The order is **[Incidental]**.
- **FB-04 [Required]** `between`, `in` and `like` are offered only when the service's
  conformance list includes CQL2 *advanced comparison operators*.
- **FB-05 [Incidental]** Operator labels (`operatorLabel`): `isNull` → "is empty", `<>` →
  "≠", `>=` → "≥", `<=` → "≤"; any other operator is shown as itself.
- **FB-06 [Required]** A new condition takes the first parameter, operator `>` if it is
  numeric or `=` if text, and empty values.
- **FB-07 [Required]** Changing a condition's parameter keeps its operator if the new
  parameter's kind offers it, otherwise takes the first operator of that kind (FB-03).
- **FB-08 [Required]** A query has at least one *item*, a combinator (`and` or `or`)
  applying between all its items, and a *negate* flag for the whole. An item is a
  condition or a *group*: a nested query with its own items, combinator and negate flag,
  to any depth. The last item of a query or group cannot be removed; a group can be
  removed from the query or group that holds it. A new group starts with one new
  condition (FB-06) and the opposite combinator to the one that holds it **[Incidental]**.
  Values stay as typed text until the expression is built.

## Checking a condition

- **FB-09 [Required]** A condition can be applied only when `checkCondition` returns
  `null`, and a query only when every condition can. The problems, checked in this order:

  1. No parameter → "Choose a parameter".
  2. Operator `isNull` → no problem (values are ignored).
  3. `trim(value)` is empty → "Enter a value".
  4. Operator `in`: if any item of `split(value, ",")`, trimmed, is empty → "Remove the
     empty item"; if numeric and any item is not `isNumberText` → "Values must be
     numbers"; otherwise no problem.
  5. Operator `between`: `trim(value2)` empty → "Enter an upper value"; either value not
     `isNumberText` → "Values must be numbers"; lower above upper → "The lower value is
     above the upper". Equal bounds are allowed.
  6. Numeric and value not `isNumberText` → "The value must be a number".
  7. Otherwise no problem.

  The wording is **[Incidental]**; which inputs are refused is **[Required]**. The popup
  shows a condition's problem only once a value has been typed **[Incidental]**.
- **FB-10 [Required]** Numbers are accepted in the decimal grammar of
  [conventions.md](../conventions.md#pseudocode), with surrounding spaces. Today the
  number parser also accepts hexadecimal, octal and binary forms such as `0x10`
  **[Incidental]**: an implementation may refuse them. `Infinity` and `NaN` are refused.

## Building the expression

- **FB-11 [Required]** `buildExpression(query, isNumeric)`:

  1. For each item, in order, make a part. A group's part is `buildExpression` of the
     group (recursively). For a condition `c`:
     - `isNull` → `{op: "isNull", args: [P]}`, where `P = {property: c.parameter}`.
     - `between` → `{op: "between", args: [P, toNumber(c.value), toNumber(c.value2)]}`.
     - `in` → `{op: "in", args: [P, L]}`, where `L` is `split(c.value, ",")` with each
       item trimmed, and converted by `toNumber` if the parameter is numeric.
     - any other operator → `{op: c.op, args: [P, V]}`, where `V` is `toNumber(c.value)`
       if numeric, otherwise `c.value` exactly as typed (not trimmed) **[Incidental]**.
  2. One part → that part. Several → `{op: query.combinator, args: parts}`.
  3. If `query.negate` → wrap: `{op: "not", args: [result]}`.
- **FB-12 [Required]** Text literals are case-sensitive and sent unchanged; a filter on a
  text value never changes the value's case.
- **FB-13 [Required]** A query or group with one item produces no `and`/`or` node.

**Worked example.** Conditions *depth between "10" and "40"* (numeric) and *label in
"calm, rough"* (text), combinator `or`, negate on:

```json
{ "op": "not", "args": [{ "op": "or", "args": [
  { "op": "between", "args": [{ "property": "depth" }, 10, 40] },
  { "op": "in", "args": [{ "property": "label" }, ["calm", "rough"]] }
] }] }
```

## Describing the query

- **FB-14 [Incidental]** `describeQuery(query, title)` gives the chip's plain-text label:
  each condition as `title op value`, or `title value…value2` for `between`, `title in
  {value}` for `in`, `title is empty` for `isNull`; values as typed and operators as
  written in the expression (not FB-05 labels); each group bracketed as `(…)` and prefixed
  `NOT ` when negated; joined by ` AND ` or ` OR `; the whole prefixed `NOT ` when
  negated. The label does not bracket a negated group, so it can read
  ambiguously; the chip itself draws its parts as tokens with brackets (FB-18).

## Reading an expression back

- **FB-15 [Required]** `readExpression(expr)` turns an expression back into a query, or
  returns `null` if the builder could not have made it:

  Read the expression as an *item*:

  1. `not` with exactly one argument, an expression: read that argument as an item. If it
     is a group without negate, set its negate; otherwise the result is a group holding
     just that item, combinator `and`, negate set.
  2. `and` or `or`: there must be at least one argument and every argument must read as
     an item; the result is a group of them with that combinator, negate clear.
  3. Otherwise the expression must be a *condition shape* (below).

  If any part fails, the result is `null`. A group read at the top is the query; a single
  condition at the top is a query of that one condition, combinator `and`.

  A **condition shape** has a property reference as its first argument and one of:
  `isNull` with exactly one argument; `between` with exactly three, the last two numbers
  or strings; `in` with exactly two, the second a list of numbers or strings (value: items
  as text joined by `", "`); `>` `>=` `<` `<=` `=` `<>` `like` with exactly two, the second
  a number or string. Numbers become text by `numberText`. Anything else (booleans, `null`,
  property-to-property, other operators) is not a condition shape.
- **FB-16 [Required]** Round trip: for any query the builder accepts,
  `readExpression(buildExpression(q))` equals `q` except that numbers are normalised
  (`"5.0"` reads back as `"5"`), `in` lists read back joined by `", "`, and a single
  condition's combinator reads back as `and`, and a group of one item that is not
  negated reads back as that item (FB-13 builds no node for it).

## Chips

```mermaid
stateDiagram-v2
  [*] --> Enabled: Add filter (builder) or move a slider
  Enabled --> Disabled: untick
  Disabled --> Enabled: tick
  Enabled --> Enabled: Save changes (builder chips only)
  Disabled --> Disabled: Save changes
  Enabled --> [*]: remove
  Disabled --> [*]: remove
```

- **FB-17 [Required]** A chip holds an id, its context, a label, the expression, an enabled
  flag and its source. Adding appends a new chip, enabled, with a new unique id. Saving an
  edit replaces the chip in place, keeping its id, position and enabled flag. The context
  can be changed while editing.
- **FB-18 [Required]** A chip can be edited (by its edit control or a double-click) only
  when its source is `builder` and `readExpression` of its expression is not `null`. Other
  chips can still be switched off or removed. An editable chip is drawn as tokens:
  `NOT`, an opening bracket if negated with more than one item, then per item: for a
  condition the parameter's title, the FB-05 operator label and the value(s); for a group
  `NOT` if negated, then its items in brackets, with any group inside it folded to
  `(…n)` (*n* its item count). `AND`/`OR` stand between items. Its border has its context's colour; the context's name is shown when there
  is more than one context.
- **FB-19 [Required]** Removing a slider-made chip also removes its slider. Unticking a
  chip excludes it from the context's filter without removing it.
- **FB-20 [Required]** `combineChips(chips, contextId)`: take the chips whose context is
  `contextId` and that are enabled, in chip order. None → `null` (no filter). One → its
  expression. Several → `{op: "and", args: [their expressions]}`.

## Sending the filter

- **FB-21 [Required]** A data query for a context with a filter is sent as
  `POST /collections/{collection}/items` with the expression as the JSON body and query
  parameter `filter-lang=cql2-json`; without a filter, as `GET`. On an overview level, the
  query also asks for exact filtering (`raw-filter=true`) when the context's *exact
  filtering* setting is on and the window is at most 31 days.
- **FB-22 [Required]** When a context's data comes from an overview level with a filter
  and without exact filtering, its panels show a warning, set apart from the status line:
  the filter ran on summaries, whole time buckets are kept so some rows shown may not
  match, and narrowing to 31 days or less with exact filtering on checks every row. Short
  excursions are never missed, because each bucket keeps its minimum and maximum (FB-38).

## Editing groups

```mermaid
flowchart LR
  L["Chips of the open level"] -->|condition chip| E["Edit card"]
  L -->|group chip| G["That group's chips"]
  G -->|path back| L
```

- **FB-23 [Required]** The popup edits one level at a time, as chips: one chip per item of
  the open query or group, its combinator between them and its negate flag. A condition
  chip opens a small edit card for that condition. A group chip shows the group's items in
  brackets, preceded by `NOT` when negated; opening it shows its own chips, with a path
  back to each enclosing level. Groups inside a group chip are folded to a count.
