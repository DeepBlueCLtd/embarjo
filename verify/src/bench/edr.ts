/**
 * The query bench's own arithmetic (VV-14): the request each EDR query type makes from
 * the inputs a reader sets, the reading of a CoverageJSON answer, and the observations
 * the page makes about an answer. Nothing here is product code, and nothing here works a
 * value out: every value drawn comes from the service's reply.
 */
import type { LonLat } from './map';

export type { LonLat };

/** The query types OGC API - EDR names, in the standard's order. */
export const QUERY_TYPES = [
  'position',
  'radius',
  'area',
  'cube',
  'trajectory',
  'corridor',
  'locations',
  'items',
  'instances',
] as const;
export type QueryType = (typeof QUERY_TYPES)[number];

/** What a tap on the map sets for each query type. */
export const INPUT_OF: Record<QueryType, 'point' | 'box' | 'shape' | 'none'> = {
  position: 'point',
  radius: 'point',
  area: 'shape',
  cube: 'box',
  trajectory: 'shape',
  corridor: 'shape',
  locations: 'none',
  items: 'none',
  instances: 'none',
};

export interface Inputs {
  type: QueryType;
  point: LonLat;
  /** Two opposite corners, in the order tapped. */
  box: [LonLat, LonLat];
  /** The vertices tapped, not closed. */
  shape: LonLat[];
  /** Parameter names; empty asks for every parameter (the parameter is left out). */
  parameters: string[];
  /** Calendar months 1 to 12, first and last; null leaves the time out (all months). */
  months: [number, number] | null;
  /** The distance of a radius query, and its unit. */
  within: number;
  units: Unit;
  /**
   * The depth asked for, as typed: one depth, a list or a range in metres. Empty leaves
   * `z` out, which is all a climatology without depth levels accepts.
   */
  depth: string;
}

/** The units of distance the service takes, in metres. */
export const UNITS = { km: 1000, m: 1, nmi: 1852 } as const;
export type Unit = keyof typeof UNITS;

/** The types the service answers; the others are sent to show its refusal. */
export const ANSWERED: QueryType[] = ['position', 'radius', 'area', 'cube', 'trajectory'];

export const COLLECTION = '/collections/climatology';

/** A coordinate as a reader would type it: at most four decimals, no trailing zeros. */
export const num = (v: number) => String(Math.round(v * 1e4) / 1e4);
const pair = (p: LonLat) => `${num(p[0])} ${num(p[1])}`;

/** The time the collection gives a calendar month (its monthly axis). */
export const monthTime = (m: number) => `2000-${String(m).padStart(2, '0')}-15T00:00:00Z`;

