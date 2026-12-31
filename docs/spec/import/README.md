# Importing trips

A trip arrives as a folder of CSV files, a sequence per **sensor pack**. Every pack
carries the same instruments (the same columns) and all packs ride on the same vehicle.
Import reads the files in place (nothing is uploaded), checks them, quarantines rows it
cannot use and keeps **one row per pack reading**, tagged with its pack. Packs are never
matched to each other at import: a model that needs several packs lines them up itself
([models](../models/README.md)). The rows then go on to models, the climatology
comparison and the overview levels. This slice covers reading and checking; the build job
that runs it is in [jobs](../jobs/README.md), and what is stored in
[catalogue](../catalogue/README.md).

Traces to CON-03, AR-10, FR-01 to FR-06, FR-12.

```mermaid
flowchart TD
  F[Trip folder] --> G[Find and group files per pack, order by number]
  G --> T{Packs with different columns, or a name clash?}
  T -- yes --> X[Refused, naming the cause]
  T -- no --> P[Parse each pack's sequence: rows, quarantine, exact repeats, boundaries]
  P --> R[One row per pack reading, ordered by time then pack]
  R --> M[Run models, then climatology comparison]
  M --> L[Build overview levels]
  L --> S[(Dataset version)]
```

## Files

- **IMP-01 [Required]** A trip file's name is `<pack>_<number>.csv`: the pack is a
  letter followed by letters or digits, the number is one or more digits, matched without
  regard to case. The pack id is the lower-cased prefix; the number orders the file in
  its sequence (numerically: `_2` before `_10`). Other files in the folder are ignored. A
  folder with no trip file is not a trip folder (`NotATripFolder`). How real packs are
  identified is not yet confirmed; the name prefix is the working assumption.
- **IMP-02 [Required]** Files are grouped per pack; packs are taken in code point order
  of their id ("id order"). Any number of packs is accepted. The first pack in id order
  is the *timeline* pack of multi-pack models ([models](../models/README.md)).
- **IMP-03 [Required]** A file's identity is the SHA-256 of its bytes, in lower-case hex.
  The dataset id is `"ds-"` followed by the first 16 hex characters of the SHA-256 of the
  file hashes, sorted, joined by a line feed (no trailing line feed). Folder, file names
  and label do not affect it.

## Reading a file

- **IMP-04 [Required]** Files are UTF-8 text, and text that is not is reported, never
  read with changed characters. A line is *not UTF-8* when its bytes are not valid
  UTF-8, or when it holds the replacement character U+FFFD (the mark an earlier tool
  leaves for a character it could not read). A header line that is not UTF-8 refuses the
  folder (IMP-21); a data line that is not UTF-8 is quarantined (IMP-06). Line ends are LF or CRLF. Line 1 is the
  header; lines are numbered from 1. Blank (all white space) lines are skipped. Fields
  are comma-separated; a field in double quotes may contain commas, and `""` inside quotes
  is one quote.
- **IMP-05 [Required]** Columns are taken **by position**: column 1 is time, 2 latitude,
  3 longitude, whatever their header says. Each further column is a parameter named by
  the naming rule (API-12) from the header text, trimmed, so every pack's column has the
  same parameter name. Its kind comes
  from the parameter mapping; a parameter not in the mapping is continuous. Continuous and
  circular parameters are numeric; categorical and text parameters are text.
- **IMP-06 [Required]** A data row is checked in this order; the first failure
  quarantines it with its file name, line number and a reason (wording **[Incidental]**):

  1. The line is not UTF-8 (IMP-04) → "line is not UTF-8 text". This is checked before a
     line is judged blank.
  2. Field count differs from the header's → "expected N fields, found M".
  3. Time is not an ISO 8601 UTC timestamp ending in `Z` → "time "…" is not a UTC
     timestamp". Accepted: `YYYY-MM-DDTHH:MM:SS` with optional fraction, then `Z`, for
     a date and time that exist. Nothing looser is read as a time (no space or lower-case
     `t` for the `T`, no missing punctuation or seconds, no offset, no hour 24): a line
     read as a later time than it holds would quarantine the good lines after it.
  4. Time is not later than the pack's previous accepted time (across its files) → either
     an **exact repeat** (IMP-07) or "time … does not increase".
  5. Latitude or longitude is empty (after trimming) or not a finite number, or
     |latitude| > 90, or |longitude| > 180 → "latitude or longitude is not a valid WGS84
     position". An empty position is never read as 0.
  6. A numeric parameter's field (trimmed) is not empty and not a finite number → "<header>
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
  a boundary issue is recorded: pack, previous file, this file, `kind` (`gap` if
  `gap > 0`, else `overlap`), `seconds` (`gap` for a gap, else the number of repeats) and
  `exact_repeats`. Recorders log at 1 Hz; the interval is one named value so faster
  recorders can be allowed later, but supporting them is not required.
