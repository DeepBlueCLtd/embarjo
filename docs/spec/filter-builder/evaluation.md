# Evaluating a filter

Rules FB-30 to FB-39: how the service (and the browser mock, identically) validates a
filter and decides which rows or buckets it keeps.

```mermaid
flowchart TD
  F[Filter received] --> V{validateFilter}
  V -- error --> E[400 with code]
  V -- ok --> L{Collection?}
  L -- raw rows --> R[Evaluate per row: exact]
  L -- overview level --> X{raw-filter=true?}
  X -- yes --> RR[Filter raw rows, then summarise: mode exact]
  X -- no --> B[Evaluate per bucket envelope: keep if could match, mode bucket]
```

## Validation

- **FB-30 [Required]** `validateFilter(filter, queryables, allowTemporal, textQueryables)`
  checks, in this order, and stops at the first failure:

  1. The filter is not an object with `op` (a string) and `args` (a list) → `InvalidFilter`.
  2. Walking the expression depth-first, left to right, the first operator that is not
     supported → `UnsupportedOperator`, naming it. Supported: `and or not = <> < <= > >=
     isNull like between in + - * / s_intersects`, plus the temporal operators `t_intersects
     t_before t_after t_during t_overlaps t_contains` only where `allowTemporal` (never
     for trip data).
  3. Walking again, depth-first, left to right, the first of these, at each expression
     before its arguments:
     - `and` or `or` with fewer than two arguments → `InvalidFilter`.
     - `< <= > >=` or `between` with an argument that is a text literal or a property in
       `textQueryables` → `InvalidFilter`. Ordering applies to numbers and times only.
     - a property reference whose name is not a queryable → `UnknownProperty`, naming it.

  For trip data the text queryables are the categorical and text parameters; for
  annotations they are `note`, `tags`, `source` and `model`.

  Each failure is HTTP 400 with that `code`. Unsupported operators are checked across the
  whole expression before any property.

## Values

- **FB-31 [Required]** On a row, a parameter's value is a number, a string or *null*. A
  missing value and a numeric not-a-number are *null*; an empty string is a string. Literals:
  a number is a number, a string is a string. **[Incidental]** A boolean literal is treated
  as the string `"true"` or `"false"`.
  A row is one reading of one sensor pack, and a bucket summarises one pack, so `pack` is
  a text value like any other and a filter never compares one pack with another: a
  condition on a parameter tests each pack's rows on their own.

## Row semantics (exact)

On raw rows every predicate is true, false or **unknown** (SQL three-valued logic); a row
is kept only when the filter is true. `v` is the parameter's value, `x` a literal.

- **FB-32 [Required]** Comparison `= <> < <= > >=`:
  - If `v` or `x` is null → unknown.
  - Both numbers → numeric comparison.
  - Both strings → `=` and `<>` by exact equality (ordering on text is refused, FB-30).
  - A number with a string → false **[Incidental]**.
- **FB-33 [Required]** `like(v, pattern)`: true when `v` is a string and the *whole* of `v`
  matches `pattern`, where `%` matches any run of characters (including none and line
  breaks), `_` matches exactly one character, and every other character matches itself,
  case-sensitively. There is no escape character. Unknown when `v` is null; false when `v`
  is a number or the pattern is not a string literal.
- **FB-34 [Required]** `between(v, lo, hi)` is `v >= lo` and `v <= hi` (both ends
  included), with FB-32's rules.
- **FB-35 [Required]** `in(v, list)`: if `v` is a string, true when `list` contains an
  equal string; if `v` is a number, true when `list` contains an equal number; if `v` is
  null, unknown.
- **FB-36 [Required]** `isNull(v)` is true exactly when `v` is null (FB-31); never unknown.
- **FB-37 [Required]** Three-valued logic. `and` is false if any argument is false,
  otherwise unknown if any is unknown, otherwise true. `or` is true if any argument is
  true, otherwise unknown if any is unknown, otherwise false. `not` swaps true and false
  and keeps unknown. So `not(depth > 20)` drops rows with no depth; to keep them a user
  adds `or isNull(depth)`.

## Bucket semantics (overview levels, over-inclusive)

- **FB-38 [Required]** Each predicate is evaluated on an envelope ([data.md](data.md#envelopes-service-side))
  to a triple *(could, must, couldFalse)*: whether it is true for **some** value in the
  envelope, true for **all**, and false for **some**. A bucket is kept when `could` is
  true. Unknown is (false, false, false). On a row, true is (true, true, false) and false
  is (false, false, true), so row semantics are the special case. For a known result,
  `couldFalse` is not `must`. Numeric envelope `[a, b]` against a
  literal `x`:

  | Op | could | must |
  |---|---|---|
  | `=` | `a <= x <= b` | `a = b = x` |
  | `<>` | not (`a = b = x`) | `x < a` or `x > b` |
  | `<` | `a < x` | `b < x` |
  | `<=` | `a <= x` | `b <= x` |
  | `>` | `b > x` | `a > x` |
  | `>=` | `b >= x` | `a >= x` |

  Set envelope `S` against a string `x`: `=` could if `x ∈ S`, must if `S = {x}`; `<>`
  could if `S ≠ {x}`, must if `x ∉ S`; `like` could if some member matches, must if every
  member does; `in(list)` could if `S` meets the list's strings, must if `S` is inside
  them. On a numeric envelope, `in` is the `or` of `=` with each item. `between` combines
  `>=` and `<=` with *and* below. `isNull` is true when the envelope is null (and see below for a bucket in which only some rows have no value); every
  other predicate on a null (or empty) envelope is unknown. Logic:

  | | could | must | couldFalse |
  |---|---|---|---|
  | `and` | all could | all must | any couldFalse |
  | `or` | any could | any must | all couldFalse |
  | `not p` | `p.couldFalse` | not `p.could` and `p.couldFalse` | `p.could` |

  A bucket's envelope also says whether **some** of its rows have no value (it holds
  fewer values than rows). On such a bucket `isNull` is (could, not must, couldFalse):
  the bucket is kept by `isNull` and by `not isNull` alike. On a bucket with no value at
  all `isNull` is true; on a bucket where every row has a value it is false. Missing rows
  change no other predicate. So bucket filtering never leaves out a bucket that holds a
  matching row.

  **Worked example.** Bucket depth `[10, 30]`, label `{calm, rough}`; filter
  `depth > 25 and label = "calm"`. `depth > 25`: could (30 > 25), not must. `label =
  "calm"`: could, not must. `and`: could → **kept**, though no single row may match both.
- **FB-39 [Required]** Responses from overview levels report the filter mode used:
  `bucket` (FB-38) or `exact` (raw rows filtered first, then summarised). Exact filtering
  of a window longer than 31 days is refused with 400.
