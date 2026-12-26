/**
 * The enrichments against Python reference results (SRD V-03): golden SYNTHETIC inputs
 * and the answers NumPy gives for them, in contracts/vectors/enrichments.json, written by
 * tools/reference/enrichments.py. No expected value here comes from this code.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const VECTORS = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../contracts/vectors/enrichments.json',
);

type Cell = number | null | 'inf' | '-inf';
const num = (v: Cell): number =>
  v === null ? NaN : v === 'inf' ? Infinity : v === '-inf' ? -Infinity : v;

const ref = JSON.parse(readFileSync(VECTORS, 'utf8'));
const column = (name: string): number[] => (ref.columns[name] as Cell[]).map(num);
const time = (ref.time as number[]).slice();
const { relative, absolute } = ref.tolerance as { relative: number; absolute: number };

/** Equal within the stated tolerance; a missing reference value must be NaN here. */
function same(got: number, want: Cell, where: string): void {
  const w = num(want);
  if (Number.isNaN(w)) expect(got, where).toBeNaN();
  else
    expect(Math.abs(got - w), `${where}: ${got} against ${w}`).toBeLessThanOrEqual(
      absolute + relative * Math.abs(w),
    );
}

describe('enrichments against Python reference results [FR-43] [FR-72] [V-03]', () => {
  it('descriptive statistics, with missing and non-finite values left out and counted [FR-43] [FR-72]', () => {
    const inputs: Record<string, number[]> = {};
    for (const name of Object.keys(ref.columns)) inputs[name] = column(name);
    for (const [name, values] of Object.entries(ref.small as Record<string, Cell[]>))
      inputs[name] = values.map(num);
    expect(Object.keys(inputs).sort()).toEqual(Object.keys(ref.descriptive).sort());
    for (const [name, values] of Object.entries(inputs)) {
      const got = descriptive(values) as unknown as Record<string, number>;
      const want = ref.descriptive[name] as Record<string, Cell>;
      expect(got.n, name).toBe(want.n);
      expect(got.excluded, name).toBe(want.excluded);
      for (const stat of ['mean', 'sd', 'min', 'p05', 'median', 'p95', 'max'])
        same(got[stat]!, want[stat]!, `${name} ${stat}`);
    }
  });

  it('rolling mean within each contiguous run, at every row [FR-44] [FR-72]', () => {
    const runs = ref.runs as [number, number][];
    for (const c of ref.rollingMean as { column: string; window: number; expect: Cell[] }[]) {
      const got = rollingMean(time, column(c.column), c.window, runs);
      expect(got.length).toBe(c.expect.length);
      c.expect.forEach((want, i) => same(got[i]!, want, `${c.column} W=${c.window} row ${i}`));
    }
  });

  it('linear regression: slope, intercept and r², or missing when it cannot be fitted [FR-43] [FR-72]', () => {
    for (const c of ref.regression as { x: string; y: string; expect: Record<string, Cell> }[]) {
      const got = regression(column(c.x), column(c.y)) as unknown as Record<string, number>;
      expect(got.n, `${c.y} on ${c.x}`).toBe(c.expect.n);
      expect(got.excluded, `${c.y} on ${c.x}`).toBe(c.expect.excluded);
      for (const stat of ['slope', 'intercept', 'r2'])
        same(got[stat]!, c.expect[stat]!, `${c.y} on ${c.x} ${stat}`);
    }
  });

  it('correlation matrix over the rows each pair shares [FR-43] [FR-72]', () => {
    const names = ref.correlation.columns as string[];
    const got = correlationMatrix(names.map(column));
    const want = ref.correlation.expect as { r: Cell[][]; n: number[][] };
    expect(got.n).toEqual(want.n);
    for (let a = 0; a < names.length; a++)
      for (let b = 0; b < names.length; b++)
        same(got.r[a]![b]!, want.r[a]![b]!, `${names[a]} with ${names[b]}`);
  });

  it('down-sampling takes row floor(i × N / B) [FR-43] [FR-72]', () => {
    for (const c of ref.downsample as {
      total: number;
      budget: number;
      n: number;
      sum: number;
      first: number[];
      last: number[];
    }[]) {
      const got = downsample(c.total, c.budget);
      const where = `${c.total} rows, budget ${c.budget}`;
      expect(got.n, where).toBe(c.n);
      expect(got.total, where).toBe(c.total);
      expect(Array.from(got.idx.slice(0, 5)), where).toEqual(c.first);
      expect(Array.from(got.idx.slice(-5)), where).toEqual(c.last);
      expect(
        got.idx.reduce((a, b) => a + b, 0),
        where,
      ).toBe(c.sum);
    }
    expect(BUDGETS).toEqual({ kmeans: 50_000, correlation: 50_000, other: 200_000 });
  });

  it('k-means finds planted groups; centroids are the group means in original units [FR-43] [FR-72]', () => {
    const k = ref.kmeans as {
      columns: Cell[][];
      k: number;
      groups: number[][];
      centroids: number[][];
      n: number;
      total: number;
      excluded: number;
    };
    const cols = k.columns.map((c) => c.map(num));
    const got = kmeans(cols, k.k);
    expect([got.n, got.total, got.excluded]).toEqual([k.n, k.total, k.excluded]);
    const used = new Set(k.groups.flat());
    got.labels.forEach((label, row) => expect(label === -1, `row ${row}`).toBe(!used.has(row)));
    k.groups.forEach((rows, g) => {
      const labels = new Set(rows.map((r) => got.labels[r]));
      expect(labels.size, `group ${g} is one cluster`).toBe(1);
      const centroid = got.centroids[[...labels][0]!]!;
      centroid.forEach((v, d) => same(v, k.centroids[g]![d]!, `group ${g} centroid ${d}`));
    });
    expect(new Set(k.groups.map((rows) => got.labels[rows[0]!])).size).toBe(k.k);
    // The initial centroids are saved so the result can be repeated.
    const again = kmeans(cols, k.k, got.initial);
    expect(Array.from(again.labels)).toEqual(Array.from(got.labels));
  });
});
