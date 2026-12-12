/**
 * In-memory form of one built dataset (the mock's equivalent of a dataset SQLite file).
 * Rebuilt from the trip files, never migrated (AR-03).
 */
import type { ParameterKind } from '@embarjo/contracts';
import { LEVELS, bucketStart, circularStats, modeWithCounts } from '@embarjo/contracts';

export interface ColumnSet {
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
}

export type LevelColumn =
  | { kind: 'continuous'; min: Float64Array; max: Float64Array; mean: Float64Array }
  | { kind: 'circular'; cmean: Float64Array; cspread: Float64Array }
  | { kind: 'categorical'; mode: (string | null)[]; counts: Record<string, number>[] };

export interface Level {
  seconds: number;
  start: Float64Array;
  n: Int32Array;
  lat: Float64Array;
  lon: Float64Array;
  columns: Record<string, LevelColumn>;
}

export interface DatasetData {
  rows: ColumnSet;
  levels: Level[];
}

/** Build the four overview levels (AR-05) over measured and derived parameters. */
export function buildLevels(rows: ColumnSet, kinds: Record<string, ParameterKind>): Level[] {
  return LEVELS.map(({ seconds }) => buildLevel(rows, kinds, seconds));
}

export function buildLevel(
  rows: ColumnSet,
  kinds: Record<string, ParameterKind>,
  seconds: number,
): Level {
  const n = rows.time.length;
  const groups: [number, number][] = []; // [startIndex, endIndex)
  const starts: number[] = [];
  for (let i = 0; i < n;) {
    const b = bucketStart(rows.time[i]!, seconds);
    let j = i + 1;
    while (j < n && bucketStart(rows.time[j]!, seconds) === b) j++;
    groups.push([i, j]);
    starts.push(b);
    i = j;
  }
  const m = groups.length;
  const level: Level = {
    seconds,
    start: Float64Array.from(starts),
    n: Int32Array.from(groups.map(([a, b]) => b - a)),
    lat: new Float64Array(m),
    lon: new Float64Array(m),
    columns: {},
  };
  groups.forEach(([a, b], g) => {
    level.lat[g] = mean(rows.lat, a, b);
    level.lon[g] = meanLon(rows.lon, a, b);
  });
  for (const [name, arr] of Object.entries(rows.numeric)) {
    if (kinds[name] === 'circular') {
      const cmean = new Float64Array(m);
      const cspread = new Float64Array(m);
      groups.forEach(([a, b], g) => {
        const s = circularStats(Array.from(arr.subarray(a, b)));
        cmean[g] = s.cmean ?? NaN;
        cspread[g] = s.cspread ?? NaN;
      });
      level.columns[name] = { kind: 'circular', cmean, cspread };
    } else {
      const min = new Float64Array(m);
      const max = new Float64Array(m);
      const avg = new Float64Array(m);
      groups.forEach(([a, b], g) => {
        let lo = Infinity;
        let hi = -Infinity;
        let sum = 0;
        let k = 0;
        for (let i = a; i < b; i++) {
          const v = arr[i]!;
          if (Number.isNaN(v)) continue;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          sum += v;
          k++;
        }
        min[g] = k ? lo : NaN;
        max[g] = k ? hi : NaN;
        avg[g] = k ? sum / k : NaN;
      });
      level.columns[name] = { kind: 'continuous', min, max, mean: avg };
    }
  }
  for (const [name, arr] of Object.entries(rows.text)) {
    const mode: (string | null)[] = [];
    const counts: Record<string, number>[] = [];
    for (const [a, b] of groups) {
      const s = modeWithCounts(arr.slice(a, b));
      mode.push(s.mode);
      counts.push(s.counts);
    }
    level.columns[name] = { kind: 'categorical', mode, counts };
  }
  return level;
}

function mean(arr: Float64Array, a: number, b: number): number {
  let s = 0;
  for (let i = a; i < b; i++) s += arr[i]!;
  return s / (b - a);
}

/** Mean longitude that is correct across the antimeridian. */
function meanLon(arr: Float64Array, a: number, b: number): number {
  let s = 0;
  let c = 0;
  for (let i = a; i < b; i++) {
    const r = (arr[i]! * Math.PI) / 180;
    s += Math.sin(r);
    c += Math.cos(r);
  }
  return (Math.atan2(s, c) * 180) / Math.PI;
}

/** Index of the first row with time >= t (binary search). */
export function lowerBound(times: Float64Array, t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
