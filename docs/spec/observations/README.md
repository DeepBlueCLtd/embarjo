# Observation queries

Panels get trip data by querying `observations` (raw paired rows) or one of the four
overview-level collections (buckets, see [levels](../levels/README.md)). This slice covers
the query parameters, paging, output formats and run variants. Filters are in the
[Filter Builder](../filter-builder/README.md) slice.

Traces to FR-05, FR-28, FR-31, FR-34, AR-05, AR-08.

> **Pending change.** Sensor pairing is being replaced by one row per sensor pack; the rules below describe today's behaviour until it is built. See [open questions](../open-questions.md#pending-change-sensor-packs-agreed-19-december-2026-not-yet-built).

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
  | `sortby` | Only `time` or `+time` | time order |
  | `filter-lang` | With POST: `cql2-json` only | |
  | `raw-filter` | `true` for exact filtering on a level (LVL-10) | false |

- **OBS-02 [Required]** Checks, in order, each a 400 unless stated: `dataset` missing →
  `MissingParameter`; `limit` not an integer from 1 to 200 000 → `InvalidParameter`; `f`
  other than `json` or `arrow` → `InvalidParameter`; `sortby` other than `time`/`+time` →
  `InvalidParameter`; POST with `filter-lang` other than `cql2-json` → `InvalidParameter`;
  POST body not JSON → `InvalidBody`; GET with a `filter` parameter →
  `UnsupportedFilterLanguage`; `raw-filter=true` on `observations` → `InvalidParameter`;
  unknown or deleted dataset → **404** `NotFound`; a `properties` name not in the dataset
  (other than `time`, `geometry`) → `UnknownProperty`; the filter (FB-30); a malformed
  `datetime` → `InvalidParameter`; unknown `variant` → **404** `NotFound`; dataset not built
  yet → **409** `NotBuilt`; `raw-filter` over a window longer than 31 days → 400
  `WindowTooLong`.
- **OBS-03 [Required]** `datetime` instants are ISO 8601. An instant without a zone is UTC,
  never the local zone. An instant `t` means the interval `[t, t]`.

## Selecting

- **OBS-04 [Required]** Raw rows: those with `start ≤ time ≤ end`, in time order, then the
  filter. Levels: the buckets that overlap the interval, that is
  `start − s < bucket_start ≤ end`, then the filter (bucket or exact mode).
- **OBS-05 [Required]** `x-uuv-number-matched` gives the number of items after the filter
  and before paging. Paging returns items `offset … offset + limit − 1`. With `f=json`, a
  `next` link (the same request with `offset + limit`) is present while more remain.
- **OBS-06 [Required]** A variant query reads that variant's stored rows and levels,
  which cover only the variant's window; derived parameters are the variant's, measured
  ones and the climatology comparison are the full run's.

## Formats

- **OBS-07 [Required]** `f=json`: a GeoJSON `FeatureCollection` with `numberMatched`,
  `numberReturned` and `links`. Raw feature: id `"{dataset}:{time}"` (time in seconds, as
  the shortest number text), Point geometry `[lon, lat]`, properties `dataset`, `time`
  (UTC text) and each selected parameter (`null` when missing). Bucket feature: id
  `"{dataset}:{seconds}:{bucket_start}"`, geometry at the bucket's mean position,
  properties `dataset`, `bucket_start`, `bucket_seconds`, `n`, then per parameter the
  statistic columns of LVL-04 (`{name}_counts` as an object).
- **OBS-08 [Required]** `f=arrow`: an Apache Arrow IPC stream
  (`application/vnd.apache.arrow.stream`), one record batch per response. Raw columns:
  `time` (timestamp, ms, UTC), `lon`, `lat` (float64), then each selected parameter
  (float64 with nulls, or utf8). Level columns: `bucket_start` (timestamp ms UTC),
  `bucket_seconds`, `n` (int32), `lon`, `lat`, then the statistic columns; `{name}_counts`
  is JSON text. This is the client's default format.
- **OBS-09 [Required]** The selected parameters default to all of the dataset's
  parameters, in the dataset's order; with `properties`, those named, in that order
  (`time` and `geometry` are always present and are not repeated).

## Client side

- **OBS-10 [Required]** The client gathers the parameters every panel of a context needs,
  sorted, and sends one query per context for the context's effective window
  (contexts slice), resolution (LVL-08) and filter (FB-20), with `f=arrow` and
  `limit=200000`. Identical queries are not repeated; queries run one at a time. Missing
  numbers become not-a-number in the client.

## Fixtures

| File | Operation |
|---|---|
| [datetime.json](fixtures/datetime.json) | `parseDatetime(value)`: `result` is `[start, end]` in seconds (`null` for an open end), or `error` |
| [http.json](fixtures/http.json) | `httpExchange` (as in the API slice) for parameter checks that need no data |
