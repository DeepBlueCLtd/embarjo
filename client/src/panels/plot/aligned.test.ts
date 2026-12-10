import { describe, expect, it } from 'vitest';
import { buildAligned } from './TimeSeries';

describe('time-series lines [FR-32]', () => {
  it('inserts a break at gaps so lines never join across excluded data [FR-32] [FR-44]', () => {
    const time = Float64Array.from([0, 1, 2, 10, 11]);
    const v = Float64Array.from([1, 2, NaN, 4, 5]);
    const [t, y] = buildAligned(time, [v]);
    expect(t).toEqual([0, 1, 2, 6, 10, 11]);
    expect(y).toEqual([1, 2, null, null, 4, 5]);
  });
});