/** West, south, east, north of the two corners. */
export function bboxOf(box: [LonLat, LonLat]): [number, number, number, number] {
  const [a, b] = box;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * The request for the inputs, written as a reader would type it (not percent-encoded).
 * The answered types use exactly the parameters the contract gives them; the others use
 * the parameters the standard gives them, so that the service's refusal is of a
 * well-formed request. A path is sent without times, so it is given one month: the first
 * month chosen, or January.
 */
export function requestPath(i: Inputs): string {
  const q: string[] = [];
  const line = () => `LINESTRING(${i.shape.map(pair).join(',')})`;
  if (i.type === 'position') q.push(`coords=POINT(${pair(i.point)})`);
  if (i.type === 'radius')
    q.push(`coords=POINT(${pair(i.point)})`, `within=${num(i.within)}`, `within-units=${i.units}`);
  if (i.type === 'area') {
    const ring = i.shape.length ? [...i.shape, i.shape[0]!] : [];
    q.push(`coords=POLYGON((${ring.map(pair).join(',')}))`);
  }
  if (i.type === 'cube') q.push(`bbox=${bboxOf(i.box).map(num).join(',')}`);
  if (i.type === 'trajectory') q.push(`coords=${line()}`);
  if (i.type === 'corridor')
    q.push(
      `coords=${line()}`,
      'corridor-width=100',
      'width-units=km',
      'corridor-height=1',
      'height-units=m',
    );
  if (INPUT_OF[i.type] !== 'none') {
    if (i.parameters.length) q.push(`parameter-name=${i.parameters.join(',')}`);
    if (i.type === 'trajectory') q.push(`datetime=${monthTime(i.months?.[0] ?? 1)}`);
    else if (i.months) {
      const [a, b] = i.months;
      q.push(`datetime=${a === b ? monthTime(a) : `${monthTime(a)}/${monthTime(b)}`}`);
    }
    if (i.depth.trim()) q.push(`z=${i.depth.trim()}`);
  }
  return `${COLLECTION}/${i.type}${q.length ? `?${q.join('&')}` : ''}`;
}

/** A CoverageJSON answer as the page draws it. */
export interface Coverage {
  kind: 'PointSeries' | 'Grid' | 'MultiPointSeries' | 'Trajectory';
  /** Axes of a grid or a point series; empty for the two kinds that list places. */
  xs: number[];
  ys: number[];
  /** The places of a MultiPointSeries or a Trajectory, in the answer's order. */
  points: LonLat[];
  /** A Trajectory's time at each place. */
  pointTimes: string[];
  /** The times of the answer and the calendar month of each (none for a Trajectory). */
  times: string[];
  months: number[];
  /**
   * The depth levels of the answer, in metres: a grid's `z` axis, or the one level a
   * point series, a set of places or a path was answered at. Empty for a climatology
   * without depth levels.
   */
  zs: number[];
  /** Parameter name to its unit and title. */
  parameters: Record<string, { unit: string; title: string }>;
  /**
   * Parameter name to values: t, (z,) y, x order for a grid or a point series; t, place
   * for a MultiPointSeries; place for a Trajectory.
   */
  values: Record<string, (number | null)[]>;
}

interface Doc {
  type?: unknown;
  domain?: {
    domainType?: unknown;
    axes?: Record<string, { values?: unknown[]; coordinates?: string[] } | undefined>;
  };
  parameters?: Record<string, { unit?: { symbol?: string }; description?: { en?: string } }>;
  ranges?: Record<string, { shape?: number[]; values?: (number | null)[] }>;
}

/** Read an answer; a string says why it is not a coverage the page can draw. */
export function readCoverage(doc: unknown): Coverage | string {
  const d = doc as Doc;
  if (d?.type !== 'Coverage' || !d.domain?.axes) return 'the reply is not a CoverageJSON Coverage';
  const kind = d.domain.domainType;
  if (
    kind !== 'PointSeries' &&
    kind !== 'Grid' &&
    kind !== 'MultiPointSeries' &&
    kind !== 'Trajectory'
  )
    return `domain type ${String(kind)} is not drawn`;
  const axis = (n: string) => d.domain!.axes![n]?.values ?? [];
  const xs = axis('x') as number[];
  const ys = axis('y') as number[];
  const times = axis('t') as string[];
  const listed = kind === 'MultiPointSeries' || kind === 'Trajectory';
  const order = d.domain.axes.composite?.coordinates ?? [];
  const tuples = (listed ? axis('composite') : []) as unknown[][];
  const want = kind === 'Trajectory' ? ['t', 'x', 'y'] : ['x', 'y'];
  // With depth levels each place carries the one level answered as a last member.
  const deep = order[order.length - 1] === 'z';
  if (listed && order.slice(0, deep ? -1 : undefined).join() !== want.join())
    return `the places are tuples of ${order.join(', ') || 'nothing'}, not ${want.join(', ')}`;
  const at = kind === 'Trajectory' ? 1 : 0;
  const points = tuples.map((v) => [v[at], v[at + 1]] as LonLat);
  const pointTimes = kind === 'Trajectory' ? tuples.map((v) => String(v[0])) : [];
  const zs = listed
    ? [...new Set(deep ? tuples.map((v) => Number(v[at + 2])) : [])]
    : (axis('z') as number[]);
  const cells =
    kind === 'Trajectory'
      ? points.length
      : kind === 'MultiPointSeries'
        ? points.length * times.length
        : xs.length * ys.length * times.length * (zs.length || 1);
  const values: Coverage['values'] = {};
  const parameters: Coverage['parameters'] = {};
  for (const [name, range] of Object.entries(d.ranges ?? {})) {
    if (range.values?.length !== cells)
      return `${name} has ${range.values?.length ?? 0} values for ${cells} cells`;
    values[name] = range.values;
    const p = d.parameters?.[name];
    parameters[name] = { unit: p?.unit?.symbol ?? '', title: p?.description?.en ?? name };
  }
  return {
    kind,
    xs,
    ys,
    points,
    pointTimes,
    times,
    zs,
    months: times.map((t) => Number(t.slice(5, 7))),
    parameters,
    values,
  };
}

/** A grid's value at a month, row and column, and at a level where it has several. */
export const valueAt = (c: Coverage, name: string, t: number, y: number, x: number, z = 0) =>
  c.values[name]?.[((t * (c.zs.length || 1) + z) * c.ys.length + y) * c.xs.length + x] ?? null;

/**
 * The page's own working of which depth level answers for a depth, from the levels the
 * collection lists (ascending): the nearest, the deeper of two equally near, the
 * shallowest for a depth above it, and none below the deepest. Written from the
 * specification's rule, not taken from the service.
 */
export function nearestLevel(levels: number[], depth: number): number | null {
  if (!levels.length || Number.isNaN(depth) || depth > levels[levels.length - 1]!) return null;
  let best = levels[0]!;
  for (const level of levels) if (Math.abs(level - depth) <= Math.abs(best - depth)) best = level;
  return best;
}

/**
 * The levels the page expects for a depth as typed (one depth, a list, or min/max) on a
 * query that answers every level asked for; null when the page cannot say (a malformed
 * depth, or one with no level, which the service should refuse).
 */
export function expectedLevels(levels: number[], typed: string): number[] | null {
  const number = /^-?\d+(\.\d+)?$/;
  const range = typed.split('/');
  if (range.length === 2 && range.every((w) => number.test(w))) {
    const [lo, hi] = range.map(Number) as [number, number];
    const found = levels.filter((v) => v >= lo && v <= hi);
    return lo <= hi && found.length ? found : null;
  }
  const words = typed.split(',');
  if (!words.every((w) => number.test(w))) return null;
  const found = words.map((w) => nearestLevel(levels, Number(w)));
  if (found.some((v) => v === null)) return null;
  return [...new Set(found as number[])].sort((a, b) => a - b);
}

/** A listed place's value: for a MultiPointSeries at a time index, for a Trajectory its own. */
export const valueAtPoint = (c: Coverage, name: string, t: number, i: number) =>
  c.values[name]?.[(c.kind === 'Trajectory' ? 0 : t * c.points.length) + i] ?? null;

/** The UTC calendar month of a time such as 2026-08-01T00:00:00Z. */
export const monthOf = (time: string) => Number(time.slice(5, 7));

const RADIUS_M = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** The page's own great-circle distance between two places, in metres. */
export function distance(a: LonLat, b: LonLat): number {
  const h =
    Math.sin(rad(b[1] - a[1]) / 2) ** 2 +
    Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return 2 * RADIUS_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** The places a distance from a place, all the way round, for drawing the circle. */
export function circle(centre: LonLat, metres: number, steps = 72): LonLat[] {
  const d = metres / RADIUS_M;
  const [lon, lat] = [rad(centre[0]), rad(centre[1])];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const bearing = (i / steps) * 2 * Math.PI;
    const y = Math.asin(
      Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(bearing),
    );
    const x =
      lon +
      Math.atan2(
        Math.sin(bearing) * Math.sin(d) * Math.cos(lat),
        Math.cos(d) - Math.sin(lat) * Math.sin(y),
      );
    return [deg(x), deg(y)] as LonLat;
  });
}

