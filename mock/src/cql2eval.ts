/**
 * CQL2-JSON evaluation for the mock (FR-32). One evaluator serves raw rows and overview
 * buckets: every value is an envelope (a numeric interval, or a set of category values),
 * and each predicate yields whether it COULD hold for some value in the envelope and
 * whether it MUST hold for all. A raw row is a degenerate envelope, so could = must.
 * Buckets are kept when `could` is true: results over-include (contract §2.3).
 */
import type { Cql2Expression, Cql2Operand } from '@embarjo/contracts';
import { firstUnsupportedOperator, isExpression, isProperty } from '@embarjo/contracts';
import { HttpError } from './http';

export type Envelope =
  /** `gaps` (buckets only): some row of the bucket has no value, so `isNull` could hold. */
  | { type: 'num'; lo: number; hi: number; gaps?: boolean }
  | { type: 'set'; values: Set<string>; gaps?: boolean }
  | { type: 'time'; lo: number; hi: number }
  | { type: 'null' };

export type Lookup = (property: string) => Envelope | undefined;
/**
 * Three-valued (OQ-01): `could` = some value makes it true, `must` = every value makes it
 * true, `couldFalse` = some value makes it false. A missing value is unknown: all three
 * false, so `not(unknown)` stays unknown and unknown rows do not match.
 */
export interface Truth {
  could: boolean;
  must: boolean;
  couldFalse: boolean;
}

const T: Truth = { could: true, must: true, couldFalse: false };
const F: Truth = { could: false, must: false, couldFalse: true };
const U: Truth = { could: false, must: false, couldFalse: false };
const known = (could: boolean, must: boolean): Truth => ({ could, must, couldFalse: !must });
const ORDERING = new Set(['<', '<=', '>', '>=', 'between']);

export function validateFilter(
  filter: unknown,
  opts: { temporal: boolean; known: Set<string>; text?: Set<string> },
): Cql2Expression {
  if (!isExpression(filter))
    throw new HttpError(400, 'InvalidFilter', 'filter must be a CQL2-JSON expression');
  const bad = firstUnsupportedOperator(filter, opts.temporal);
  if (bad)
    throw new HttpError(400, 'UnsupportedOperator', `CQL2 operator "${bad}" is not supported`);
  const check = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(check);
    else if (isProperty(x)) {
      if (!opts.known.has(x.property))
        throw new HttpError(400, 'UnknownProperty', `property "${x.property}" is not queryable`);
    } else if (isExpression(x)) {
      if ((x.op === 'and' || x.op === 'or') && x.args.length < 2)
        throw new HttpError(400, 'InvalidFilter', `"${x.op}" needs at least two arguments`);
      if (ORDERING.has(x.op) && x.args.some((a) => isText(a, opts.text)))
        throw new HttpError(
          400,
          'InvalidFilter',
          `"${x.op}" compares numbers and times only, not text`,
        );
      x.args.forEach(check);
    }
  };
  check(filter);
  return filter;
}

function isText(x: unknown, text: Set<string> | undefined): boolean {
  if (typeof x === 'string') return true;
  return isProperty(x) && (text?.has(x.property) ?? false);
}

function operand(x: Cql2Operand, lookup: Lookup): Envelope | Envelope[] {
  if (x === null) return { type: 'null' };
  if (typeof x === 'number') return { type: 'num', lo: x, hi: x };
  if (typeof x === 'string') return { type: 'set', values: new Set([x]) };
  if (typeof x === 'boolean') return { type: 'set', values: new Set([String(x)]) };
  if (Array.isArray(x)) return x.map((e) => operand(e, lookup) as Envelope);
  if (isProperty(x)) return lookup(x.property) ?? { type: 'null' };
  if ('timestamp' in x) {
    const t = Date.parse(x.timestamp) / 1000;
    return { type: 'time', lo: t, hi: t };
  }
  if ('interval' in x) {
    const [a, b] = x.interval as [unknown, unknown];
    const end = (v: unknown, open: number): number => {
      if (v === '..') return open;
      if (typeof v === 'string') return Date.parse(v) / 1000;
      if (isProperty(v)) {
        const e = lookup(v.property);
        return e && (e.type === 'time' || e.type === 'num') ? e.lo : NaN;
      }
      return NaN;
    };
    return { type: 'time', lo: end(a, -Infinity), hi: end(b, Infinity) };
  }
  if (isExpression(x)) return arithmetic(x, lookup);
  throw new HttpError(400, 'InvalidFilter', 'unsupported operand');
}

