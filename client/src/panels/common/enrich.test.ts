import { describe, expect, it } from 'vitest';
import {
  BUDGETS,
  correlationMatrix,
  descriptive,
  downsample,
  kmeans,
  regression,
  rollingMean,
} from './enrich';

describe('enrichments [FR-43] [FR-44]', () => {
  it('descriptive statistics exclude and count missing values, never fill them [FR-43]', () => {
    const d = descriptive([1, 2, NaN, 3, 4, Infinity]);
    expect(d.n).toBe(4);
    expect(d.excluded).toBe(2);
    expect(d.mean).toBe(2.5);
    expect(d.min).toBe(1);
    expect(d.max).toBe(4);
  });

  it('a statistic that cannot be computed is NaN, not 0 [FR-43]', () => {
    expect(descriptive([NaN]).mean).toBeNaN();
    expect(descriptive([5]).sd).toBeNaN();
    expect(regression([1, 1, 1], [1, 2, 3]).slope).toBeNaN();
  });

  it('rolling mean restarts at each contiguous run and leaves gaps empty [FR-44]', () => {
    const time = [0, 1, 2, 10, 11, 12];
    const v = [1, 1, 1, 100, 100, 100];
    const out = rollingMean(time, v, 60, [
      [0, 3],
      [3, 6],
    ]);
    expect(Array.from(out)).toEqual([1, 1, 1, 100, 100, 100]);
    const partial = rollingMean(time, v, 60, [[0, 3]]);
    expect(partial[4]).toBeNaN();
  });

  it('regression recovers a line and reports exclusions [FR-43]', () => {
    const r = regression([0, 1, 2, 3, NaN], [1, 3, 5, 7, 9]);
    expect(r.slope).toBeCloseTo(2);
    expect(r.intercept).toBeCloseTo(1);
    expect(r.r2).toBeCloseTo(1);
    expect(r.excluded).toBe(1);
  });

  it('correlation matrix is pairwise complete and symmetric [FR-43]', () => {
    const a = [1, 2, 3, 4, 5];
    const b = [2, 4, 6, 8, NaN];
    const c = [5, 4, 3, 2, 1];
    const { r, n } = correlationMatrix([a, b, c]);
    expect(r[0]![1]).toBeCloseTo(1);
    expect(r[0]![2]).toBeCloseTo(-1);
    expect(r[2]![0]).toBe(r[0]![2]);
    expect(n[0]![1]).toBe(4);
  });

  it('k-means separates clusters and repeats with saved centroids [FR-43]', () => {
    const x: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < 100; i++) {
      x.push(i % 2 ? 10 + (i % 7) * 0.01 : (i % 5) * 0.01);
      y.push(i % 2 ? 10 : 0);
    }
    x.push(NaN);
    y.push(1);
    const first = kmeans([x, y], 2);
    expect(first.excluded).toBe(1);
    expect(first.labels[100]).toBe(-1);
    expect(first.labels[0]).not.toBe(first.labels[1]);
    const again = kmeans([x, y], 2, first.initial);
    expect(Array.from(again.labels)).toEqual(Array.from(first.labels));
  });

  it('down-sampling keeps to the budget and reports n of N [FR-43]', () => {
    const s = downsample(BUDGETS.kmeans * 3, BUDGETS.kmeans);
    expect(s.n).toBe(BUDGETS.kmeans);
    expect(s.total).toBe(BUDGETS.kmeans * 3);
    expect(downsample(10, 100).n).toBe(10);
  });
});
