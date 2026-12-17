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

- **FB-30 [Required]** `validateFilter(filter, queryables, allowTemporal)` checks, in
  this order, and stops at the first failure:

  1. The filter is not an object with `op` (a string) and `args` (a list) → `InvalidFilter`.
  2. Walking the expression depth-first, left to right, the first operator that is not
     supported → `UnsupportedOperator`, naming it. Supported: `and or not = <> < <= > >=
     isNull like between in + - * / s_intersects`, plus the temporal operators `t_intersects
     t_before t_after t_during t_overlaps t_contains` only where `allowTemporal` (never
     for trip data).
  3. Walking again, the first property reference whose name is not a queryable →
     `UnknownProperty`, naming it.

  Each failure is HTTP 400 with that `code`. Unsupported operators are checked across the
  whole expression before any property.

## Values

- **FB-31 [Required]** On a row, a parameter's value is a number, a string or *null*. A
  missing value and a numeric not-a-number are *null*; an empty string is a string. Literals:
  a number is a number, a string is a string. **[Incidental]** A boolean literal is treated
  as the string `"true"` or `"false"`.

## Row semantics (exact)

On raw rows every predicate is plainly true or false; a row is kept when the filter is
true. `v` is the parameter's value, `x` a literal.

- **FB-32 [Required]** Comparison `= <> < <= > >=`:
  - If `v` or `x` is null → false (see OQ-01).
  - Both numbers → numeric comparison.
  - Both strings → `=` and `<>` by exact equality; `< <= > >=` by ordinal (character code)
    order **[Incidental]** (OQ-03).
  - A number with a string → false **[Incidental]**.
- **FB-33 [Required]** `like(v, pattern)`: true when `v` is a string and the *whole* of `v`
  matches `pattern`, where `%` matches any run of characters (including none and line
  breaks), `_` matches exactly one character, and every other character matches itself,
  case-sensitively. There is no escape character. False when `v` is not a string or the
  pattern is not a string literal.
- **FB-34 [Required]** `between(v, lo, hi)` is `v >= lo` and `v <= hi` (both ends
  included), with FB-32's rules.
- **FB-35 [Required]** `in(v, list)`: if `v` is a string, true when `list` contains an
  equal string; if `v` is a number, true when `list` contains an equal number; if `v` is
  null, false.
- **FB-36 [Required]** `isNull(v)` is true exactly when `v` is null (FB-31).
- **FB-37 [Required]** `and` is true when every argument is true; `or` when any is; `not`
  inverts. Logic is two-valued (OQ-01): `not(depth > 20)` keeps rows with no depth.

## Bucket semantics (overview levels, over-inclusive)

- **FB-38 [Required]** Each predicate is evaluated on an envelope ([data.md](data.md#envelopes-service-side))
  to a pair *(could, must)*: whether it holds for **some** value in the envelope and
  whether it holds for **all**. A bucket is kept when `could` is true. On a row the two
  are equal, so row semantics are the special case. Numeric envelope `[a, b]` against a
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
  could if `S ≠ {x}`, must if `x ∉ S`; ordering operators and `like` could if some member
  satisfies, must if every member does; `in(list)` could if `S` meets the list's strings,
  must if `S` is inside them. On a numeric envelope, `in` is the `or` of `=` with each
  item. `between` combines `>=` and `<=` with *and* below. `isNull`
  holds (both) exactly when the envelope is null; every other predicate on a null envelope
  is (false, false). Logic:

  | | could | must |
  |---|---|---|
  | `and` | all could | all must |
  | `or` | any could | any must |
  | `not p` | not `p.must` | not `p.could` |

  **Worked example.** Bucket depth `[10, 30]`, label `{calm, rough}`; filter
  `depth > 25 and label = "calm"`. `depth > 25`: could (30 > 25), not must. `label =
  "calm"`: could, not must. `and`: could → **kept**, though no single row may match both.
- **FB-39 [Required]** Responses from overview levels report the filter mode used:
  `bucket` (FB-38) or `exact` (raw rows filtered first, then summarised). Exact filtering
  of a window longer than the limit (OQ-05) is refused with 400.