/**
 * The box that holds a circle, as west, south, east, north; null when the circle holds a
 * pole or crosses the 180° meridian, where no one box does.
 */
export function circleBox(centre: LonLat, metres: number): [number, number, number, number] | null {
  const reach = deg(metres / RADIUS_M);
  if (Math.abs(centre[1]) + reach >= 90) return null;
  const turn = deg(Math.asin(Math.sin(metres / RADIUS_M) / Math.cos(rad(centre[1]))));
  if (centre[0] - turn < -180 || centre[0] + turn > 180) return null;
  return [centre[0] - turn, centre[1] - reach, centre[0] + turn, centre[1] + reach];
}

/**
 * The cells of a grid answer whose centre the page's own arithmetic puts within a
 * distance of a place, as `x y` keys to their values over the answer's months.
 */
export function gridWithin(
  c: Coverage,
  name: string,
  centre: LonLat,
  metres: number,
): Map<string, (number | null)[]> {
  const out = new Map<string, (number | null)[]>();
  c.ys.forEach((y, yi) =>
    c.xs.forEach((x, xi) => {
      if (distance(centre, [x, y]) <= metres)
        out.set(
          `${x} ${y}`,
          c.times.map((_, t) => valueAt(c, name, t, yi, xi)),
        );
    }),
  );
  return out;
}

