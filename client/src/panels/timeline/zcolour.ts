/**
 * Colour along a Timeline line by a third parameter (FR-35): the line takes, at each
 * time, the colour of the Z value there, on one scale shared by every lane.
 */
import { viridis } from '../common/colour';

export interface ZStop {
  /** Time of the reading. */
  t: number;
  colour: string;
}

/**
 * Colour stops for one pack's readings: at most `max` of them, evenly spaced through the
 * rows, each the viridis colour of its Z value within `range`. A missing Z is grey.
 */
export function zStops(
  time: ArrayLike<number>,
  z: ArrayLike<number>,
  range: [number, number],
  max = 256,
): ZStop[] {
  const n = time.length;
  if (n === 0) return [];
  const stride = Math.max(1, Math.ceil(n / max));
  const span = range[1] - range[0] || 1;
  const out: ZStop[] = [];
  for (let i = 0; i < n; i += stride)
    out.push({ t: time[i]!, colour: viridis((z[i]! - range[0]) / span) });
  return out;
}
