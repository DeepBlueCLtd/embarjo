# Spike: import performance on the real service at 1, 3 and 8 months

**Status:** Findings, 25 December 2026; the memory limit it found was fixed the same day
(see *After the fix*). A research spike: measurements and lessons, no change to the
product. All data was synthetic. The times come from a cloud container,
not the reference laptop (NFR-01 is not set yet), so read them for how cost grows with
trip length, not as what an analyst will see.

## Verdict

**Memory, not time, is the limit.** A one-month trip imports in 90 s. A three-month trip
and an eight-month trip both fail for lack of memory on a 15 GB machine, and a one-year
import (NFR-03) would need about 60 GB as the code stands. Separately, the **first
question after import takes 48 s for a one-month trip** and leaves the service holding
5.3 GB, because the service loads a whole dataset file to answer anything about it. That
is ten times the 5 s of NFR-02 and grows with trip length.

## After the fix

The two lessons at the head of the list below were built the same day (decision record
0011, `docs/decisions/0011-datasets-by-slice-and-window.md`): a build handles a trip a
slice at a time and the service reads a dataset file by window. The same trips, the same
machine and the same scripts, one run each, on dataset format version 4:

| | 1 month | 3 months | 8 months |
|---|---|---|---|
| Outcome | Imported | **Imported** | **Imported** |
| Time | 82 s | 254 s | 729 s |
| Reading and checking trip files (first pass) | 41 s | 114 s | 319 s |
| Models, climatology, levels and writing (second pass) | 40 s | 139 s | 405 s |
| Build worker peak memory | 0.18 GB | 0.23 GB | 0.25 GB |
| Dataset file | 1.02 GB | 3.05 GB | 8.11 GB |
| First question about the dataset | 0.02 s | 0.04 s | 0.07 s |
| Service memory after the first question | 0.10 GB | 0.10 GB | 0.13 GB |

Time now grows in step with the rows (about 17.6 s per million); a year of two packs
would take about 18 minutes on this machine. *An estimate.* Questions against the
eight-month dataset, each asked once:

| Question | Time |
|---|---|
| One-hour level, whole trip (11 520 buckets) | 0.4 s |
| Raw rows, a 27-hour window (194 402 rows, every parameter) | 1.0 s |
| 10-minute level, whole trip, bucket filter | 1.2 s |
| 10-second level, 10 days, bucket filter (172 800 buckets read) | 3.4 s |
| One-minute level, 31 days, exact filter (5.4 million rows read) | 10.5 s |
| Raw rows of the whole trip with a filter (41 million rows read; the client never asks this) | 79 s |

Still open from the lessons below: making the stages cheaper (3), which is what the
10 s for exact filtering and the reading pass now wait on, and a warning before a trip
that will not fit on the disk covers the scratch file (4, now a matter of disk, not
memory). The rest of this report is the spike as first written, describing the code
before the fix.

## What was measured

| | |
|---|---|
| Code | `main` at `b7d42e4`: dataset format version 2. The open change to format version 3 (one more count per summary bucket for each numeric parameter) was not measured; expect a little more levels time, write time and file size |
| Machine | Linux container, 4 cores, 15 GB memory, no swap, Python 3.13. The service and its build worker were limited to 13 GB of address space so that running out is reported instead of taking the machine down |
| Trips | One trip per duration (30, 90 and 240 days), **2 sensor packs** (the bracketed value in NFR-03), 1 Hz, one file per pack per day, the demo trips' ten columns, clean data: no gaps, repeats or bad lines |
| Models | The two seeded demo models (surface temperature, front detector) and the synthetic climatology |
| How | The real service on a fresh user data folder, driven over HTTP through `trip-import`; stage times from the job's progress messages, memory from the operating system, sampled four times a second. One run per size, not repeated |

The owner confirmed on 25 December 2026 that a single real trip is likely to hold
**several months** of data, so the one-trip cases here are the real ones and the memory
limit blocks real use. Two packs remains an assumption.

## Results

| | 1 month | 3 months | 8 months |
|---|---|---|---|
| Rows (both packs) | 5.18 M | 15.55 M | 41.47 M |
| Source files | 460 MB | 1.38 GB | 3.5 GB |
| Outcome | **Imported** | **Failed: out of memory** while writing the dataset | **Failed: out of memory** while still reading files |
| Time | 90 s | failed at 250 s | failed at 450 s |
| Build worker peak memory | 5.3 GB | 12.4 GB at failure | 12.2 GB at failure |
| Dataset file | 1.03 GB | none | none |
| First question about the dataset | 47.8 s | | |
| Second question | 0.01 s | | |
| Service memory after first question | 5.3 GB | | |

