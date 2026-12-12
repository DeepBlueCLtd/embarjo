/**
 * Reading a parameter out of a query result, whatever the resolution (contract §2.3):
 * raw rows carry `{name}`; overview levels carry `{name}_mean`/`_min`/`_max` (continuous),
 * `{name}_cmean`/`_cspread` (circular) or `{name}_mode` (categorical).
 */
import type { Columns } from '../../api/api';

export interface Series {
  value: Float64Array;
  lo: Float64Array | null;
  hi: Float64Array | null;
}

export function numericSeries(c: Columns, name: string): Series | null {
  const raw = c.numeric[name];
  if (raw) return { value: raw, lo: null, hi: null };
  const mean = c.numeric[`${name}_mean`];
  if (mean)
    return {
      value: mean,
      lo: c.numeric[`${name}_min`] ?? null,
      hi: c.numeric[`${name}_max`] ?? null,
    };
  const cmean = c.numeric[`${name}_cmean`];
  if (cmean) {
    const spread = c.numeric[`${name}_cspread`];
    if (!spread) return { value: cmean, lo: null, hi: null };
    const lo = new Float64Array(cmean.length);
    const hi = new Float64Array(cmean.length);
    for (let i = 0; i < cmean.length; i++) {
      lo[i] = cmean[i]! - spread[i]!;
      hi[i] = cmean[i]! + spread[i]!;
    }
    return { value: cmean, lo, hi };
  }
  return null;
}

export function textSeries(c: Columns, name: string): (string | null)[] | null {
  return c.text[name] ?? c.text[`${name}_mode`] ?? null;
}

/** Human description of a resolution (FR-31). */
export function resolutionLabel(collection: string, bucketSeconds: number): string {
  if (collection === 'observations') return 'Raw rows';
  const unit =
    bucketSeconds >= 3600
      ? `${bucketSeconds / 3600} h`
      : bucketSeconds >= 60
        ? `${bucketSeconds / 60} min`
        : `${bucketSeconds} s`;
  return `${unit} overview (mean, min–max)`;
}

/** Typical spacing of a time column: the median step, used to find gaps (FR-32, FR-44). */
export function typicalStep(time: Float64Array): number {
  if (time.length < 2) return 1;
  const n = Math.min(time.length - 1, 2001);
  const stride = Math.max(1, Math.floor((time.length - 1) / n));
  const steps: number[] = [];
  for (let i = stride; i < time.length; i += stride)
    steps.push((time[i]! - time[i - stride]!) / stride);
  steps.sort((a, b) => a - b);
  return Math.max(steps[Math.floor(steps.length / 2)] ?? 1, 1e-6);
}
