/**
 * The map's climatology heatmap, worked out apart from the drawing (FR-35, FR-12): which
 * depth level to ask for, and the cells of the answer with their outlines and values.
 */
import type { Coverage } from '../../api/api';

/**
 * The depth level to ask for: the one chosen if the climatology still has it, else its
 * shallowest; null when the climatology has no depth levels (then no depth is sent).
 */
export function depthToAsk(levels: number[], chosen: number | null): number | null {
  if (!levels.length) return null;
  return chosen !== null && levels.includes(chosen) ? chosen : levels[0]!;
}

/** Half a cell along an axis of centres: half its spacing, or the other axis's, or 0.5°. */
function half(axis: number[], other: number[]): number {
  for (const a of [axis, other]) if (a.length > 1) return Math.abs(a[1]! - a[0]!) / 2;
  return 0.5;
}

export interface Cell {
  /** The cell's outline, closed, as lon and lat. */
  ring: [number, number][];
  value: number;
}

/**
 * The cells of one level of a one-month cube answer that have a value, each with its
 * outline: half the grid's own spacing either side of the centre. `depth` names the
 * level among the answer's own (none of them: no cells); without it, or where the answer
 * has no levels, the first.
 */
export function heatmapCells(
  cov: Coverage,
  parameter: string,
  depth: number | null = null,
): Cell[] {
  const xs = cov.domain.axes.x.values;
  const ys = cov.domain.axes.y.values;
  const zs = cov.domain.axes.z?.values;
  const level = zs && depth !== null ? zs.indexOf(depth) : 0;
  if (level < 0) return [];
  const all = cov.ranges[parameter]?.values ?? [];
  const values = all.slice(level * xs.length * ys.length, (level + 1) * xs.length * ys.length);
  const hx = half(xs, ys);
  const hy = half(ys, xs);
  const cells: Cell[] = [];
  ys.forEach((y, j) =>
    xs.forEach((x, i) => {
      const value = values[j * xs.length + i];
      if (value == null) return;
      cells.push({
        value,
        ring: [
          [x - hx, y - hy],
          [x + hx, y - hy],
          [x + hx, y + hy],
          [x - hx, y + hy],
          [x - hx, y - hy],
        ],
      });
    }),
  );
  return cells;
}

/**
 * The smallest and largest value of an answer, over every level it holds: the one colour
 * scale for all of them, so that a level's colours can be compared with another's.
 */
export function valueRange(cov: Coverage, parameter: string): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of cov.ranges[parameter]?.values ?? [])
    if (v != null) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  return lo <= hi ? [lo, hi] : null;
}