/** Half a cell along an axis of centres: half the spacing, or the other axis's, or 0.5°. */
export function halfCell(axis: number[], other: number[] = []): number {
  for (const a of [axis, other]) if (a.length > 1) return Math.abs(a[1]! - a[0]!) / 2;
  return 0.5;
}

/** The cell of the answer that holds a place, as indexes, or null outside every cell. */
export function cellAt(c: Coverage, lon: number, lat: number): { x: number; y: number } | null {
  const hx = halfCell(c.xs, c.ys);
  const hy = halfCell(c.ys, c.xs);
  const x = c.xs.findIndex((v) => lon >= v - hx && lon < v + hx);
  const y = c.ys.findIndex((v) => lat >= v - hy && lat < v + hy);
  return x < 0 || y < 0 ? null : { x, y };
}

/** Smallest and largest value of a parameter over the whole answer. */
export function extent(c: Coverage, name: string): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of c.values[name] ?? [])
    if (v !== null) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  return lo <= hi ? [lo, hi] : null;
}

/** Even-odd test: is a place inside the shape whose vertices are given (not closed)? */
export function inside(shape: LonLat[], lon: number, lat: number): boolean {
  let within = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [xi, yi] = shape[i]!;
    const [xj, yj] = shape[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** Does the shape meet the cell: a vertex in the cell, a corner or the centre in the shape? */
function meets(shape: LonLat[], x: number, y: number, hx: number, hy: number): boolean {
  if (shape.some(([lon, lat]) => Math.abs(lon - x) <= hx && Math.abs(lat - y) <= hy)) return true;
  return [
    [x, y],
    [x - hx, y - hy],
    [x + hx, y - hy],
    [x - hx, y + hy],
    [x + hx, y + hy],
  ].some(([lon, lat]) => inside(shape, lon!, lat!));
}

/**
 * How many of the cells an area answer returned lie wholly off the shape that was asked
 * for (no vertex in the cell, and neither its centre nor a corner in the shape).
 */
export function cellsOffShape(c: Coverage, shape: LonLat[]): number {
  const hx = halfCell(c.xs, c.ys);
  const hy = halfCell(c.ys, c.xs);
  let off = 0;
  for (const y of c.ys) for (const x of c.xs) if (!meets(shape, x, y, hx, hy)) off++;
  return off;
}

export function nullCount(c: Coverage): number {
  let n = 0;
  for (const list of Object.values(c.values)) for (const v of list) if (v === null) n++;
  return n;
}

/** Do two answers hold the same values for every parameter of the first? */
export function sameValues(a: Coverage, b: Coverage): boolean {
  return Object.entries(a.values).every(
    ([name, list]) =>
      b.values[name]?.length === list.length && list.every((v, i) => v === b.values[name]![i]),
  );
}

const RAMP: [number, number, number][] = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

/** A colour for a value between the two ends of an extent (dark low, bright high). */
export function colour(v: number, [lo, hi]: [number, number]): string {
  const f = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5;
  const at = f * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(at));
  const [a, b] = [RAMP[i]!, RAMP[i + 1]!];
  const mix = (k: number) => Math.round(a[k]! + (b[k]! - a[k]!) * (at - i));
  return `rgb(${mix(0)}, ${mix(1)}, ${mix(2)})`;
}

export const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
