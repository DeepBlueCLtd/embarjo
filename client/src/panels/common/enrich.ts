/**
 * Browser enrichments (FR-43, FR-44). Pure functions, run in a Web Worker by
 * enrichClient.ts and directly by the tests.
 *
 * NaN contract (FR-43): a missing value is NaN. Every function drops rows where any input
 * it uses is NaN (or not finite), reports how many it dropped as `excluded`, and never
 * imputes. A result that cannot be computed (too few rows, zero variance) is NaN, not 0.
 * Time-dependent results (rolling statistics) are computed per contiguous run and never
 * span excluded data (FR-44).
 */
import { kmeans as mlKmeans } from 'ml-kmeans';
import * as ss from 'simple-statistics';

/** Point budgets [proposed] (FR-43). */
export const BUDGETS = { kmeans: 50_000, correlation: 50_000, other: 200_000 } as const;

export interface Sampled {
  idx: Uint32Array;
  /** Points used. */
  n: number;
  /** Points available. */
  total: number;
}

/** Even-stride down-sampling to a budget; "n of N points" is shown when n < N. */
export function downsample(total: number, budget: number): Sampled {
  if (total <= budget)
    return { idx: Uint32Array.from({ length: total }, (_, i) => i), n: total, total };
  const idx = new Uint32Array(budget);
  const step = total / budget;
  for (let i = 0; i < budget; i++) idx[i] = Math.floor(i * step);
  return { idx, n: budget, total };
}

const ok = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v);

export interface Descriptive {
  n: number;
  excluded: number;
  mean: number;
  sd: number;
  min: number;
  p05: number;
  median: number;
  p95: number;
  max: number;
}

export function descriptive(values: ArrayLike<number>): Descriptive {
  const xs: number[] = [];
  for (let i = 0; i < values.length; i++) if (ok(values[i])) xs.push(values[i]!);
  const excluded = values.length - xs.length;
  if (xs.length === 0)
    return {
      n: 0,
      excluded,
      mean: NaN,
      sd: NaN,
      min: NaN,
      p05: NaN,
      median: NaN,
      p95: NaN,
      max: NaN,
    };
  const sorted = xs.sort((a, b) => a - b);
  return {
    n: xs.length,
    excluded,
    mean: ss.mean(sorted),
    sd: sorted.length > 1 ? ss.sampleStandardDeviation(sorted) : NaN,
    min: sorted[0]!,
    p05: ss.quantileSorted(sorted, 0.05),
    median: ss.quantileSorted(sorted, 0.5),
    p95: ss.quantileSorted(sorted, 0.95),
    max: sorted[sorted.length - 1]!,
  };
}

/**
 * Rolling mean over a trailing time window, restarted at each contiguous run (FR-44).
 * `runs` are [start, end) row ranges; rows outside every run come back NaN.
 */
export function rollingMean(
  time: ArrayLike<number>,
  values: ArrayLike<number>,
  windowSeconds: number,
  runs: [number, number][],
): Float64Array {
  const out = new Float64Array(values.length).fill(NaN);
  for (const [a, b] of runs) {
    let lo = a;
    // The running sum carries what each addition rounded away (Neumaier), so one wild
    // reading passing through the window leaves no error behind in the later means.
    let sum = 0;
    let carry = 0;
    let n = 0;
    const add = (v: number) => {
      const t = sum + v;
      carry += Math.abs(sum) >= Math.abs(v) ? sum - t + v : v - t + sum;
      sum = t;
    };
    for (let i = a; i < b; i++) {
      if (ok(values[i])) {
        add(values[i]!);
        n++;
      }
      while (time[lo]! < time[i]! - windowSeconds) {
        if (ok(values[lo])) {
          add(-values[lo]!);
          n--;
        }
        lo++;
      }
      if (n === 0) sum = carry = 0;
      out[i] = n > 0 ? (sum + carry) / n : NaN;
    }
  }
  return out;
}

export interface Regression {
  n: number;
  excluded: number;
  slope: number;
  intercept: number;
  r2: number;
}

