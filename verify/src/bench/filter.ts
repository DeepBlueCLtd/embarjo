/**
 * The filter bench's own arithmetic (VV-14): the filter a reader's choices make, and a
 * second way of working out which readings a filter keeps. The second way is written
 * from the system specification's rules for filters (three-valued logic, missing values,
 * arithmetic, areas) and reads only the unfiltered readings the service returned; it
 * shares no code with the service or the mock. Nothing here is product code.
 */
import type { LonLat } from './map';

export type Value = number | string | null;

/** One reading, as the unfiltered reply gave it. */
export interface Reading {
  id: string;
  pack: string;
  /** Seconds since 1970-01-01 UTC. */
  time: number;
  lon: number;
  lat: number;
  values: Record<string, Value>;
}

export interface Expression {
  op: string;
  args: unknown[];
}

// What the reader sets ------------------------------------------------------------------

export const OPERATORS = ['>', '>=', '<', '<=', '=', '<>', 'between', 'missing'] as const;
export type Operator = (typeof OPERATORS)[number];
export const OPERATOR_LABELS: Record<Operator, string> = {
  '>': 'above',
  '>=': 'at least',
  '<': 'below',
  '<=': 'at most',
  '=': 'equal to',
  '<>': 'not equal to',
  between: 'between',
  missing: 'is missing',
};

export interface Condition {
  parameter: string;
  /** A second parameter the first is divided by, or empty. */
  over: string;
  operator: Operator;
  /** As typed: a number for a numeric parameter, text otherwise. */
  value: string;
  /** The upper end of `between`. */
  value2: string;
  /** Wrap the condition in `not`. */
  not: boolean;
}

export type AreaKind = 'none' | 'box' | 'shape';
export interface Area {
  kind: AreaKind;
  /** Two opposite corners, in the order tapped. */
  box: LonLat[];
  /** The outer ring's corners, not closed. */
  outer: LonLat[];
  /** A hole's corners, not closed; empty for none. */
  hole: LonLat[];
}

export interface Choices {
  conditions: Condition[];
  area: Area;
  /** How the conditions and the area are joined. */
  join: 'and' | 'or';
}

const literal = (text: string, numeric: boolean): Value =>
  numeric ? (text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text)) : text;

/** One condition as CQL2-JSON; null while it is incomplete. */
export function conditionExpression(c: Condition, numeric: boolean): Expression | null {
  if (!c.parameter) return null;
  const left =
    c.over && numeric
      ? { op: '/', args: [{ property: c.parameter }, { property: c.over }] }
      : { property: c.parameter };
  let out: Expression;
  if (c.operator === 'missing') out = { op: 'isNull', args: [left] };
  else {
    const a = literal(c.value, numeric);
    if (a === null) return null;
    if (c.operator === 'between') {
      const b = literal(c.value2, numeric);
      if (b === null) return null;
      out = { op: 'between', args: [left, a, b] };
    } else out = { op: c.operator, args: [left, a] };
  }
  return c.not ? { op: 'not', args: [out] } : out;
}

const closed = (ring: LonLat[]) => [...ring, ring[0]!];

/** The area as a CQL2-JSON spatial test; null while it is incomplete. */
export function areaExpression(a: Area): Expression | null {
  if (a.kind === 'box' && a.box.length === 2) {
    const [p, q] = a.box as [LonLat, LonLat];
    const bbox = [
      Math.min(p[0], q[0]),
      Math.min(p[1], q[1]),
      Math.max(p[0], q[0]),
      Math.max(p[1], q[1]),
    ];
    return { op: 's_intersects', args: [{ property: 'geometry' }, { bbox }] };
  }
  if (a.kind === 'shape' && a.outer.length >= 3) {
    const coordinates = [closed(a.outer), ...(a.hole.length >= 3 ? [closed(a.hole)] : [])];
    return {
      op: 's_intersects',
      args: [{ property: 'geometry' }, { type: 'Polygon', coordinates }],
    };
  }
  return null;
}

