// Panel conformance fixtures (docs/spec/panels/fixtures/) against the client's panel
// helpers. Panels run only in the browser, so there is no service runner.
import { contiguousRuns } from '../../../client/src/data/dataLayer.ts';
import { categorical, viridis } from '../../../client/src/panels/common/colour.ts';
import { resolutionLabel, typicalStep } from '../../../client/src/panels/common/series.ts';
import { autoProjection } from '../../../client/src/panels/map/projections.ts';
import { histogram, sliderExpr } from '../../../client/src/panels/sliders/histogram.ts';
import { formatDuration, formatNumber } from '../../../client/src/util/format.ts';
import { runSlice } from '../../spec/run.mjs';

const nums = (xs) => Float64Array.from(xs, (x) => (x === null ? NaN : x));

runSlice('panels', '[FR-31] [FR-33] [FR-35] [FR-37] [FR-44] [FR-68]', {
  histogram: ({ values, bins }) => histogram(nums(values), bins),
  sliderExpression: ({ parameter, lo, hi }) => sliderExpr(parameter, lo, hi),
  contiguousRuns: ({ time, step }) => contiguousRuns(nums(time), step),
  typicalStep: ({ time }) => typicalStep(nums(time)),
  viridis: ({ t }) => viridis(t === null ? NaN : t),
  categoricalColour: ({ i }) => categorical(i),
  autoProjection: ({ lat }) => autoProjection(lat),
  resolutionLabel: ({ collection, bucketSeconds }) => resolutionLabel(collection, bucketSeconds),
  formatDuration: ({ seconds }) => formatDuration(seconds),
  formatNumber: ({ x }) => formatNumber(x),
});
