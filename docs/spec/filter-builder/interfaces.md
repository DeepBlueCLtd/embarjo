# Interfaces

Each operation is named as the fixtures name it. Names are this specification's, not
requirements on an implementation's code: any structure is fine if the behaviour matches.

```mermaid
flowchart LR
  subgraph Client
    OF[operatorsFor] --> CC[checkCondition] --> BE[buildExpression]
    BE --> DQ[describeQuery]
    RE[readExpression]
    CB[combineChips]
  end
  subgraph Service
    VF[validateFilter] --> ER[evaluateRows]
    VF --> EB[evaluateBuckets]
  end
  BE -->|chip expression| CB -->|HTTP body| VF
  CB -.->|chip expression| RE
```

## Client side

### `operatorsFor(numeric: boolean, advanced: boolean) -> List<string>`
Operators to offer for a parameter (FB-03, FB-04). `advanced` is whether the service
declares advanced comparison operators. Fixtures: [operators-for.json](fixtures/operators-for.json).

### `operatorLabel(op: string) -> string`
Display label (FB-05). Fixtures: [operator-label.json](fixtures/operator-label.json).

### `checkCondition(condition: Condition, numeric: boolean) -> string?`
- Returns `null` when the condition can be applied, otherwise the first problem (FB-09).
- Never fails. Fixtures: [check-condition.json](fixtures/check-condition.json).

### `buildExpression(query: Query, isNumeric: (parameter) -> boolean) -> Expression`
- Pre: `checkCondition` is `null` for every condition; at least one condition.
- Post: the result matches `expression.schema.json`; `readExpression` of it gives the
  query back as FB-16 states.
- Behaviour: FB-11 to FB-13. Fixtures: [build-expression.json](fixtures/build-expression.json),
  where `isNumeric` is given as the list `numericParameters`.

### `describeQuery(query: Query, title: (parameter) -> string) -> string`
Label for a chip (FB-14). Fixtures: [describe-query.json](fixtures/describe-query.json),
where `title` is given as the map `titles` (a parameter not in it is its own title).

### `readExpression(expr: Expression) -> Query?`
- Returns `null` for anything the builder could not have made (FB-15); never fails.
- Fixtures: [read-expression.json](fixtures/read-expression.json).

### `combineChips(chips: List<FilterChip>, contextId: string) -> Expression?`
The filter sent for a context (FB-20). Fixtures: [combine-chips.json](fixtures/combine-chips.json).

## Service side

### `validateFilter(filter: any, queryables: List<string>, allowTemporal: boolean) -> Expression`
- Errors: `InvalidFilter`, `UnsupportedOperator`, `UnknownProperty`, each HTTP 400 (FB-30).
- Fixtures: [validate-filter.json](fixtures/validate-filter.json), `expect` is `result: "ok"`
  or `error: <code>`. `allowTemporal` is false unless given.

### `evaluateRows(columns, rows, filter) -> List<integer>`
- `columns` maps each parameter to `"number"` or `"text"`; `rows` is a list of records
  (a missing key or `null` is null). Returns the zero-based indices of kept rows, in order
  (FB-31 to FB-37).
- Pre: `filter` passed `validateFilter` with the parameters as queryables.
- Fixtures: [evaluate-rows.json](fixtures/evaluate-rows.json), `expect` is `matches`.

### `evaluateBuckets(columns, buckets, filter) -> List<integer>`
- Each bucket maps a parameter to `{min, max}` (numbers), `{values: [...]}` (text), or
  `null`; `gaps: true` beside the first two says some rows of the bucket have no value.
  Returns the indices of kept buckets (FB-38).
- Fixtures: [evaluate-buckets.json](fixtures/evaluate-buckets.json), `expect` is `kept`.

## HTTP

| Request | Body | Response |
|---|---|---|
| `GET /collections/{c}/items?dataset=…&datetime=…` | none | Rows or buckets, no filter |
| `POST /collections/{c}/items?…&filter-lang=cql2-json[&raw-filter=true]` | Expression | Matching rows or buckets. On overview levels the header `x-uuv-filter-mode` is `bucket` or `exact` (FB-39). Header `x-uuv-number-matched` gives the count. |
| `GET /conformance` | | `conformsTo` list; advanced comparison is `http://www.opengis.net/spec/cql2/1.0/conf/advanced-comparison-operators` |
| `GET /collections/{c}/queryables` | | JSON Schema `properties`, one per parameter (`queryable.schema.json`) |