/** The whole filter; null when nothing is set (no filter is sent). */
export function filterOf(
  choices: Choices,
  numeric: (parameter: string) => boolean,
): Expression | null {
  const parts = [
    ...choices.conditions.map((c) => conditionExpression(c, numeric(c.parameter))),
    areaExpression(choices.area),
  ].filter((e): e is Expression => e !== null);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0]! : { op: choices.join, args: parts };
}

// The second method ---------------------------------------------------------------------

/** A filter the second method does not work out (it says so; it never guesses). */
export class NotChecked extends Error {}

/** True, false, or null for unknown. */
export type Tri = boolean | null;

const isExpression = (x: unknown): x is Expression =>
  typeof x === 'object' && x !== null && 'op' in x && Array.isArray((x as Expression).args);
const propertyOf = (x: unknown): string | null =>
  typeof x === 'object' && x !== null && 'property' in x
    ? String((x as { property: unknown }).property)
    : null;

/** A value of a reading: a literal, a parameter, or arithmetic on those. */
function valueOf(x: unknown, r: Reading): Value {
  if (x === null || typeof x === 'number' || typeof x === 'string') return x;
  if (typeof x === 'boolean') return String(x);
  const name = propertyOf(x);
  if (name !== null) {
    if (name === 'pack') return r.pack;
    const v = r.values[name];
    if (v === undefined) throw new NotChecked(`the readings carry no ${name}`);
    return typeof v === 'number' && Number.isNaN(v) ? null : v;
  }
  if (isExpression(x) && ['+', '-', '*', '/'].includes(x.op) && x.args.length === 2) {
    const a = valueOf(x.args[0], r);
    const b = valueOf(x.args[1], r);
    if (typeof a !== 'number' || typeof b !== 'number') return null;
    if (x.op === '+') return a + b;
    if (x.op === '-') return a - b;
    if (x.op === '*') return a * b;
    // Dividing by zero gives no value, as a missing argument does.
    return b === 0 ? null : a / b;
  }
  throw new NotChecked('an operand the page does not work out');
}

function compare(op: string, a: Value, b: Value): Tri {
  if (a === null || b === null) return null;
  if (typeof a !== typeof b) return false;
  if (op === '=') return a === b;
  if (op === '<>') return a !== b;
  if (typeof a !== 'number') throw new NotChecked('ordering applies to numbers only');
  const n = b as number;
  return op === '<' ? a < n : op === '<=' ? a <= n : op === '>' ? a > n : a >= n;
}

const and = (list: Tri[]): Tri =>
  list.includes(false) ? false : list.includes(null) ? null : true;
const or = (list: Tri[]): Tri => (list.includes(true) ? true : list.includes(null) ? null : false);

/** Is a place on the straight line between two corners, ends included? */
function onEdge(p: LonLat, a: LonLat, b: LonLat): boolean {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  return (
    cross === 0 &&
    p[0] >= Math.min(a[0], b[0]) &&
    p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) &&
    p[1] <= Math.max(a[1], b[1])
  );
}

/** Where a place lies in a ring given closed or open: inside, on its edge, or outside. */
export function inRing(ring: LonLat[], p: LonLat): 'inside' | 'edge' | 'outside' {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i]!, ring[j]!];
    if (onEdge(p, a, b)) return 'edge';
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      within = !within;
  }
  return within ? 'inside' : 'outside';
}

/** A place against an area: a box or a polygon whose further rings are holes. */
export function inArea(area: unknown, p: LonLat): boolean {
  const a = area as { bbox?: number[]; type?: string; coordinates?: LonLat[][] } | null;
  if (a?.bbox?.length === 4) {
    const [w, s, e, n] = a.bbox as [number, number, number, number];
    return p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n;
  }
  if (a?.type === 'Polygon' && a.coordinates?.length) {
    const [outer, ...holes] = a.coordinates;
    if (inRing(outer!, p) === 'outside') return false;
    // The edge of a hole is in the area; only strictly inside a hole is out.
    return !holes.some((hole) => inRing(hole, p) === 'inside');
  }
  return false;
}

