# Importing trips

A trip arrives as a folder of CSV files, a sequence per sensor. Import reads them in
place (nothing is uploaded), checks them, quarantines rows it cannot use, pairs the two
sensors row by row and hands the paired rows on to models, the climatology comparison and
the overview levels. This slice covers reading, checking and pairing; the build job that
runs it is in [jobs](../jobs/README.md), and what is stored in [catalogue](../catalogue/README.md).

Traces to CON-03, AR-10, FR-01 to FR-06, FR-12.

> **Pending change.** Sensor pairing is being replaced by one row per sensor pack; the rules below describe today's behaviour until it is built. See [open questions](../open-questions.md#pending-change-sensor-packs-agreed-19-december-2026-not-yet-built).

```mermaid
flowchart TD
  F[Trip folder] --> G[Find and group files per sensor, order by number]
  G --> T{More than two sensors, or a name clash?}
  T -- yes --> X[Refused, naming the cause]
  T -- no --> P[Parse each sensor's sequence: rows, quarantine, exact repeats, boundaries]
  P --> R[Pair the two sensors within ±0.5 s]
  R --> M[Run models, then climatology comparison]
  M --> L[Build overview levels]
  L --> S[(Dataset version)]
```

## Files

- **IMP-01 [Required]** A trip file's name is `<sensor>_<number>.csv`: the sensor is a
  letter followed by letters or digits, the number is one or more digits, matched without
  regard to case. The sensor id is the lower-cased sensor; the number orders the file in
  its sequence (numerically: `_2` before `_10`). Other files in the folder are ignored. A
  folder with no trip file is not a trip folder (`NotATripFolder`).
- **IMP-02 [Required]** Files are grouped per sensor; sensors are taken in alphabetical
  order of their id. The first sensor is the *primary* one (IMP-12).
- **IMP-03 [Required]** A file's identity is the SHA-256 of its bytes, in lower-case hex.
  The dataset id is `"ds-"` followed by the first 16 hex characters of the SHA-256 of the
  file hashes, sorted, joined by a line feed (no trailing line feed). Folder, file names
  and label do not affect it.

## Reading a file

- **IMP-04 [Required]** Files are UTF-8 text. Line ends are LF or CRLF. Line 1 is the
  header; lines are numbered from 1. Blank (all white space) lines are skipped. Fields
  are comma-separated; a field in double quotes may contain commas, and `""` inside quotes
  is one quote.
- **IMP-05 [Required]** Columns are taken **by position**: column 1 is time, 2 latitude,
  3 longitude, whatever their header says. Each further column is a parameter named by
  the naming rule (API-12) from the sensor id and the header text, trimmed. Its kind comes
  from the parameter mapping; a parameter not in the mapping is continuous. Continuous and
  circular parameters are numeric; categorical and text parameters are text.
- **IMP-06 [Required]** A data row is checked in this order; the first failure
  quarantines it with its file name, line number and a reason (wording **[Incidental]**):

  1. Field count differs from the header's → "expected N fields, found M".
  2. Time is not an ISO 8601 UTC timestamp ending in `Z` → "time "…" is not a UTC
     timestamp". Accepted: `YYYY-MM-DDTHH:MM:SS` with optional fraction, then `Z`.
  3. Time is not later than the sensor's previous accepted time (across files) → either
     an **exact repeat** (IMP-07) or "time … does not increase".
  4. Latitude or longitude is empty (after trimming) or not a finite number, or
     |latitude| > 90, or |longitude| > 180 → "latitude or longitude is not a valid WGS84
     position". An empty position is never read as 0.
  5. A numeric parameter's field (trimmed) is not empty and not a finite number → "<header>
     value "…" is not a number", naming the first such column.

  An empty numeric field is a missing value; an empty text field (after trimming) is a
  missing value; other text is kept trimmed. Nothing is ever corrected.
- **IMP-07 [Required]** Exact repeats: while no row of the current file has yet been
  accepted, a row whose time does not increase **and** whose line is character-for-
  character identical to one of the last 64 accepted lines of the previous file is
  *dropped* and reported (file and line), not quarantined. Any other non-increasing row is
  quarantined. The window of 64 lines is **[Incidental]**.
- **IMP-08 [Required]** File boundaries: at the first accepted row of every file after the
  first, `gap = t − previous_t − interval` seconds, where `interval` is the recorder
  interval, 1 s. If `gap ≠ 0` or rows were dropped as repeats,
  a boundary issue is recorded: sensor, previous file, this file, `kind` (`gap` if
  `gap > 0`, else `overlap`), `seconds` (`gap` for a gap, else the number of repeats) and
  `exact_repeats`. Recorders log at 1 Hz; the interval is one named value so faster
  recorders can be allowed later, but supporting them is not required.
- **IMP-09 [Required]** Per file the record keeps its name, hash and accepted row count.
  A file that lacks a column other files have gives missing values for it.