function arithmetic(e: Cql2Expression, lookup: Lookup): Envelope {
  const [a, b] = e.args.map((x) => operand(x, lookup) as Envelope);
  if (!a || !b || a.type !== 'num' || b.type !== 'num') return { type: 'null' };
  switch (e.op) {
    case '+':
      return { type: 'num', lo: a.lo + b.lo, hi: a.hi + b.hi };
    case '-':
      return { type: 'num', lo: a.lo - b.hi, hi: a.hi - b.lo };
    case '*': {
      const c = [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
      return { type: 'num', lo: Math.min(...c), hi: Math.max(...c) };
    }
    case '/': {
      // A divisor that is only zero gives no value, like a missing operand (FB-40); a
      // range that includes zero and other values could give any quotient.
      if (b.lo === 0 && b.hi === 0) return { type: 'null' };
      if (b.lo <= 0 && b.hi >= 0) return { type: 'num', lo: -Infinity, hi: Infinity };
      const c = [a.lo / b.lo, a.lo / b.hi, a.hi / b.lo, a.hi / b.hi];
      return { type: 'num', lo: Math.min(...c), hi: Math.max(...c) };
    }
  }
  throw new HttpError(400, 'InvalidFilter', `"${e.op}" is not an arithmetic operator`);
}

function likeRegex(pattern: string): RegExp {
  const esc = pattern
    .replace(/[.+^${}()|[\]\\*?]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${esc}$`, 's');
}

function compare(op: string, a: Envelope, b: Envelope): Truth {
  if (a.type === 'null' || b.type === 'null') return U;
  if ((a.type !== 'set' && Number.isNaN(a.lo)) || (b.type !== 'set' && Number.isNaN(b.lo)))
    return U;
  if ((a.type === 'num' || a.type === 'time') && (b.type === 'num' || b.type === 'time')) {
    switch (op) {
      case '=':
        return known(a.lo <= b.hi && b.lo <= a.hi, a.lo === a.hi && b.lo === b.hi && a.lo === b.lo);
      case '<>':
        return known(
          !(a.lo === a.hi && b.lo === b.hi && a.lo === b.lo),
          a.hi < b.lo || b.hi < a.lo,
        );
      case '<':
        return known(a.lo < b.hi, a.hi < b.lo);
      case '<=':
        return known(a.lo <= b.hi, a.hi <= b.lo);
      case '>':
        return known(a.hi > b.lo, a.lo > b.hi);
      case '>=':
        return known(a.hi >= b.lo, a.lo >= b.hi);
    }
  }
  if (a.type === 'set' && b.type === 'set') {
    const [lit] = [...b.values];
    if (lit === undefined || a.values.size === 0) return U;
    const has = a.values.has(lit);
    const only = a.values.size === 1 && has;
    switch (op) {
      case '=':
        return known(has, only);
      case '<>':
        return known(!only, !has);
    }
  }
  return F;
}

export function evaluate(e: Cql2Expression, lookup: Lookup): Truth {
  const args = e.args;
  switch (e.op) {
    case 'and': {
      const r = args.map((x) => evaluate(x as Cql2Expression, lookup));
      return {
        could: r.every((t) => t.could),
        must: r.every((t) => t.must),
        couldFalse: r.some((t) => t.couldFalse),
      };
    }
    case 'or': {
      const r = args.map((x) => evaluate(x as Cql2Expression, lookup));
      return {
        could: r.some((t) => t.could),
        must: r.some((t) => t.must),
        couldFalse: r.every((t) => t.couldFalse),
      };
    }
    case 'not': {
      const r = evaluate(args[0] as Cql2Expression, lookup);
      return { could: r.couldFalse, must: !r.could && r.couldFalse, couldFalse: r.could };
    }
    case 'isNull': {
      const v = operand(args[0]!, lookup) as Envelope;
      if (v.type === 'null') return T;
      // Some rows of the bucket have a value and some do not: missing could hold or fail.
      if ((v.type === 'num' || v.type === 'set') && v.gaps)
        return { could: true, must: false, couldFalse: true };
      return F;
    }
    case 'like': {
      const v = operand(args[0]!, lookup) as Envelope;
      if (v.type === 'null' || (v.type === 'set' && v.values.size === 0)) return U;
      if (v.type !== 'set' || typeof args[1] !== 'string') return F;
      const re = likeRegex(args[1]);
      const m = [...v.values].map((s) => re.test(s));
      return known(m.some(Boolean), m.every(Boolean));
    }
    case 'between': {
      const v = operand(args[0]!, lookup) as Envelope;
      const lo = operand(args[1]!, lookup) as Envelope;
      const hi = operand(args[2]!, lookup) as Envelope;
      const a = compare('>=', v, lo);
      const b = compare('<=', v, hi);
      return {
        could: a.could && b.could,
        must: a.must && b.must,
        couldFalse: a.couldFalse || b.couldFalse,
      };
    }
    case 'in': {
      const v = operand(args[0]!, lookup) as Envelope;
      const list = operand(args[1]!, lookup) as Envelope[];
      if (v.type === 'null' || (v.type === 'set' && v.values.size === 0)) return U;
      if (v.type === 'set') {
        const lits = new Set(list.flatMap((l) => (l.type === 'set' ? [...l.values] : [])));
        const vals = [...v.values];
        return known(
          vals.some((x) => lits.has(x)),
          vals.every((x) => lits.has(x)),
        );
      }
      const r = list.map((l) => compare('=', v, l));
      return {
        could: r.some((t) => t.could),
        must: r.some((t) => t.must),
        couldFalse: r.every((t) => t.couldFalse),
      };
    }
    case 's_intersects': {
      const p = lookup('geometry');
      const g = args[1] as { bbox?: number[]; type?: string; coordinates?: unknown };
      // A bucket holds rows at many positions and records only their mean, so it could
      // match any area: it is kept, never left out (FR-66).
      if (p?.type === 'num') return { could: true, must: false, couldFalse: true };
      if (!p || p.type !== 'set') return F;
      const [x, y] = [...p.values][0]!.split(',').map(Number) as [number, number];
      if (g.bbox) {
        const [w, s, e, n] = g.bbox as [number, number, number, number];
        const inside = x >= w && x <= e && y >= s && y <= n;
        return inside ? T : F;
      }
      if (g.type === 'Polygon') return pointInPolygon(x, y, g.coordinates as number[][][]) ? T : F;
      return F;
    }
    case 't_intersects':
    case 't_before':
    case 't_after':
    case 't_during':
    case 't_overlaps':
    case 't_contains': {
      const a = operand(args[0]!, lookup) as Envelope;
      const b = operand(args[1]!, lookup) as Envelope;
      if (a.type === 'null' || b.type === 'null') return U;
      if (a.type !== 'time' || b.type !== 'time') return F;
      if (Number.isNaN(a.lo) || Number.isNaN(b.lo)) return U;
      const r =
        e.op === 't_intersects'
          ? a.lo <= b.hi && b.lo <= a.hi
          : e.op === 't_before'
            ? a.hi < b.lo
            : e.op === 't_after'
              ? a.lo > b.hi
              : e.op === 't_during'
                ? a.lo > b.lo && a.hi < b.hi
                : e.op === 't_overlaps'
                  ? a.lo < b.lo && a.hi > b.lo && a.hi < b.hi
                  : b.lo > a.lo && b.hi < a.hi;
      return r ? T : F;
    }
    default:
      return compare(
        e.op,
        operand(args[0]!, lookup) as Envelope,
        operand(args[1]!, lookup) as Envelope,
      );
  }
}

function inRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function onRing(x: number, y: number, ring: number[][]): boolean {
  for (let i = 0; i + 1 < ring.length; i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[i + 1] as [number, number];
    const cross = (xj - xi) * (y - yi) - (yj - yi) * (x - xi);
    if (
      Math.abs(cross) <= 1e-12 &&
      x >= Math.min(xi, xj) &&
      x <= Math.max(xi, xj) &&
      y >= Math.min(yi, yj) &&
      y <= Math.max(yi, yj)
    )
      return true;
  }
  return false;
}

/** Inside the outer ring or on its edge, and not strictly inside a hole. */
function pointInPolygon(x: number, y: number, rings: number[][][]): boolean {
  const [outer, ...holes] = rings as [number[][], ...number[][][]];
  if (!inRing(x, y, outer) && !onRing(x, y, outer)) return false;
  return holes.every((h) => !inRing(x, y, h) || onRing(x, y, h));
}