/** The filter's result on one reading: kept only when true. */
export function evaluate(e: unknown, r: Reading): Tri {
  if (!isExpression(e)) throw new NotChecked('the filter is not an expression');
  const { op, args } = e;
  if (op === 'and') return and(args.map((a) => evaluate(a, r)));
  if (op === 'or') return or(args.map((a) => evaluate(a, r)));
  if (op === 'not') {
    const v = evaluate(args[0], r);
    return v === null ? null : !v;
  }
  if (op === 'isNull') return valueOf(args[0], r) === null;
  if (['=', '<>', '<', '<=', '>', '>='].includes(op))
    return compare(op, valueOf(args[0], r), valueOf(args[1], r));
  if (op === 'between') {
    const v = valueOf(args[0], r);
    return and([compare('>=', v, valueOf(args[1], r)), compare('<=', v, valueOf(args[2], r))]);
  }
  if (op === 'in') {
    const v = valueOf(args[0], r);
    if (v === null) return null;
    return (args[1] as unknown[]).some((item) => item === v);
  }
  if (op === 's_intersects') {
    if (propertyOf(args[0]) !== 'geometry') throw new NotChecked('an area test on something else');
    return inArea(args[1], [r.lon, r.lat]);
  }
  throw new NotChecked(`the page does not work out "${op}"`);
}

// Comparing the two ---------------------------------------------------------------------

/** One summary bucket of a zoomed-out level, as a reply gave it. */
export interface Bucket {
  pack: string;
  /** Seconds since 1970-01-01 UTC. */
  start: number;
  n: number;
  lon: number;
  lat: number;
}

export const LEVELS = [
  { collection: 'observations', label: 'Every reading', seconds: 0 },
  { collection: 'observations-10s', label: '10 second summaries', seconds: 10 },
  { collection: 'observations-1m', label: '1 minute summaries', seconds: 60 },
  { collection: 'observations-10m', label: '10 minute summaries', seconds: 600 },
  { collection: 'observations-1h', label: '1 hour summaries', seconds: 3600 },
] as const;

export const bucketKey = (pack: string, start: number) => `${pack} ${start}`;
/** The bucket a reading belongs to: its pack's, starting at the whole multiple below. */
export const bucketOf = (r: Reading, seconds: number) =>
  bucketKey(r.pack, Math.floor(r.time / seconds) * seconds);

