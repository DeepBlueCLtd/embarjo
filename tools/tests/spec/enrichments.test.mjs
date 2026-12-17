// Browser enrichment conformance fixtures (docs/spec/enrichments/fixtures/) against the
// client's enrichment functions. Enrichments run only in the browser, so there is no
// service runner.
import {
  correlationMatrix,
  descriptive,
  downsample,
  kmeans,
  regression,
  rollingMean,
} from '../../../client/src/panels/common/enrich.ts';
import { runSlice } from '../../spec/run.mjs';

const nums = (xs) => Float64Array.from(xs, (x) => (x === null ? NaN : x));
const orNull = (x) => (Number.isFinite(x) ? x : null);
const nulls = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, orNull(v)]));

runSlice('enrichments', '[FR-43] [FR-44]', {
  descriptive: ({ values }) => nulls(descriptive(nums(values))),
  rollingMean: ({ time, values, windowSeconds, runs }) =>
    [...rollingMean(nums(time), nums(values), windowSeconds, runs)].map(orNull),
  regression: ({ x, y }) => nulls(regression(nums(x), nums(y))),
  correlationMatrix: ({ columns }) => {
    const { r, n } = correlationMatrix(columns.map(nums));
    return { r: r.map((row) => row.map(orNull)), n };
  },
  downsample: ({ total, budget }) => {
    const s = downsample(total, budget);
    return { idx: [...s.idx], n: s.n, total: s.total };
  },
  kmeans: ({ columns, k }) => {
    const c = kmeans(columns.map(nums), k);
    const groups = new Map();
    c.labels.forEach((l, i) => {
      if (l >= 0) groups.set(l, [...(groups.get(l) ?? []), i]);
    });
    return {
      groups: [...groups.values()].sort((a, b) => a[0] - b[0]),
      excluded: c.excluded,
      n: c.n,
    };
  },
});
