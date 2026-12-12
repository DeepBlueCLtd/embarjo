/** Histogram bins for a slider (FR-33). Missing values are skipped and counted. */
export interface Histogram {
  lo: number;
  hi: number;
  counts: number[];
  missing: number;
}

export function histogram(values: ArrayLike<number>, bins = 30): Histogram | null {
  let lo = Infinity;
  let hi = -Infinity;
  let missing = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      missing++;
      continue;
    }
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo > hi) return null;
  if (lo === hi) hi = lo + 1;
  const counts = new Array<number>(bins).fill(0);
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    counts[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins))]!++;
  }
  return { lo, hi, counts, missing };
}

/** The CQL2 expression and chip label for a slider's range. */
export function sliderExpr(parameter: string, lo: number | null, hi: number | null) {
  const prop = { property: parameter };
  if (lo !== null && hi !== null) return { op: 'between', args: [prop, lo, hi] };
  if (lo !== null) return { op: '>=', args: [prop, lo] };
  if (hi !== null) return { op: '<=', args: [prop, hi] };
  return null;
}