export interface Verdict {
  /** null: not checked, with the reason in `text`. */
  agrees: boolean | null;
  text: string;
  /** Ids (readings) or keys (buckets) the service kept and the page would not. */
  onlyService: string[];
  /** Those the page keeps and the service did not return. */
  onlyPage: string[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Readings: the service's kept ids against the page's own evaluation of every reading. */
export function compareReadings(filter: unknown, all: Reading[], kept: string[]): Verdict {
  let mine: Set<string>;
  try {
    mine = new Set(all.filter((r) => evaluate(filter, r) === true).map((r) => r.id));
  } catch (e) {
    if (!(e instanceof NotChecked)) throw e;
    return { agrees: null, text: `Not checked: ${e.message}.`, onlyService: [], onlyPage: [] };
  }
  const theirs = new Set(kept);
  const onlyService = kept.filter((id) => !mine.has(id));
  const onlyPage = [...mine].filter((id) => !theirs.has(id));
  const agrees = onlyService.length === 0 && onlyPage.length === 0;
  return {
    agrees,
    onlyService,
    onlyPage,
    text: agrees
      ? `The page's own working of the filter over all ${all.length} readings keeps the same ${plural(mine.size, 'reading')}.`
      : `The page's own working keeps ${plural(mine.size, 'reading')}: ${onlyService.length} kept by the service only, ${onlyPage.length} by the page only (ringed in red).`,
  };
}

/**
 * A zoomed-out level. Filtered exactly, the buckets must be those that hold a reading the
 * page keeps, each counting just those readings. Filtered by bucket, the service may keep
 * more (it cannot see inside a bucket) but must never leave one of those out.
 */
export function compareBuckets(
  filter: unknown,
  all: Reading[],
  kept: Bucket[],
  seconds: number,
  mode: 'bucket' | 'exact',
): Verdict {
  const mine = new Map<string, number>();
  try {
    for (const r of all)
      if (evaluate(filter, r) === true) {
        const key = bucketOf(r, seconds);
        mine.set(key, (mine.get(key) ?? 0) + 1);
      }
  } catch (e) {
    if (!(e instanceof NotChecked)) throw e;
    return { agrees: null, text: `Not checked: ${e.message}.`, onlyService: [], onlyPage: [] };
  }
  const theirs = new Map(kept.map((b) => [bucketKey(b.pack, b.start), b.n]));
  const onlyService = [...theirs.keys()].filter((k) => !mine.has(k));
  const onlyPage = [...mine.keys()].filter((k) => !theirs.has(k));
  if (mode === 'exact') {
    const counts = [...mine].filter(([k, n]) => theirs.has(k) && theirs.get(k) !== n).length;
    const agrees = onlyService.length === 0 && onlyPage.length === 0 && counts === 0;
    return {
      agrees,
      onlyService,
      onlyPage,
      text: agrees
        ? `Filtered exactly: by the page's own working, ${plural(mine.size, 'bucket')} hold a matching reading, and the service returned those buckets with the same counts.`
        : `Filtered exactly, but the page's own working finds ${plural(mine.size, 'bucket')} with a matching reading: ${onlyService.length} returned by the service only, ${onlyPage.length} missing from its reply, ${counts} with a different count.`,
    };
  }
  const agrees = onlyPage.length === 0;
  return {
    agrees,
    onlyService,
    onlyPage,
    text: agrees
      ? `Filtered by bucket: every one of the ${plural(mine.size, 'bucket')} that hold a matching reading was kept. ` +
        (onlyService.length
          ? `${plural(onlyService.length, 'more bucket')} kept though no reading in ${onlyService.length === 1 ? 'it' : 'them'} matches (hollow on the map): the service cannot see inside a bucket, so it keeps any that could match.`
          : 'No bucket was kept without one.')
      : `Filtered by bucket, and ${plural(onlyPage.length, 'bucket')} that hold a matching reading were LEFT OUT (ringed in red). Bucket filtering must never do that.`,
  };
}

// Reading replies -----------------------------------------------------------------------

interface Feature {
  id?: unknown;
  geometry?: { coordinates?: number[] } | null;
  properties?: Record<string, unknown>;
}
const features = (doc: unknown) => (doc as { features?: Feature[] } | null)?.features ?? [];

/** The readings of an unfiltered reply, with every parameter it carries. */
export function readReadings(doc: unknown): Reading[] {
  return features(doc).map((f) => {
    const { time, pack, dataset: _dataset, ...values } = f.properties ?? {};
    return {
      id: String(f.id),
      pack: String(pack),
      time: Date.parse(String(time)) / 1000,
      lon: f.geometry?.coordinates?.[0] ?? NaN,
      lat: f.geometry?.coordinates?.[1] ?? NaN,
      values: values as Record<string, Value>,
    };
  });
}

export const readIds = (doc: unknown) => features(doc).map((f) => String(f.id));

export function readBuckets(doc: unknown): Bucket[] {
  return features(doc).map((f) => ({
    pack: String(f.properties?.pack),
    start: Date.parse(String(f.properties?.bucket_start)) / 1000,
    n: Number(f.properties?.n),
    lon: f.geometry?.coordinates?.[0] ?? NaN,
    lat: f.geometry?.coordinates?.[1] ?? NaN,
  }));
}
