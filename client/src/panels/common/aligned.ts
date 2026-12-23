/** Series aligned on one time axis for the Timeline, with breaks at gaps (FR-32, FR-35). */
import { typicalStep } from './series';

type Row = (number | null | undefined)[];

/** Align series on time, inserting a null row at every gap so lines break (FR-32). */
export function buildAligned(
  time: Float64Array,
  cols: Float64Array[],
  gapFactor = 1.5,
  stepOverride?: number,
): Row[] {
  const step = stepOverride ?? typicalStep(time);
  const out: Row[] = [[], ...cols.map(() => [] as Row)];
  for (let i = 0; i < time.length; i++) {
    if (i > 0 && time[i]! - time[i - 1]! > step * gapFactor) {
      out[0]!.push((time[i - 1]! + time[i]!) / 2);
      for (let c = 0; c < cols.length; c++) out[c + 1]!.push(null);
    }
    out[0]!.push(time[i]!);
    for (let c = 0; c < cols.length; c++) {
      const v = cols[c]![i]!;
      out[c + 1]!.push(Number.isFinite(v) ? v : null);
    }
  }
  return out;
}

/**
 * Several packs on one time axis (FR-35, decision record 0007). Each group is one pack's
 * rows; its gaps break its own lines only. Where a group has no reading at a time on the
 * shared axis its value is undefined, which the plot skips without breaking the line.
 */
export function buildPackAligned(
  groups: { time: Float64Array; cols: Float64Array[] }[],
  gapFactor = 1.5,
  stepOverride?: number,
): Row[] {
  if (groups.length === 1)
    return buildAligned(groups[0]!.time, groups[0]!.cols, gapFactor, stepOverride);
  const own = groups.map((g) => buildAligned(g.time, g.cols, gapFactor, stepOverride));
  const x = [...new Set(own.flatMap((a) => a[0] as number[]))].sort((a, b) => a - b);
  const at = new Map(x.map((t, i) => [t, i]));
  const out: Row[] = [x];
  for (const a of own) {
    const pos = (a[0] as number[]).map((t) => at.get(t)!);
    for (let c = 1; c < a.length; c++) {
      const row: Row = new Array<number | null | undefined>(x.length).fill(undefined);
      pos.forEach((p, k) => (row[p] = a[c]![k]));
      out.push(row);
    }
  }
  return out;
}