Seconds per stage:

| Stage | 1 month | 3 months | Growth for 3 times the rows |
|---|---|---|---|
| Reading and checking trip files | 38.6 | 128.8 | 3.3 |
| One row per pack reading | 1.6 | 4.9 | 3.1 |
| Models | 7.8 | 30.8 | 3.9 |
| Climatology comparison | 1.3 | 3.6 | 2.8 |
| Overview levels | 17.8 | 69.3 | 3.9 |
| Writing the dataset | 22.0 | failed after 10.5 | |

```mermaid
pie title Where a one-month import spends its 90 s
  "Reading files" : 38.6
  "Writing the dataset" : 22.0
  "Overview levels" : 17.8
  "Models" : 7.8
  "Everything else" : 3.2
```

## What it tells us

1. **Memory per row is about 1 KB at the peak**, some 60 times the size of the row in its
   source file. Reading holds about 0.3 KB per row (every value as a separate Python
   object until a pack is complete); writing adds a second full copy of the table as
   Python objects before anything reaches the file. Estimated need, by proportion: 16 GB
   for 3 months, 42 GB for 8 months, 63 GB for a year. *Estimates, not measurements.*
2. **Time is acceptable where memory allows**, but grows a little faster than the row
   count (models and levels by 3.9 for 3 times the rows; cause not investigated). At the
   three-month rate a year would take 21 minutes or more on this machine, against 30
   minutes in NFR-03 on a laptop not yet chosen. *An estimate: there is little margin.*
3. **Opening a dataset costs as much as half of importing it.** The first question, here
   100 one-hour buckets, waited 48 s while the service read every raw row of the file
   into memory. The service keeps up to three datasets loaded, so three one-month trips
   would hold about 16 GB. This is not an import cost, but importing a long trip is what
   exposes it, and it bears on NFR-02 more than anything measured in the import.
4. **The failure is graceless.** The job ends `failed` with the message `MemoryError`,
   after four to seven minutes. Without the address-space limit used here, a laptop would
   more likely slow to a crawl or have the worker stopped by the operating system. The
   trip preview's size estimate warns about disk space but nothing warns about memory.
5. **The dataset file is 2.2 times the source files** (1.03 GB for a month, so about
   12 GB for a year of two packs), close to the size the preview estimates.
6. **Nothing else broke:** no hang was reported, progress kept moving, and a failed
   import left no partial dataset file behind.

Where the time goes, from profiling a one-day trip:

- **Reading:** each line is split, checked and converted one value at a time. Reading
  the same file a column at a time took a third as long in a rough trial (without the
  per-row checks, so the real gain is smaller).
- **Overview levels:** continuous parameters are summarised in bulk, but the circular
  parameter (heading) and the categorical one (mode) are summarised one bucket at a time,
  and they dominate.
- **Writing, and loading afterwards:** every value passes through a Python object on its
  way into and out of the file.

## Lessons for the design

In order of value; none is built here.

1. **Answer questions from the dataset file, not from a whole copy in memory.** Read only
   the window and level a question needs. This fixes the 48 s opening wait and the
   service's memory at once, and is the change that bears on NFR-02.
2. **Import a trip a slice at a time** (a file or a day), writing each slice before the
   next is read, so memory depends on the slice and not on the trip. Models already run
   in chunks; reading, levels and writing do not.
3. **Then make the stages cheaper:** read by column, summarise circular and categorical
   parameters in bulk, write without the intermediate copy.
4. **Refuse or warn early** when a trip will not fit in memory, until 2 is done.
5. **Keep measuring:** the two scripts under `tools/perf/` are the start of the trend
   that V-07 asks for. A one-month run costs about three minutes.

Not measured: the reference laptop and Windows; real files; dirty data (quarantine,
repeats); more than two packs; rebuild and cold-start jobs; several long datasets open
at once; dataset format version 3.

## Running it again

```sh
uv run python tools/perf/gen_trip.py /tmp/perf/trips/m1 --days 30 --packs 2
uv run python tools/perf/time_import.py /tmp/perf/trips/m1 /tmp/perf/work-m1
```

The first writes a synthetic trip (about 15 MB per pack per day); the second starts the
service on a fresh user data folder under the work folder, imports the trip and prints
the timings as JSON. Limit memory first (`ulimit -v 13000000`) for anything over a month.
