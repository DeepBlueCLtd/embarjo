/**
 * Matching sensor packs in time, the mock's copy of the helper library's one alignment
 * function (FR-23, decision record 0007). Multi-pack models call `align(chunk)`; they never
 * write their own matching. Matching is on time only (packs share a vehicle): for each
 * reading of the timeline pack inside the chunk's span, each pack contributes its nearest
 * reading within the tolerance, the earlier one on a tie; otherwise its values are missing.
 */
import type { Chunk } from './models';

/** Default tolerance, seconds [proposed] (FR-23). */
export const TOLERANCE = 0.5;

type Column = Float64Array | (string | null)[];

export interface Aligned {
  /** The timeline pack's readings inside the span; one model output value per row. */
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  timeline: string;
  /** values[pack][name]: that pack's matched values, with lat and lon included. */
  values: Record<string, Record<string, Column>>;
}

/** Index in `source` (ascending) of the nearest time within `tolerance`, earlier on a tie; -1 if none. */
export function nearest(
  target: ArrayLike<number>,
  source: ArrayLike<number>,
  tolerance: number,
): Int32Array {
  const out = new Int32Array(target.length).fill(-1);
  const n = source.length;
  for (let k = 0; k < target.length; k++) {
    const t = target[k]!;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (source[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    const dRight = lo < n ? source[lo]! - t : Infinity;
    const dLeft = lo > 0 ? t - source[lo - 1]! : Infinity;
    const pick = dLeft <= dRight ? lo - 1 : lo;
    if (Math.min(dLeft, dRight) <= tolerance) out[k] = pick;
  }
  return out;
}

function take(col: Column, rows: number[], idx: Int32Array): Column {
  if (col instanceof Float64Array)
    return Float64Array.from(idx, (i) => (i >= 0 ? col[rows[i]!]! : NaN));
  return Array.from(idx, (i) => (i >= 0 ? (col[rows[i]!] ?? null) : null));
}

export function align(chunk: Chunk, tolerance = TOLERANCE): Aligned {
  const onLine: number[] = [];
  chunk.pack.forEach((p, i) => {
    if (p === chunk.timeline && chunk.core[i]) onLine.push(i);
  });
  const target = Float64Array.from(onLine, (i) => chunk.time[i]!);
  const ids = [...new Set(chunk.pack)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const values: Aligned['values'] = {};
  for (const p of ids) {
    const rows = chunk.pack.flatMap((q, i) => (q === p ? [i] : []));
    const idx = nearest(
      target,
      Float64Array.from(rows, (i) => chunk.time[i]!),
      tolerance,
    );
    values[p] = {
      lat: take(chunk.lat, rows, idx),
      lon: take(chunk.lon, rows, idx),
      ...Object.fromEntries(
        Object.entries(chunk.columns).map(([name, col]) => [name, take(col, rows, idx)]),
      ),
    };
  }
  return {
    time: target,
    lat: Float64Array.from(onLine, (i) => chunk.lat[i]!),
    lon: Float64Array.from(onLine, (i) => chunk.lon[i]!),
    timeline: chunk.timeline,
    values,
  };
}
