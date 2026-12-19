# Filter Builder slice

An analyst narrows what every panel of a context shows by adding filters such as
"depth > 20 AND salinity between 34 and 35". Each filter is a **chip** in a line across the
top of the window. The enabled chips of a context are combined, sent with every data query
for that context, and evaluated by the service on raw rows or on overview buckets. Results
are a mask.

Traces to requirements FR-32 (Filter Builder), FR-33 (sliders, chip side only) and FR-34
(exact filtering on overview levels).

> **Pending change.** Sensor pairing is being replaced by one row per sensor pack; the rules below describe today's behaviour until it is built. See [open questions](../open-questions.md#pending-change-sensor-packs-agreed-19-december-2026-not-yet-built).

## End to end

```mermaid
sequenceDiagram
  actor A as Analyst
  participant B as Builder popup
  participant C as Chip line
  participant D as Data layer
  participant S as Service
  A->>B: pick parameter, operator, value(s)
  B->>B: checkCondition per condition
  A->>B: Add filter
  B->>C: chip = buildExpression + describeQuery
  C->>D: combineChips(context)
  D->>S: POST items, body = expression (+ raw-filter?)
  S->>S: validateFilter, then evaluate rows or buckets
  S-->>D: matching rows or buckets, filter mode
  D-->>A: panels draw the mask (and say if over-including)
  A->>C: double-click chip
  C->>B: readExpression(chip) reopens it for editing
```

## Read in this order

| File | Holds |
|---|---|
| [data.md](data.md) | Data structures, with JSON Schemas in [schemas/](schemas/) |
| [builder.md](builder.md) | The builder and chips: rules FB-01 to FB-23, with pseudocode |
| [evaluation.md](evaluation.md) | How the service validates and evaluates a filter: FB-30 to FB-39 |
| [interfaces.md](interfaces.md) | Every operation's signature, pre- and postconditions and errors |
| [open-questions.md](../open-questions.md) | Undecided and decided questions, for every slice (this slice: OQ-01 to OQ-05, all decided) |
| [fixtures/](fixtures/) | Conformance cases for every operation |

## Out of scope for this slice

Saving and loading named sets of chips, the slider panel's own behaviour (only the chips it
makes are covered), spatial and temporal operators, arithmetic, and comparing one
parameter with another. The service accepts some of these; later slices specify them.
