/**
 * The query bench's own arithmetic (VV-14): the request each EDR query type makes from
 * the inputs a reader sets, the reading of a CoverageJSON answer, and the observations
 * the page makes about an answer. Nothing here is product code, and nothing here works a
 * value out: every value drawn comes from the service's reply.
 */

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

export type LonLat = [number, number];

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
}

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
 * The three answered types use exactly the parameters the contract gives them; the
 * others use the parameters the standard gives them, so that the service's refusal is of
 * a well-formed request.
 */
export function requestPath(i: Inputs): string {
  const q: string[] = [];
  const line = () => `LINESTRING(${i.shape.map(pair).join(',')})`;
  if (i.type === 'position') q.push(`coords=POINT(${pair(i.point)})`);
  if (i.type === 'radius')
    q.push(`coords=POINT(${pair(i.point)})`, 'within=100', 'within-units=km');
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
    if (i.months) {
      const [a, b] = i.months;
      q.push(`datetime=${a === b ? monthTime(a) : `${monthTime(a)}/${monthTime(b)}`}`);
    }
  }
  return `${COLLECTION}/${i.type}${q.length ? `?${q.join('&')}` : ''}`;
}

/** A CoverageJSON answer as the page draws it. */
export interface Coverage {
  kind: 'PointSeries' | 'Grid';
  xs: number[];
  ys: number[];
  /** The times of the answer and the calendar month of each. */
  times: string[];
  months: number[];
  /** Parameter name to its unit and title. */
  parameters: Record<string, { unit: string; title: string }>;
  /** Parameter name to values in t, y, x order (a point series has one y and one x). */
  values: Record<string, (number | null)[]>;
}

interface Doc {
  type?: unknown;
  domain?: {
    domainType?: unknown;
    axes?: Record<string, { values?: unknown[] } | undefined>;
  };
  parameters?: Record<string, { unit?: { symbol?: string }; description?: { en?: string } }>;
  ranges?: Record<string, { shape?: number[]; values?: (number | null)[] }>;
}

/** Read an answer; a string says why it is not a coverage the page can draw. */
export function readCoverage(doc: unknown): Coverage | string {
  const d = doc as Doc;
  if (d?.type !== 'Coverage' || !d.domain?.axes) return 'the reply is not a CoverageJSON Coverage';
  const kind = d.domain.domainType;
  if (kind !== 'PointSeries' && kind !== 'Grid') return `domain type ${String(kind)} is not drawn`;
  const axis = (n: string) => d.domain!.axes![n]?.values ?? [];
  const xs = axis('x') as number[];
  const ys = axis('y') as number[];
  const times = axis('t') as string[];
  const cells = xs.length * ys.length * times.length;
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
    times,
    months: times.map((t) => Number(t.slice(5, 7))),
    parameters,
    values,
  };
}

export const valueAt = (c: Coverage, name: string, t: number, y: number, x: number) =>
  c.values[name]?.[(t * c.ys.length + y) * c.xs.length + x] ?? null;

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