- **IMP-10 [Required]** Quarantined rows never fail an import, however many there are:
  they are set aside, listed in the preview and kept in the dataset record. Before any
  row is read, a folder is refused (400 at preview and import, a failed job at build)
  when:

  1. it holds files from more than two sensors → `TooManySensors`, naming every sensor and
     the extra ones (those after the first two in IMP-02's order), which must be removed;
  2. two parameter columns of one sensor's file get the same name under API-12 →
     `ParameterNameClash`, naming the file, both headers and the name.

## Pairing the sensors

- **IMP-11 [Required]** One sensor: its rows are the paired rows. Two sensors `A`
  (primary) and `B` are merged by one forward walk over both time-ordered lists:

  1. `ta` ← A's next time (∞ when exhausted), `tb` ← B's next time (likewise).
  2. If `|ta − tb| ≤ 0.5`: if B's following time is strictly nearer to `ta` than `tb`,
     emit a B-only row for `tb` and advance B; otherwise emit a pair (`ta`, `tb`) and
     advance both.
  3. Else if `ta < tb`: emit an A-only row and advance A. Else emit a B-only row and
     advance B.
  4. Repeat until both are exhausted.

  A paired row's time and position are A's when A has a row, else B's. Parameters of the
  sensor without a row are missing. A folder with more than two sensors never gets here
  (IMP-10).
- **IMP-12 [Required]** Offset: over the rows where both sensors are present,
  `offset = tB − tA`. The start offset is the mean of the first `k` and the end offset
  the mean of the last `k`, with `k = min(60, number of pairs)`, both rounded to 3
  decimals and recorded for each sensor. If `|end − start| > 0.2` s (proposed) the import
  records a warning naming the change. `k = 60` is **[Incidental]**.
- **IMP-13 [Required]** Per sensor the record keeps its first and last accepted time.

## Preview

- **IMP-14 [Required]** Before import, a preview of a folder gives: per sensor its files
  in order and time span; the boundary issues; the rows that would be dropped as repeats
  and quarantined; an estimated dataset size; free disk space; a low-disk warning; and,
  if the dataset id already exists, that dataset's id, label and status. Nothing is
  written. The analyst confirms, gives a label, and chooses what to do with an existing
  dataset (`open` or `rebuild`).
- **IMP-15 [Required]** The low-disk warning shows when the space left after the import,
  `free − estimate`, would be under 2 GB. **[Incidental]** The size estimate is
  `round(rows × (numeric parameters + 8) × 8 × 1.4)` bytes.
- **IMP-16 [Required]** Folders are listed by the service (`fs-list`): with no path, the
  configured data folders and recently used folders; with a path, its sub-folders and
  files and its parent (none at a filesystem root). Every response also names the PC's
  filesystem roots (`drives`: drive letters on Windows, `/` elsewhere). Any folder on the
  PC may be listed, previewed or imported; the configured data folders are starting
  points, not limits. A folder the service cannot read is refused (`NotReadable`).
  Hidden entries (names starting with `.`) and entries that cannot be inspected are left
  out. Pasted Windows paths are accepted.

## After pairing

- **IMP-17 [Required]** Each measured parameter's description comes from the mapping
  (display name, unit, kind) or, if absent, defaults: title = its name, unit empty, kind
  continuous (or categorical for text). The sensor is the part of the name before the
  first `_`.
- **IMP-18 [Required]** Climatology comparison (FR-12): for each mapping entry with a
  climatology variable and a numeric measured column, two derived parameters are added,
  `climatology__<parameter>` (the climatology value at each row's position and UTC month)
  and `climatology__<parameter>_anomaly` (measured − climatology), both continuous, in the
  parameter's unit, titled "<display name>: climatology" and "<display name>: anomaly",
  with model `climatology` and the climatology version. The values come from the same
  read of the climatology EDR collection that the build's models use
  ([models](../models/README.md), MOD-20, MOD-21); the field itself is in
  [reference data](../reference-data/README.md). No unit conversion is applied: the
  climatology is in the parameter's unit.

## Fixtures

| File | Operation |
|---|---|
| [file-names.json](fixtures/file-names.json) | `groupFiles(names)`: `result` maps sensor id to its file names in order |
| [dataset-id.json](fixtures/dataset-id.json) | `datasetId(hashes)` |
| [parse-sensor.json](fixtures/parse-sensor.json) | `parseSensor(sensor, files, kinds)`: `files` is a list of `{name, text}`, `kinds` maps parameter to kind. `result` gives accepted `times`, `quarantined` lines `[file, line]`, `dropped` lines, `boundaries`, per-file `rows`, and named `columns` of values |
| [pair.json](fixtures/pair.json) | `pairSensors(a, b)`: each a list of times in seconds; `result` gives `pairs` as `[i, j]` (`null` for none), `offsetStart`, `offsetEnd`, `warning` (true or false) |
| [trip-shape.json](fixtures/trip-shape.json) | `tripShape(files)`: `files` is a list of `{name, text}`; `result` is `null` or the refusal code (IMP-10) |