export function regression(x: ArrayLike<number>, y: ArrayLike<number>): Regression {
  const pts: [number, number][] = [];
  for (let i = 0; i < x.length; i++) if (ok(x[i]) && ok(y[i])) pts.push([x[i]!, y[i]!]);
  const excluded = x.length - pts.length;
  const xs = pts.map((p) => p[0]);
  if (pts.length < 2 || ss.variance(xs) === 0)
    return { n: pts.length, excluded, slope: NaN, intercept: NaN, r2: NaN };
  const { m, b } = ss.linearRegression(pts);
  const r2 = ss.rSquared(pts, ss.linearRegressionLine({ m, b }));
  return { n: pts.length, excluded, slope: m, intercept: b, r2 };
}

/** Pearson correlation for each pair, on rows where both are present (pairwise complete). */
export function correlationMatrix(columns: ArrayLike<number>[]): { r: number[][]; n: number[][] } {
  const k = columns.length;
  const r = Array.from({ length: k }, () => new Array<number>(k).fill(NaN));
  const n = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let a = 0; a < k; a++) {
    for (let b = a; b < k; b++) {
      const xs: number[] = [];
      const ys: number[] = [];
      const ca = columns[a]!;
      const cb = columns[b]!;
      for (let i = 0; i < ca.length; i++) {
        if (ok(ca[i]) && ok(cb[i])) {
          xs.push(ca[i]!);
          ys.push(cb[i]!);
        }
      }
      let v = NaN;
      if (xs.length > 2 && ss.variance(xs) > 0 && ss.variance(ys) > 0)
        v = ss.sampleCorrelation(xs, ys);
      r[a]![b] = r[b]![a] = v;
      n[a]![b] = n[b]![a] = xs.length;
    }
  }
  return { r, n };
}

export interface Clusters {
  /** Cluster per input row; -1 where the row was excluded (NaN) or not sampled. */
  labels: Int32Array;
  /** Centroids in the original units. */
  centroids: number[][];
  /** Initial centroids used, in standardised units; saved so the result can be repeated. */
  initial: number[][];
  n: number;
  total: number;
  excluded: number;
}

/**
 * k-means on standardised (z-score) columns. `initial` reuses saved centroids (FR-43);
 * otherwise k-means++ with a fixed seed so the same data gives the same clusters.
 */
export function kmeans(
  columns: ArrayLike<number>[],
  k: number,
  initial: number[][] | null = null,
): Clusters {
  const total = columns[0]?.length ?? 0;
  const rows: number[] = [];
  for (let i = 0; i < total; i++) if (columns.every((c) => ok(c[i]))) rows.push(i);
  const excluded = total - rows.length;
  const s = downsample(rows.length, BUDGETS.kmeans);
  const used = Array.from(s.idx, (j) => rows[j]!);
  const stats = columns.map((c) => {
    const xs = used.map((i) => c[i]!);
    return {
      mean: xs.length ? ss.mean(xs) : 0,
      sd: xs.length > 1 ? ss.standardDeviation(xs) || 1 : 1,
    };
  });
  const data = used.map((i) => columns.map((c, d) => (c[i]! - stats[d]!.mean) / stats[d]!.sd));
  const labels = new Int32Array(total).fill(-1);
  if (data.length < k)
    return { labels, centroids: [], initial: initial ?? [], n: data.length, total, excluded };
  const init =
    initial && initial.length === k && initial.every((c) => c.length === columns.length)
      ? initial
      : null;
  const result = mlKmeans(data, k, {
    initialization: init ?? 'kmeans++',
    seed: 42,
    maxIterations: 100,
  });
  result.clusters.forEach((c, j) => (labels[used[j]!] = c));
  const centroids = result.centroids.map((c) => c.map((v, d) => v * stats[d]!.sd + stats[d]!.mean));
  const firstInit = init ?? result.centroids.map((c) => [...c]);
  return { labels, centroids, initial: firstInit, n: s.n, total: rows.length + excluded, excluded };
}
