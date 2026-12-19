# Glossary

| Term | Meaning |
|---|---|
| **Trip** | The recorded sensor data of one outing of an uncrewed underwater vehicle. The only term for this. |
| **Parameter** | One measured or derived quantity in a trip, such as a temperature. Has a stable name (`temperature`), a display title and a kind. A measured parameter has the same name in every sensor pack. |
| **Sensor pack** | One set of instruments on the vehicle, recording its own sequence of files. Every pack of a trip has the same instruments. Identified by a pack id. |
| **Pack id** | The lower-cased file name prefix of a pack's files (`PACK1_0001.csv` → `pack1`). "Id order" is code point order of pack ids. |
| **Timeline pack** | The first pack in id order. A multi-pack model's outputs land on its rows. |
| **Row** | One time-stamped reading of one sensor pack: a time, the pack, a position and a value (or no value) for each parameter. Rows are ordered by time, then pack. |
| **Queryables** | The service's published list of a trip's filterable parameters, as JSON Schema properties with a `type` and a `title`. |
| **Overview level** | A pre-computed summary of a trip in fixed time buckets (10 s, 1 min, 10 min, 1 h), used when a time window holds too many rows. |
| **Bucket** | One time slot of an overview level. Holds, per parameter, the minimum and maximum (numbers) or the set of values present (categories). |
| **Envelope** | What a predicate is tested against: a numeric interval, a set of text values, or *null* (no value). A row is an envelope of width zero. |
| **Context** | A named, coloured view onto one trip and one time window. Panels and filters belong to a context. |
| **Condition** | One test in the Filter Builder: a parameter, an operator and one or two values. |
| **Query** | What the Filter Builder edits: conditions, how they combine (AND or OR) and whether the whole is negated. |
| **Filter chip** | One filter shown in the line across the top of the window, belonging to one context. Holds its expression and can be switched off. |
| **Expression** | A filter in CQL2-JSON, the JSON encoding of OGC's Common Query Language 2. |
| **Mask** | How filtered results are shown: excluded data is hidden and lines are never drawn across it. |
| **Over-inclusion** | On overview levels a bucket is kept if any value in it *could* match, so some kept buckets hold no matching row. |
| **Exact filtering** | Filtering raw rows first and summarising after, so an overview level is exact. Offered for short windows only. |
