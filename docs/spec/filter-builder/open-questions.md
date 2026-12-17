# Open questions

Behaviour that is not decided. Fixtures for these cases are marked `open` and record
today's behaviour. An implementation should match today's behaviour unless the owner
decides otherwise, and say which it chose.

| ID | Question | Today | Alternative |
|---|---|---|---|
| **OQ-01** | Should a comparison with *null* be *unknown* (SQL three-valued logic) rather than false? | False, so `not(depth > 20)` keeps rows with no depth, and on buckets `not` keeps empty buckets. | Three-valued: `not(unknown)` is unknown, and unknown rows are dropped. Users then need `or isNull` to keep them. |
| **OQ-02** | Should an `in` list with an empty item (`"1,,2"`) be refused? | Accepted. For a numeric parameter the empty item becomes `0`; for text it becomes `""`. | Refuse with "Values must be numbers" or "Remove the empty item". |
| **OQ-03** | Which order do `<`, `>` use for text? | Ordinal by character code; uppercase before lowercase. Characters outside the Basic Multilingual Plane may order differently between the service and the mock. The builder does not offer these operators for text. | Unicode code point order everywhere. |
| **OQ-04** | Should `and` or `or` with fewer than two arguments be refused? | The builder never sends them; the service and the mock disagree (one fails, one treats an empty `and` as true). | Refuse with `InvalidFilter`, as CQL2 requires two or more. |
| **OQ-05** | What is the longest window for exact filtering? | 31 days, a proposed value. | Owner to confirm. |