- **IMP-09 [Required]** Per file the record keeps its name, hash and accepted row count.
  A file that lacks a column other files have gives missing values for it.
- **IMP-10 [Required]** Quarantined rows never fail an import, however many there are:
  they are set aside, kept in the dataset record and listed in the import summary. Before any
  row is read, a folder is refused (400 at preview and import, a failed job at build)
  when:

  1. two packs' first files do not have the same parameter columns (compared as sets of
     names under API-12, so column order does not matter) → `PackColumnsDiffer`, naming
     both packs and the columns that differ; every pack must carry the same instruments;
  2. two parameter columns of one pack's file get the same name under API-12 →
     `ParameterNameClash`, naming the file, both headers and the name.

  There is no limit on the number of packs.
- **IMP-21 [Required]** Before the refusals of IMP-10, a folder is refused with
  `NotUtf8` when the header line of any of its trip files is not UTF-8 (IMP-04), naming
  the first such file in pack id order, then file order. The message says to save the
  file as UTF-8 and import it again (wording **[Incidental]**). Only header lines are
  examined, so the check costs the same however long the trip. As with IMP-10: 400 at
  preview and import, a failed job at build.

## One row per pack reading

- **IMP-11 [Required]** Each pack's accepted rows are kept as they are, each tagged with
  its pack id. The dataset's rows are all packs' rows ordered by time, then by pack id.
  Two packs' readings at the same moment stay two rows: nothing is matched, joined,
  interpolated or dropped. Adding a pack adds rows, never columns.
- **IMP-12 [Required]** Clock offsets between packs are not measured at import: packs
  share a vehicle and their clocks do not drift, but they may start at different times.
  Models that need several packs line them up within a tolerance (MOD rules in
  [models](../models/README.md)).
- **IMP-13 [Required]** Per pack the record keeps its id, first and last accepted time
  and accepted row count, in id order. A pack with no accepted rows has no times and 0
  rows.

## Preview

- **IMP-14 [Required]** Before import, a preview of a folder gives: per pack, in id
  order, its id, files in order, time span and estimated row count, and the gaps and
  overlaps between files (all from the quick look, IMP-20); an estimated dataset size;
  free disk space; a low-disk warning; and, if the dataset was deleted with its annotations
  retained, that dataset's id and status (IMP-19 covers a file set still imported). The preview does not report quarantined rows or exact
  repeats: only the import reads every row (IMP-04 to IMP-08). Nothing is written. The
  analyst confirms, gives a label, and chooses what to do with an existing dataset
  (`open` or `rebuild`).
- **IMP-19 [Required]** A folder whose file set is already imported is not previewed.
  After the refusals of IMP-10, the dataset id is worked out from the file hashes
  (IMP-03) and, if a dataset with that id exists and is not deleted, the answer is only
  the folder and that dataset's id and status: no file is looked into, and no packs,
  boundaries, size estimate or disk figures are given. A new file
  set, or one whose dataset was deleted with its annotations retained, gets the whole
  preview of IMP-14. The analyst is offered `open` or `rebuild` and no import.
- **IMP-15 [Required]** The low-disk warning shows when the space left after the import,
  `free − estimate`, would be under 2 GB. **[Incidental]** The size estimate is
  `round(rows × (numeric parameters + 8) × 8 × 1.4)` bytes, where `rows` is the sum of
  the packs' estimated row counts and the numeric parameters are those named by the
  files' headers.
- **IMP-16 [Required]** Folders are listed by the service (`fs-list`): with no path, the
  configured data folders and recently used folders; with a path, its sub-folders and
  files and its parent (none at a filesystem root). Every response also names the PC's
  filesystem roots (`drives`: drive letters on Windows, `/` elsewhere). Any folder on the
  PC may be listed, previewed or imported; the configured data folders are starting
  points, not limits. A folder the service cannot read is refused (`NotReadable`).
  Hidden entries (names starting with `.`) and entries that cannot be inspected are left
  out. Pasted Windows paths are accepted.

