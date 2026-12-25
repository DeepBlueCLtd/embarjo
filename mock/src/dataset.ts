/**
 * In-memory form of one built dataset (the mock's equivalent of a dataset SQLite file).
 * Rebuilt from the trip files, never migrated (AR-03). One row per sensor pack reading,
 * ordered by time then pack; overview levels are built per pack (decision record 0007).
 */
import type { ParameterKind } from '@embarjo/contracts';
import { LEVELS, bucketStart, circularStats, modeWithCounts } from '@embarjo/contracts';

export interface ColumnSet {
  time: Float64Array;
  /** Each row's sensor pack. */
  pack: string[];
  lat: Float64Array;
  lon: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
}

export type LevelColumn =
  /** `values`: how many rows of the bucket have a value, so a filter can tell some do not. */
  | {
      kind: 'continuous';
      min: Float64Array;
      max: Float64Array;
      mean: Float64Array;
      values: Int32Array;
    }
  | { kind: 'circular'; cmean: Float64Array; cspread: Float64Array; values: Int32Array }
  | { kind: 'categorical'; mode: (string | null)[]; counts: Record<string, number>[] };

export interface Level {
  seconds: number;
  start: Float64Array;
  n: Int32Array;
  lat: Float64Array;
  lon: Float64Array;
  /** Each bucket row's sensor pack. */
  pack: string[];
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

/** The rows of one pack (or any index list), in order. */
export function takeRows(rows: ColumnSet, idx: number[]): ColumnSet {
  return {
    time: Float64Array.from(idx, (i) => rows.time[i]!),
    pack: idx.map((i) => rows.pack[i]!),
    lat: Float64Array.from(idx, (i) => rows.lat[i]!),
    lon: Float64Array.from(idx, (i) => rows.lon[i]!),
    numeric: Object.fromEntries(
      Object.entries(rows.numeric).map(([k, v]) => [k, Float64Array.from(idx, (i) => v[i]!)]),
    ),
    text: Object.fromEntries(
      Object.entries(rows.text).map(([k, v]) => [k, idx.map((i) => v[i] ?? null)]),
    ),
  };
}

/** Pack ids present, in code point order. */
export function packIds(pack: string[]): string[] {
  return [...new Set(pack)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** One level built separately for each pack, then ordered by bucket start and pack. */
export function buildLevel(
  rows: ColumnSet,
  kinds: Record<string, ParameterKind>,
  seconds: number,
): Level {
  const ids = packIds(rows.pack);
  if (ids.length <= 1) return buildPackLevel(rows, kinds, seconds, ids[0] ?? '');
  const parts = ids.map((id) =>
    buildPackLevel(
      takeRows(
        rows,
        rows.pack.flatMap((p, i) => (p === id ? [i] : [])),
      ),
      kinds,
      seconds,
      id,
    ),
  );
  const order: [number, number][] = [];
  parts.forEach((lv, k) => lv.start.forEach((_s, g) => order.push([k, g])));
  order.sort(
    ([ka, ga], [kb, gb]) =>
      parts[ka]!.start[ga]! - parts[kb]!.start[gb]! ||
      (ids[ka]! < ids[kb]! ? -1 : ids[ka]! > ids[kb]! ? 1 : 0),
  );
  const f64 = (get: (lv: Level) => ArrayLike<number>) =>
    Float64Array.from(order, ([k, g]) => get(parts[k]!)[g]!);
  const out: Level = {
    seconds,
    start: f64((lv) => lv.start),
    n: Int32Array.from(order, ([k, g]) => parts[k]!.n[g]!),
    lat: f64((lv) => lv.lat),
    lon: f64((lv) => lv.lon),
    pack: order.map(([k]) => ids[k]!),
    columns: {},
  };
  for (const [name, c] of Object.entries(parts[0]!.columns)) {
    const at = <T>(get: (col: LevelColumn) => ArrayLike<T>) =>
      order.map(([k, g]) => get(parts[k]!.columns[name]!)[g]!);
    if (c.kind === 'continuous') {
      const pick = (key: 'min' | 'max' | 'mean') =>
        Float64Array.from(at((col) => (col as typeof c)[key]));
      out.columns[name] = {
        kind: c.kind,
        min: pick('min'),
        max: pick('max'),
        mean: pick('mean'),
        values: Int32Array.from(at((col) => (col as typeof c).values)),
      };
    } else if (c.kind === 'circular') {
      const pick = (key: 'cmean' | 'cspread') =>
        Float64Array.from(at((col) => (col as typeof c)[key]));
      out.columns[name] = {
        kind: c.kind,
        cmean: pick('cmean'),
        cspread: pick('cspread'),
        values: Int32Array.from(at((col) => (col as typeof c).values)),
      };
    } else {
      out.columns[name] = {
        kind: c.kind,
        mode: at((col) => (col as typeof c).mode),
        counts: at((col) => (col as typeof c).counts),
      };
    }
  }
  return out;
}

function buildPackLevel(
  rows: ColumnSet,
  kinds: Record<string, ParameterKind>,
  seconds: number,
  pack: string,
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
    pack: new Array<string>(m).fill(pack),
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
      const values = new Int32Array(m);
      groups.forEach(([a, b], g) => {
        const s = circularStats(Array.from(arr.subarray(a, b)));
        cmean[g] = s.cmean ?? NaN;
        cspread[g] = s.cspread ?? NaN;
        for (let i = a; i < b; i++) if (Number.isFinite(arr[i]!)) values[g]!++;
      });
      level.columns[name] = { kind: 'circular', cmean, cspread, values };
    } else {
      const min = new Float64Array(m);
      const max = new Float64Array(m);
      const avg = new Float64Array(m);
      const values = new Int32Array(m);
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
        values[g] = k;
      });
      level.columns[name] = { kind: 'continuous', min, max, mean: avg, values };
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

/** The first index whose time is after `t`: the end of a window that includes `t`. */
export function upperBound(times: Float64Array, t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
