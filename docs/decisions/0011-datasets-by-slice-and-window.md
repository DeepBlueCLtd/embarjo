# 0011. Trips are built a slice at a time and read by window

**Status:** Proposed, 25 December 2026. Built in the same change; needs the owner's
sign-off because it changes the dataset file format (version 4).
**Decides:** how a build and the service handle a trip that is too long to hold in
memory (SRD NFR-02, NFR-03, AR-03, AR-05).

## Context

The import spike (`docs/spikes/import-performance.md`) found that memory, not time, was
the limit. A build held the whole trip several times over, about 1 KB per row, so a
one-month trip needed 5.3 GB and trips of three and eight months failed on a 15 GB
machine. The service loaded a whole dataset file to answer its first question: 48 s and
5.3 GB for one month.

The owner confirmed on 25 December 2026 that a single real trip is likely to hold
several months of data. The limit therefore blocked real use.

## Decision

Neither side holds a whole trip.

```mermaid
flowchart LR
  subgraph Build["Build worker"]
    R["Read trip files<br/>a batch per pack,<br/>merged in time order"] --> S[("Scratch file<br/>removed afterwards")]
    S --> M["Models, climatology,<br/>overview levels<br/>a chunk at a time"]
    M --> W[("Dataset file<br/>written as it goes")]
  end
  subgraph Service
    Q["A question"] --> X["Read only the rows or<br/>buckets of its window,<br/>a batch at a time"]
    W -.-> X
  end
```

1. **The build makes two passes.** The first reads the trip files a batch at a time,
   merges the packs into time order and sets the rows aside in a scratch file beside the
   dataset. It has to finish before models run because the climatology is read once per
   build over the track's bounding box and months (FR-27), which are only known when
   every row has been read. The second pass takes the rows back in time order and, a
   chunk at a time, runs the models, adds the climatology comparison, builds the
   overview levels and writes the rows and buckets. The scratch file is then removed.
2. **Model chunks do not change.** The chunks a model is given are the ones it was given
   before: cut by time, at most 10 000 rows of any pack, with the same overlap for
   multi-pack models. A scientist's model cannot tell the difference.
3. **Overview levels are built as rows arrive.** Rows are held back until the hour they
   belong to is complete, so every bucket is still built from all of its rows.
4. **The dataset file stays an SQLite file of plain rows** (format version 4): one row
   per pack reading and one row per pack per bucket, now stored in time order (time then
   pack), so the rows of a window lie together and are read without the rest. A failed
   model's columns are removed when the file is completed.
5. **The service keeps no dataset in memory.** Each question opens the file, reads the
   rows or buckets of its window a batch at a time, and closes it. A filter is applied
   batch by batch. Rows are counted from the one-hour level, not by reading them.

## Alternatives considered

- **Column blocks inside the file** (each column of a block of rows stored as one binary
  value). Several times faster to read and write, and it would bring exact filtering of a
  31-day window under 5 s. Rejected for now: the rows could no longer be checked with
  plain SQL, which the verification environment relies on (FR-58) and which is the most
  direct proof an outsider has of what was stored. It can be revisited: dataset files are
  disposable, so a later format costs a rebuild and no migration.
- **A second, columnar library** (Parquet or similar). Ruled out with the same reasoning,
  and it would add a dependency to audit (NFR-12).
- **Refuse long trips with a warning.** Does not meet the need.
- **One pass, reading the climatology over the whole grid.** Removes the scratch file but
  makes every build read the whole climatology, whose real size is not yet known (OQ-24).

## Consequences

Measured on synthetic trips of two packs, on the spike's cloud machine (4 cores, 15 GB):

| | 1 month | 3 months | 8 months |
|---|---|---|---|
| Import before | 90 s, 5.3 GB | failed | failed |
| Import after | 82 s, 0.2 GB | 254 s, 0.2 GB | 729 s, 0.25 GB |
| First question before | 48 s | | |
| First question after | 0.02 s | 0.04 s | 0.07 s |

- Import time now grows in step with the trip; at this rate a year would take about
  18 minutes on this machine (an estimate; NFR-03 allows 30 on the reference laptop).
- A build needs room for the scratch file while it runs: about half the size of the
  finished dataset file.
- Answers a conforming client asks for (raw rows up to 200 000, levels beyond) took
  about 1 s or less on the eight-month dataset. Two kinds are slower than before
  because rows now come from the file: exact filtering over 31 days took 10 s, and a
  filter over the raw rows of a whole eight-month trip took 78 s. The client never asks
  for the second (contract §6.3); the first is beyond the 5 s of NFR-02 and is the
  natural next thing to speed up.
- Existing dataset files (format 3 and earlier) show as stale and are rebuilt from the
  retained trip files. Nothing is migrated (AR-03).
- An unset tuning value, `EMBARJO_SLICE_ROWS`, lets tests make a small trip span many
  slices; tests run the independent calculator both ways.
