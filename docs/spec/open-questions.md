# Open questions

Behaviour that was not decided when the specification was first drafted, for the owner to
settle. **All of them are now decided** (17 December 2026) and the rules, fixtures, the
service and the mock follow the decisions; no fixture is marked `open`. New questions are
added below the decisions as they arise, with today's behaviour recorded in fixtures
marked `open` until they are settled.

## Decided

| ID | Decision (date) |
|---|---|
| **OQ-01** | Three-valued: a comparison with a missing value is unknown, `not(unknown)` is unknown, and unknown rows (and buckets) do not match (2026-12-17). |
| **OQ-04** | `and` and `or` with fewer than two arguments are refused with `InvalidFilter`, as CQL2 requires (2026-12-17). |
| **OQ-02** | An `in` list with an empty item (`"1,,2"`) is refused with a clear error asking to remove the empty item (2026-12-17). |
| **OQ-03** | `<`, `<=`, `>`, `>=` are not allowed on text: a filter using them on a text property is refused with `InvalidFilter`. Text filters use equality and `in` only (2026-12-17). |
| **OQ-05** | Exact filtering (every row checked) for windows up to 31 days. Longer windows filter the per-bucket summaries using each bucket's min/max envelope, so short excursions are never missed but whole buckets may over-include; panels must say so clearly (2026-12-17). |
| **OQ-06** | Parameter names are transliterated to plain ASCII letters before normalising (`Température` → `temperature`); two columns that then collide are refused as a clash (2026-12-17). |
| **OQ-09** | An empty latitude or longitude quarantines the row, in the service and the mock (2026-12-17). |
| **OQ-14** | A `datetime` without a zone is read as UTC, in the service and the mock (2026-12-17). |
| **OQ-16** | A model that emits an annotation of an undeclared type fails, in the service and the mock (2026-12-17). |
| **OQ-17** | Independent models run in plain character (code point) order of name, everywhere (2026-12-17). |
| **OQ-18** | A model may not read its own output: refused as a dependency cycle, everywhere (2026-12-17). |
| **OQ-21** | A circular parameter needs a unit in the mapping, everywhere (2026-12-17). |
| **OQ-07** | A trip folder with files from more than two sensors is refused at preview and import, naming the extra sensors (2026-12-17). |
| **OQ-15** | A registry change marks stale only the datasets it affects: those built with a changed, disabled or removed model, and those holding every input of a newly active model (2026-12-17). |
| **OQ-19** | Keep today's behaviour: `sources_present` is checked only when a rebuild is asked for, and after a build (2026-12-17). |
| **OQ-20** | Renaming or merging into a tag that already exists in another case uses the existing spelling (2026-12-17). |
| **OQ-08**, **OQ-13** | Recorders log at 1 Hz, and gap checks and the resolution rule may assume it. The rate is one named value, not scattered constants, so faster data can be allowed later; supporting it is not required (2026-12-17). |
| **OQ-10** | No quarantine limit: unreadable rows are always set aside and listed, and the import succeeds however many there are (2026-12-17). |
| **OQ-11** | Low-disk warning in the import preview shows when free space left after the import (free space minus the estimate) would be under 2 GB, as the requirement reads (2026-12-17). |
| **OQ-12**, **OQ-22** | Unit conversion is dropped: the `unit_conversion` column leaves the mapping, the requirements, the spec and the code. No unit differences are expected between sensors and climatology (2026-12-17). |

## Open

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-23** | May a climatology have depth levels? | Refused: only monthly surface means on time × latitude × longitude are accepted (REF-13). | Accept a depth axis and look up the level nearest each row's depth (needs the scientists' file, R-01). |
| **OQ-24** | How large may a climatology be? | At most 20 000 000 values across served variables (about 160 MB in memory) [proposed] (REF-13). | Another limit, once the scientists' grid is known. |

## Pending change: sensor packs (agreed 19 December 2026, not yet built)

The owner has replaced sensor pairing with **one row per sensor pack**. Until it is
built, the slices keep describing today's behaviour, and each affected slice points here.
When it is built, these become rules in the slices and the conformance fixtures change
with them.

- **PK-01** A trip has any number of sensor packs; every pack carries the same columns.
  A pack is identified by the file-name prefix before the sequence number (assumed until
  real files arrive). A folder whose packs do not share the same columns is refused.
  This supersedes OQ-07.
- **PK-02** Import does not pair packs. Each reading is stored as its own row, keyed by
  pack and time, with the pack's own position. Measured parameter names lose the sensor
  prefix; all packs share them.
- **PK-03** Overview levels are built per pack and per bucket. The 200 000-row raw limit
  counts rows across the packs requested.
- **PK-04** Observations and levels carry a `pack` property; packs are selected by a
  filter on `pack`; without one, all packs are returned. Rows of different packs are
  never joined.
- **PK-05** The catalogue lists each pack with its time span and row count; the pairing
  offset goes.
- **PK-06** A model declares a scope: `pack` (run once per pack, separate state, outputs
  on that pack's rows) or `multi` (sees every pack's rows for the same time span). A
  multi-pack model's outputs follow the timeline of the first pack in id order. Chunks
  are cut by time, so all packs' rows for a span arrive together; multi-pack models get
  an overlap of the alignment tolerance at each chunk edge.
