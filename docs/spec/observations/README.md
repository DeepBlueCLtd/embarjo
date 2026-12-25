# Observation queries

Panels get trip data by querying `observations` (raw rows, one per sensor pack reading) or one of the four
overview-level collections (buckets, see [levels](../levels/README.md)). This slice covers
the query parameters, paging, output formats and run variants. Filters are in the
[Filter Builder](../filter-builder/README.md) slice.

Traces to FR-05, FR-28, FR-31, FR-34, AR-05, AR-08.

```mermaid
sequenceDiagram
  participant C as Client data layer
  participant S as Service
  C->>S: GET or POST /collections/{c}/items?dataset&datetime&properties&f=arrow…
  S->>S: check parameters (order of OBS-02)
  S->>S: select the time range, apply the filter
  S-->>C: rows or buckets + x-uuv-number-matched (+ x-uuv-filter-mode on levels)
```

## Request

- **OBS-01 [Required]** `GET /collections/{c}/items` (no filter) or `POST` with a CQL2-JSON
  filter as body, where `{c}` is `observations` or a level collection. Query parameters:

  | Parameter | Meaning | Default |
  |---|---|---|
  | `dataset` | Dataset id | required |
  | `datetime` | Instant or interval `start/end`; either end may be empty or `..` (open) | whole trip |
  | `variant` | Run variant id (FR-28) | the full run |
  | `properties` | Comma-separated parameter names | all |
  | `limit` | Integer 1 to 200 000 | 10 000 |
  | `offset` | Items to skip | 0 |
  | `f` | `json` or `arrow` | `json` |
  | `sortby` | `time` or `+time` (alone or followed by `,pack` / `,+pack`) | time, then pack |
  | `filter-lang` | With POST: `cql2-json` only | |
  | `raw-filter` | `true` for exact filtering on a level (LVL-10) | false |

- **OBS-02 [Required]** Checks, in order, each a 400 unless stated: `dataset` missing →
  `MissingParameter`; `limit` not an integer from 1 to 200 000 → `InvalidParameter`; `f`
  other than `json` or `arrow` → `InvalidParameter`; `sortby` other than `time`/`+time`, alone or followed by
  `pack`/`+pack` → `InvalidParameter`; POST with `filter-lang` other than `cql2-json` → `InvalidParameter`;
  POST body not JSON → `InvalidBody`; GET with a `filter` parameter →
  `UnsupportedFilterLanguage`; `raw-filter=true` on `observations` → `InvalidParameter`;
  unknown or deleted dataset → **404** `NotFound`; a `properties` name not in the dataset
  (other than `time`, `geometry`, `pack`) → `UnknownProperty`; the filter (FB-30); a malformed
  `datetime` → `InvalidParameter`; unknown `variant` → **404** `NotFound`; dataset not built
  yet → **409** `NotBuilt`; `raw-filter` over a window longer than 31 days → 400
  `WindowTooLong`. The window is measured within the trip: an open or absent end is the
  trip's first or last row, so a trip shorter than 31 days is never refused.
- **OBS-03 [Required]** `datetime` instants are ISO 8601. An instant without a zone is UTC,
  never the local zone. An instant `t` means the interval `[t, t]`.

## Selecting

- **OBS-04 [Required]** Raw rows: those with `start ≤ time ≤ end`, ordered by time then
  pack id, then the filter. Every pack is returned; a filter on `pack` (FB rules) keeps
  some. Levels: the buckets (one per pack per bucket start) that overlap the interval,
  that is `start − s < bucket_start ≤ end` (for any `start`, on a whole second or not), ordered by bucket start then pack id, then the
  filter (bucket or exact mode; in bucket mode an area filter keeps every bucket,
  [FB-41](../filter-builder/evaluation.md)). Row limits count rows of all packs together.
- **OBS-05 [Required]** `x-uuv-number-matched` gives the number of items after the filter
  and before paging. Paging returns items `offset … offset + limit − 1`. With `f=json`, a
  `next` link (the same request with `offset + limit`) is present while more remain.
- **OBS-06 [Required]** A variant query reads that variant's stored rows and levels,
  which cover only the variant's window; derived parameters are the variant's, measured
  ones and the climatology comparison are the full run's.
- **OBS-11 [Required]** A query is answered from the rows or buckets of its window: its
  cost does not grow with the part of the trip outside the window, and the first query
  about a dataset costs no more than a later one. Nothing of a dataset is held between
  queries. The rows of a window need not be held together either: the filter, the count
  of OBS-05 and the page are worked out a batch at a time, and the answer is that of the
  window handled in one piece.

## Formats

- **OBS-07 [Required]** `f=json`: a GeoJSON `FeatureCollection` with `numberMatched`,
  `numberReturned` and `links`. Raw feature: id `"{dataset}:{pack}:{time}"` (time in
  seconds, as the shortest number text), Point geometry `[lon, lat]`, properties
  `dataset`, `time` (UTC text), `pack` and each selected parameter (`null` when missing).
  Bucket feature: id `"{dataset}:{pack}:{seconds}:{bucket_start}"`, geometry at the
  bucket's mean position, properties `dataset`, `bucket_start`, `bucket_seconds`, `pack`,
  `n`, then per parameter the
  statistic columns of LVL-04 (`{name}_counts` as an object).
- **OBS-08 [Required]** `f=arrow`: an Apache Arrow IPC stream
  (`application/vnd.apache.arrow.stream`), one record batch per response. Raw columns:
  `time` (timestamp, ms, UTC), `pack` (utf8), `lon`, `lat` (float64), then each selected
  parameter (float64 with nulls, or utf8). Level columns: `bucket_start` (timestamp ms
  UTC), `pack` (utf8), `bucket_seconds`, `n` (int32), `lon`, `lat`, then the statistic
  columns; `{name}_counts`
  is JSON text. This is the client's default format.
- **OBS-09 [Required]** The selected parameters default to all of the dataset's
  parameters, in the dataset's order; with `properties`, those named, in that order
  (`time`, `pack` and `geometry` are always present and are not repeated).

## Client side

- **OBS-10 [Required]** The client gathers the parameters every panel of a context needs,
  sorted, and sends one query per context for the context's effective window
  (contexts slice), resolution (LVL-08) and filter (FB-20), with `f=arrow` and
  `limit=200000`. Identical queries are not repeated; queries run one at a time. Missing
  numbers become not-a-number in the client. Panels split the rows by pack: the timeline, the scatter plot and
  data table show the packs the analyst ticks (all by default) and colour by pack; the map
  and statistics use one chosen pack (the first in id order by default), since every pack
  rides on the same vehicle and mixing packs would count each moment once per pack.

## Fixtures

| File | Operation |
|---|---|
| [datetime.json](fixtures/datetime.json) | `parseDatetime(value)`: `result` is `[start, end]` in seconds (`null` for an open end), or `error` |
| [http.json](fixtures/http.json) | `httpExchange` (as in the API slice) for parameter checks that need no data |
