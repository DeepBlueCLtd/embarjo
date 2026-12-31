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
| **OQ-07** | Superseded (2026-12-19): sensor pairing was replaced by one row per sensor pack, with any number of packs; a folder whose packs do not share the same columns is refused (IMP-10, IMP-11). |
| **OQ-15** | A registry change marks stale only the datasets it affects: those built with a changed, disabled or removed model, and those holding every input of a newly active model (2026-12-17). |
| **OQ-19** | Keep today's behaviour: `sources_present` is checked only when a rebuild is asked for, and after a build (2026-12-17). |
| **OQ-20** | Renaming or merging into a tag that already exists in another case uses the existing spelling (2026-12-17). |
| **OQ-08**, **OQ-13** | Recorders log at 1 Hz, and gap checks and the resolution rule may assume it. The rate is one named value, not scattered constants, so faster data can be allowed later; supporting it is not required (2026-12-17). |
| **OQ-10** | No quarantine limit: unreadable rows are always set aside and listed, and the import succeeds however many there are (2026-12-17). |
| **OQ-11** | Low-disk warning in the import preview shows when free space left after the import (free space minus the estimate) would be under 2 GB, as the requirement reads (2026-12-17). |
| **OQ-12**, **OQ-22** | Unit conversion is dropped: the `unit_conversion` column leaves the mapping, the requirements, the spec and the code. No unit differences are expected between sensors and climatology (2026-12-17). |
| **OQ-28** | On an overview level, "value is missing" (`isNull`) keeps every bucket that holds at least one row without a value, so bucket filtering never leaves out a matching row. Each bucket records how many of its rows have a value, per parameter (FB-38, LVL-04) (2026-12-24). |
| **OQ-29** | Dividing by zero in a filter gives no value: the comparison is unknown and the row is dropped, as for a missing value. A bucket is still kept when its divisor range includes zero and other values (FB-40) (2026-12-26). |

## Open

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-23** | May a climatology have depth levels? | Yes (owner, 31 December 2026): a depth coordinate in metres, positive down, is accepted, queries take `z`, and each row is compared with the level nearest its depth (REF-13, REF-21, REF-22). The details are our proposals. | Still to settle with the scientists' file (R-01): the names and units a depth coordinate goes by; interpolation between levels instead of the nearest; whether a depth just below the deepest level takes it; files that mix variables with and without depth; a depth for each point of a path. |
| **OQ-24** | How large may a climatology be? | At most 20 000 000 values across served variables (about 160 MB in memory) [proposed] (REF-13). | Another limit, once the scientists' grid is known. |
| **OQ-25** | How is a sensor pack identified in real trip files? | The lower-cased file-name prefix before the sequence number (IMP-01), assumed until real files arrive. | A header line, a column or the folder name. |
| **OQ-26** | Does an annotation belong to a pack? | A per-pack model's annotations carry their pack; a multi-pack model's and manual annotations carry none (MOD-07). | Manual annotations may name a pack; the annotations panel filters by pack. |
| **OQ-27** | May a filter ever compare packs (for example pack 1 warmer than pack 2)? | No: a filter tests one row, and a row is one pack's reading (FB-31). Comparing packs needs a multi-pack model's output. | A filter over aligned packs, which would need a new query shape. |
| **OQ-30** | What happens to a trip file that is not UTF-8 text? | A header line that is not UTF-8 refuses the folder, naming the file (IMP-21); a data line that is not UTF-8 is quarantined and the import carries on (IMP-06). Nothing is read with changed characters. | Refuse the folder for any such line; or accept a named single-byte encoding and convert it; to settle when real files arrive. |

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