- **PK-07** Multi-pack models match packs only through the helper library's alignment
  function: nearest reading in time within ±0.5 s, gaps left empty; when two readings are
  equally near, the earlier one is used.
- **PK-08** Plots and the data table gain a pack selector; colour by pack is the default.
  A filter tests one row, so it cannot compare packs.
- Still open: whether annotations carry a pack, and whether filters may ever compare
  packs.

## As asked

The questions as they were put, with the behaviour at the time, for the record.

### Filter Builder

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-01** | Should a comparison with *null* be *unknown* (SQL three-valued logic) rather than false? | False, so `not(depth > 20)` keeps rows with no depth, and on buckets `not` keeps empty buckets. | Three-valued: `not(unknown)` is unknown, and unknown rows are dropped. Users then need `or isNull` to keep them. |
| **OQ-02** | Should an `in` list with an empty item (`"1,,2"`) be refused? | Accepted. For a numeric parameter the empty item becomes `0`; for text it becomes `""`. | Refuse with "Values must be numbers" or "Remove the empty item". |
| **OQ-03** | Which order do `<`, `>` use for text? | Ordinal by character code; uppercase before lowercase. Characters outside the Basic Multilingual Plane may order differently between the service and the mock. The builder does not offer these operators for text. | Unicode code point order everywhere. |
| **OQ-04** | Should `and` or `or` with fewer than two arguments be refused? | The builder never sends them; the service and the mock disagree (one fails, one treats an empty `and` as true). | Refuse with `InvalidFilter`, as CQL2 requires two or more. |
| **OQ-05** | What is the longest window for exact filtering? | 31 days, a proposed value. | Owner to confirm. |

### HTTP API basics

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-06** | Should parameter names keep non-ASCII letters? | Only `a`–`z` and `0`–`9` survive, so `Température` becomes `temp_rature`. | Transliterate to ASCII first (`temperature`), or refuse such columns at import. |

### Import

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-07** | What happens with more than two sensors? | Only the first two sensors (alphabetically) are paired; the others are read but not stored, and nothing is reported. | Refuse the import, or pair every sensor against the primary one. |
| **OQ-08** | How are file-boundary gaps measured for recorders that are not 1 Hz? | `gap = t − previous − 1` s, assuming one row per second. | Use the sensor's median interval. |
| **OQ-09** | How is an empty latitude or longitude read? | The service quarantines the row; the mock reads it as 0 and accepts it. | Quarantine in both (recommended). |
| **OQ-10** | Confirm the quarantine limit. | `min(0.1 % of rows, 1 000)`, proposed; any quarantined row fails a trip of under 1 000 rows. | Owner to confirm. |
| **OQ-11** | When does the low-disk warning show? | When free space minus the estimate is below the estimate plus 2 GB. | When free space minus the estimate is below 2 GB, as the requirement reads. |
| **OQ-12** | Should the mapping's unit conversion be applied? | It is validated but never applied; the climatology value is compared as is. | Apply it to the climatology value before computing the anomaly. |

### Overview levels

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-13** | Should the resolution rule use the trip's real row rate? | It assumes 1 Hz: raw rows whenever the window is at most 200 000 s, whatever the rate. | Count the rows in the window (from the catalogue's row counts) and compare that with 200 000. |

### Observation queries

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-14** | How is a `datetime` without a zone read? | The service reads it as UTC; the mock reads it in the browser's local zone. | Refuse it with `InvalidParameter`, or read it as UTC in both (recommended, as times are UTC everywhere). |

### Models

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-15** | Which datasets go stale when the registry changes? | Every built dataset, whatever changed. | Only datasets whose build used a model that changed, or that has an input a newly active model reads. |
| **OQ-16** | Is an annotation of an undeclared type an error? | The service fails the model; the mock keeps the annotation. | Fail the model in both (recommended, as the descriptor is the contract). |
| **OQ-17** | Which collation orders independent models? | The service compares code points (`a0` before `a_`); the mock uses the locale (`a_` before `a0`). | Code points in both (recommended: the same everywhere). |
| **OQ-18** | May a model read its own output? | The service refuses it as a dependency cycle; the mock ignores the self-dependency and hands the model its own output column for the chunk, which has not been written yet. | Refuse it in both (recommended); a model keeps earlier values in its state. |

### Catalogue

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-19** | When is `sources_present` checked? | Only when a rebuild is asked for (and after a successful build); a file that goes missing shows as present until then. The system status's missing paths check folders, not files. | Check the source files whenever the catalogue is read, or on a timer. |

### Annotations and tags

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-20** | Should renaming or merging to a new spelling of an existing tag unify the spellings? | `to` is used as typed, so `front` and `FRONT` can both exist and are counted apart, though matching ignores case. | Use the existing spelling of `to` if there is one, or rewrite every spelling to `to`. |

### Reference data

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-21** | Does a circular parameter need a unit? | The service requires one; the mock and client accept an empty unit. | Require it in both (recommended: headings are always degrees). |
| **OQ-22** | May a unit conversion use an exponent (`1e3*x`) or a leading point (`.5*x`)? | The mock and client accept both; the service refuses both. | Accept both in the service too (recommended), or refuse both. |
