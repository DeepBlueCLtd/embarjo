/**
 * Rules the contract states that both implementations and the client share.
 * Each is tested against the vectors in contracts/vectors/, which the Python service
 * tests read too, so the two implementations cannot drift (R-10).
 */

/** Raw-row cut-off per context (AR-05, contract §6.3). */
export const ROW_LIMIT = 200_000;

/** Overview levels, finest first (AR-05, contract §2.3). */
export const LEVELS = [
  { collection: 'observations-10s', seconds: 10 },
  { collection: 'observations-1m', seconds: 60 },
  { collection: 'observations-10m', seconds: 600 },
  { collection: 'observations-1h', seconds: 3600 },
] as const;

export type ObservationCollection = 'observations' | (typeof LEVELS)[number]['collection'];

/** Exact filtering on overview levels is offered up to this window (FR-34) [proposed]. */
export const RAW_FILTER_MAX_SECONDS = 31 * 86_400;

/**
 * Contract §6.3: raw rows if the window holds at most ROW_LIMIT paired rows (1 Hz),
 * otherwise the finest overview level whose bucket count is at most ROW_LIMIT.
 */
export function chooseCollection(windowSeconds: number): {
  collection: ObservationCollection;
  bucketSeconds: number;
} {
  if (windowSeconds <= ROW_LIMIT) return { collection: 'observations', bucketSeconds: 1 };
  for (const level of LEVELS) {
    if (Math.ceil(windowSeconds / level.seconds) <= ROW_LIMIT) {
      return { collection: level.collection, bucketSeconds: level.seconds };
    }
  }
  const coarsest = LEVELS[LEVELS.length - 1]!;
  return { collection: coarsest.collection, bucketSeconds: coarsest.seconds };
}

/**
 * Contract §2.2 naming rule: lower case, any run of non-alphanumeric characters replaced
 * by a single underscore, leading and trailing underscores removed.
 */
export function normaliseName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function measuredName(sensor: string, column: string): string {
  return `${normaliseName(sensor)}_${normaliseName(column)}`;
}

export function derivedName(model: string, output: string): string {
  return `${normaliseName(model)}__${normaliseName(output)}`;
}

/** Bucket start for a time (seconds since epoch), aligned to the epoch. */
export function bucketStart(epochSeconds: number, bucketSeconds: number): number {
  return Math.floor(epochSeconds / bucketSeconds) * bucketSeconds;
}

/** Circular mean (degrees, 0..360) and spread (1 - mean resultant length, 0..1). */
export function circularStats(degrees: readonly number[]): {
  cmean: number | null;
  cspread: number | null;
} {
  let s = 0;
  let c = 0;
  let n = 0;
  for (const d of degrees) {
    if (!Number.isFinite(d)) continue;
    const r = (d * Math.PI) / 180;
    s += Math.sin(r);
    c += Math.cos(r);
    n++;
  }
  if (n === 0) return { cmean: null, cspread: null };
  const R = Math.hypot(s, c) / n;
  let mean = round((Math.atan2(s, c) * 180) / Math.PI, 6);
  if (mean < 0) mean += 360;
  if (mean >= 360) mean -= 360;
  return { cmean: mean + 0, cspread: round(1 - R, 6) + 0 };
}

/** Most common value with counts; ties go to the value that sorts first. */
export function modeWithCounts(values: readonly (string | null)[]): {
  mode: string | null;
  counts: Record<string, number>;
} {
  const counts: Record<string, number> = {};
  for (const v of values) if (v !== null && v !== '') counts[v] = (counts[v] ?? 0) + 1;
  let mode: string | null = null;
  for (const k of Object.keys(counts).sort())
    if (mode === null || counts[k]! > counts[mode]!) mode = k;
  return { mode, counts };
}

export function round(x: number, places: number): number {
  const f = 10 ** places;
  return Math.round(x * f) / f;
}

export function toIso(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().replace('.000Z', 'Z');
}

export function fromIso(iso: string): number {
  return Date.parse(iso) / 1000;
}