- **IMP-20 [Required]** The quick look reads, of each file, only its header, its first
  timed line and its last timed line, so its cost does not grow with the length of the
  trip. A *timed line* is a non-blank line after the header whose first field is a UTC
  timestamp (IMP-05); nothing else on the line is examined, so a line the import would
  quarantine for another reason still counts. A file with no timed line contributes
  nothing. Per pack, with files in order:

  1. `first`, `last` ← the times of the file's first and last timed lines.
  2. The file's estimated rows are `max(0, floor((last − first) / interval)) + 1`, where
     `interval` is the recorder interval, 1 s (IMP-08).
  3. The pack's span starts at the earliest `first` and ends at the latest `last` (both
     `null` if no file has a timed line); its estimated row count is the sum over its
     files.
  4. For each file after the pack's first file with a timed line,
     `gap = first − previous_last − interval`, where `previous_last` belongs to the
     nearest earlier file with a timed line. If `gap ≠ 0` a boundary is reported: pack,
     that earlier file, this file, `kind` (`gap` if `gap > 0`, else `overlap`) and
     `seconds` (`|gap|`).

  The estimate is not the import's count: rows missing inside a file, quarantined rows
  and repeats are not seen. A boundary here says nothing about whether overlapping rows
  are exact repeats (IMP-07).

## After reading

- **IMP-17 [Required]** Each measured parameter's description comes from the mapping
  (display name, unit, kind) or, if absent, defaults: title = its name, unit empty, kind
  continuous (or categorical for text). A parameter describes the same measurement in
  every pack; it names no pack.
- **IMP-18 [Required]** Climatology comparison (FR-12): for each mapping entry with a
  climatology variable and a numeric measured column, two derived parameters are added,
  `climatology__<parameter>` (the climatology value at each row's position and UTC month,
  and, where the climatology has depth levels, at the level for the row's depth: the
  row's value of the parameter `depth`, in metres, by the rule of
  [reference data](../reference-data/README.md) REF-21; a row with no depth, or a trip
  with no `depth` parameter, then has no climatology value)
  and `climatology__<parameter>_anomaly` (measured − climatology), both continuous, in the
  parameter's unit, titled "<display name>: climatology" and "<display name>: anomaly",
  with model `climatology` and the climatology version. The values come from the same
  read of the climatology EDR collection that the build's models use
  ([models](../models/README.md), MOD-20, MOD-21); the field itself is in
  [reference data](../reference-data/README.md). No unit conversion is applied: the
  climatology is in the parameter's unit.

## Trips of any length

- **IMP-21 [Required]** The memory an import needs does not grow with the length of the
  trip: a trip of several months is imported on the same machine as a trip of a day. The
  trip is handled a slice at a time, and no result depends on where the slices fall: the
  accepted rows and their order (IMP-11), quarantine, repeats and boundaries (IMP-06 to
  IMP-08), the chunks given to models ([models](../models/README.md)), the climatology
  comparison (IMP-18) and every bucket of every overview level
  ([levels](../levels/README.md)) are those of the same trip handled in one piece.
  **[Incidental]** How large a slice is, and that rows wait in a scratch file beside the
  dataset between reading and the models; a build removes its scratch file however it
  ends.

## Fixtures

| File | Operation |
|---|---|
| [file-names.json](fixtures/file-names.json) | `groupFiles(names)`: `result` maps pack id to its file names in order |
| [dataset-id.json](fixtures/dataset-id.json) | `datasetId(hashes)` |
| [parse-pack.json](fixtures/parse-pack.json) | `parsePack(pack, files, kinds)`: `files` is a list of `{name, text}`, or `{name, hex}` (the file's bytes in hexadecimal) for a file that is not UTF-8 text; `kinds` maps parameter to kind. `result` gives accepted `times`, `quarantined` lines `[file, line]`, `dropped` lines, `boundaries`, per-file `rows`, and named `columns` of values |
| [combine.json](fixtures/combine.json) | `combinePacks(packs)`: `packs` maps pack id to its accepted times in seconds; `result` gives `rows` as `[pack, time]` in stored order and `spans` per pack in id order |
| [quick-look.json](fixtures/quick-look.json) | `quickLook(files)`: `files` is a list of `{name, text}`; `result` gives `packs` (per pack in id order: `id`, `files`, `time_start`, `time_end`, `estimated_rows`) and `boundaries` (IMP-20) |
| [trip-shape.json](fixtures/trip-shape.json) | `tripShape(files)`: `files` is a list of `{name, text}` or `{name, hex}` (the file's bytes in hexadecimal); `result` is `null` or the refusal code (IMP-10, IMP-21) |
