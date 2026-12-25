# Overview levels and resolution

A trip can hold millions of rows. Each dataset therefore also stores four *overview
levels*, summaries in fixed time buckets, and the client asks for raw rows only when the
window is short enough. This slice covers how levels are built and which resolution a
query uses; how they are queried is in [observations](../observations/README.md).

Traces to AR-05, FR-31, FR-34.

```mermaid
flowchart LR
  W[Window w seconds, p packs] --> A{w × p ≤ 200 000?}
  A -- yes --> RAW[Raw rows]
  A -- no --> B{"⌈w / 10⌉ × p ≤ 200 000?"}
  B -- yes --> L10[10 s level]
  B -- no --> C{"⌈w / 60⌉ × p ≤ 200 000?"}
  C -- yes --> L1m[1 min level]
  C -- no --> D{"⌈w / 600⌉ × p ≤ 200 000?"}
  D -- yes --> L10m[10 min level]
  D -- no --> L1h[1 h level]
```

## Levels

- **LVL-01 [Required]** Four levels: `observations-10s`, `observations-1m`,
  `observations-10m`, `observations-1h`, with buckets of 10, 60, 600 and 3600 seconds.
  They are built after models and the climatology comparison have run, over measured and
  derived parameters alike, and stored with the dataset.
- **LVL-02 [Required]** Levels are built **per pack**: a row of pack `k` at time `t`
  (seconds since 1970-01-01 UTC) belongs to pack `k`'s bucket starting at
  `floor(t / s) × s`. Only buckets holding at least one row exist; buckets are ordered by
  start, then pack id. Packs are never mixed in one bucket.
- **LVL-03 [Required]** Per bucket: `bucket_start`, `pack`, `bucket_seconds`, `n` (rows in it) and
  a position: the arithmetic mean of latitudes and the circular mean of longitudes
  (`atan2(Σ sin, Σ cos)` in degrees, so a track across ±180° does not average to 0).
- **LVL-04 [Required]** Per parameter, by kind (missing values are ignored; a bucket with
  no value has missing statistics):

  | Kind | Stored as | Statistics |
  |---|---|---|
  | continuous | `{name}_min`, `{name}_max`, `{name}_mean` | minimum, maximum, arithmetic mean |
  | circular (degrees) | `{name}_cmean`, `{name}_cspread` | circular mean and spread (LVL-05) |
  | categorical or text | `{name}_mode`, `{name}_counts` | most common value and a map value → count (LVL-06) |

  A numeric parameter without a kind is continuous. Each bucket also keeps, per
  parameter, how many of its rows have a value (for a categorical parameter, the sum of
  its counts). It is not part of any response; filtering uses it to tell a bucket in which
  some rows have no value (FB-38).
- **LVL-05 [Required]** Circular statistics over the finite values `d₁…dₙ` in degrees:
  `S = Σ sin dᵢ`, `C = Σ cos dᵢ`, `R = √(S² + C²) / n`. Mean = `atan2(S, C)` in degrees,
  rounded to 6 decimals and brought into `[0, 360)`; spread = `1 − R`, rounded to 6
  decimals. No values: both missing. When values cancel exactly (`S = C = 0`) the mean is
  `0` **[Incidental]**.
- **LVL-06 [Required]** Mode and counts: count each value that is neither missing nor the
  empty string. The mode is the value with the highest count; ties go to the value that
  sorts first by character code. No values: mode missing, counts `{}`.
- **LVL-07 [Required]** On a level, a circular parameter's filter envelope is the whole
  circle `[0, 360]` whenever the bucket has a value (so bucket filtering keeps every such
  bucket), and a categorical parameter's envelope is the set of values present. See the
  Filter Builder slice, FB-38.

## Choosing a resolution

- **LVL-08 [Required]** For a window of `w` seconds over a dataset of `p` packs the
  client uses raw rows if `w / interval × p ≤ 200 000`, where `interval` is the recorder
  interval, 1 s (so about 55 hours for one pack, 28 hours for two); otherwise the finest
  level with `⌈w / s⌉ × p ≤ 200 000`; otherwise the 1 h level. Rows and buckets are
  counted across all packs requested.
  Recorders log at 1 Hz; the interval is one named value so faster data can be allowed
  later, but supporting it is not required.
- **LVL-09 [Required]** Every panel states its resolution (raw or the level) and keeps its
  y-axis range when the resolution changes.
- **LVL-10 [Required]** Exact filtering on a level (`raw-filter=true`) filters raw rows
  first and then summarises the kept rows with LVL-02 to LVL-06; it is offered for windows
  of at most 31 days. Longer windows filter the buckets (FB-38) and say so (FB-22).
- **LVL-11 [Required]** Levels may be built as the rows arrive, a slice at a time
  ([import](../import/README.md), IMP-21), and exact filtering (LVL-10) likewise. Every
  bucket is still built from all of its rows, so each bucket of each level is that of
  LVL-02 to LVL-06 applied to the whole trip. **[Incidental]** Rows are held back until
  the one-hour bucket they fall in is complete, which completes the shorter buckets too.

## Fixtures

| File | Operation |
|---|---|
| [resolution.json](fixtures/resolution.json) | `chooseResolution(windowSeconds, packs)`: `packs` defaults to 1; `result` is the collection id |
| [bucket-start.json](fixtures/bucket-start.json) | `bucketStart(t, seconds)` |
| [circular.json](fixtures/circular.json) | `circularStats(degrees)`: `result` is `{cmean, cspread}` |
| [mode.json](fixtures/mode.json) | `modeWithCounts(values)`: `result` is `{mode, counts}` |
| [build-level.json](fixtures/build-level.json) | `buildLevel(seconds, rows, kinds)`: `rows` holds `time`, `lat`, `lon`, optionally `pack`, and named parameter columns (`null` for missing); `result` is the list of buckets, each with `start`, `n`, `lat`, `lon`, `pack` (when given) and per parameter its statistics |
