# Browser enrichments

*Enrichments* are generic statistics computed in the browser at view time on a context's
loaded data: descriptive and rolling statistics, linear regression, a correlation matrix
and k-means clusters. They never run models and never change stored data. Settings are
kept with the view (so presets and undo carry them); results are not. This slice covers
the algorithms, the missing-value contract and point budgets. The panels that show them
are in [panels](../panels/README.md).

Traces to FR-43, FR-44.

> **Pending change.** Sensor pairing is being replaced by one row per sensor pack; the rules below describe today's behaviour until it is built. See [open questions](../open-questions.md#pending-change-sensor-packs-agreed-19-december-2026-not-yet-built).

## Common rules

- **ENR-01 [Required]** Point budgets **[proposed]**: 50 000 points for k-means and the
  correlation matrix, 200 000 for the others. Over budget, rows are taken at an even
  stride: with N rows and budget B, row ⌊i × N / B⌋ for i = 0 … B − 1. The panel then
  shows "n of N points".
- **ENR-02 [Required]** The missing-value contract: a missing value is not-a-number. Each
  enrichment drops the rows where any value it uses is missing or not finite, reports how
  many it dropped as `excluded`, and never fills values in. A result that cannot be
  computed (too few rows, zero variance) is missing, never 0.
## Algorithms

- **ENR-03 [Required]** Descriptive statistics of one column: `n`, `excluded`, `mean`,
  `sd` (sample standard deviation, divisor n − 1; missing when n < 2), `min`, `p05`,
  `median`, `p95`, `max`. Quantiles use linear interpolation between order statistics:
  for sorted values x₀ … xₙ₋₁ and probability p, h = (n − 1) p and
  q = x⌊h⌋ + (h − ⌊h⌋)(x⌈h⌉ − x⌊h⌋). No values gives n = 0 and every statistic missing.
- **ENR-04 [Required]** Rolling mean over a trailing time window W, computed separately
  for each *contiguous run* of rows (PAN-05) so it never spans excluded data: at row i
  of a run, the mean of the present values at rows j of the same run with
  tᵢ − W ≤ tⱼ ≤ tᵢ; missing if there are none. Rows outside every run are missing.
- **ENR-05 [Required]** Linear regression of y on x over rows where both are present:
  least-squares `slope` and `intercept`, and `r2` = 1 − SSres / SStot. Fewer than two
  rows, or all x equal, gives missing slope, intercept and r2; `n` and `excluded` are
  always given.
- **ENR-06 [Required]** Correlation matrix of k columns: for each pair, the Pearson
  correlation over the rows where both are present (pairwise complete), and that row
  count. Missing when the pair has at most two rows or either column is constant. The
  matrix is symmetric; the diagonal is 1 for a non-constant column.
- **ENR-07 [Required]** k-means on k clusters over the rows where every chosen column is
  present (down-sampled to the budget): each column is standardised (subtract its mean,
  divide by its population standard deviation, or by 1 if that is 0); initial centroids
  are the saved ones if the panel holds k of the right dimension, otherwise k-means++
  with a fixed seed so the same data gives the same clusters; at most 100 iterations.
  The result gives each input row a cluster, or none if it was excluded or not sampled,
  the centroids in original units, the initial centroids used (saved with the panel's
  settings so the result can be repeated), `n` (points used), `total` and `excluded`.
  Fewer usable rows than k gives no clusters. The exact assignment for data without a
  clear structure depends on the k-means++ implementation **[Incidental]**.

- **ENR-08 [Required]** Enrichments run off the interface thread (a background worker),
  so the panels stay responsive; a result for settings that have since changed is
  discarded.

## Fixtures

| File | Operation |
|---|---|
| [descriptive.json](fixtures/descriptive.json) | `descriptive(values)` |
| [rolling-mean.json](fixtures/rolling-mean.json) | `rollingMean(time, values, windowSeconds, runs)` |
| [regression.json](fixtures/regression.json) | `regression(x, y)` |
| [correlation.json](fixtures/correlation.json) | `correlationMatrix(columns)` |
| [downsample.json](fixtures/downsample.json) | `downsample(total, budget)` |
| [kmeans.json](fixtures/kmeans.json) | `kmeans(columns, k)`, compared as groups of rows so cluster numbering does not matter |

In fixtures, `null` stands for a missing value in inputs and results.
