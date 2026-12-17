/**
 * The Filter Builder's query model (FR-32): conditions a person edits in the builder
 * popup, the CQL2 expression a filter chip carries, and the way back from one to the
 * other so a chip can be reopened for editing without storing anything new.
 */
import type { Cql2Expression } from '@embarjo/contracts';

export interface Condition {
  parameter: string;
  op: string;
  value: string;
  value2: string;
}

/** What one filter chip holds, as the builder edits it. */
export interface Query {
  conditions: Condition[];
  combinator: 'and' | 'or';
  negate: boolean;
}

export const NUMERIC_OPS = ['>', '>=', '<', '<=', '=', '<>', 'between', 'isNull'];
export const TEXT_OPS = ['=', '<>', 'in', 'like', 'isNull'];
export const ADVANCED = new Set(['between', 'in', 'like']);
const SIMPLE = new Set(['>', '>=', '<', '<=', '=', '<>', 'like']);

export function opLabel(op: string): string {
  if (op === 'isNull') return 'is empty';
  if (op === '<>') return '≠';
  if (op === '>=') return '≥';
  if (op === '<=') return '≤';
  return op;
}

export function conditionExpr(c: Condition, numeric: boolean): Cql2Expression {
  const prop = { property: c.parameter };
  const lit = (v: string) => (numeric ? Number(v) : v);
  if (c.op === 'isNull') return { op: 'isNull', args: [prop] };
  if (c.op === 'between') return { op: 'between', args: [prop, Number(c.value), Number(c.value2)] };
  if (c.op === 'in')
    return { op: 'in', args: [prop, c.value.split(',').map((s) => lit(s.trim()))] };
  return { op: c.op, args: [prop, lit(c.value)] };
}

export function conditionLabel(c: Condition, title: string): string {
  if (c.op === 'isNull') return `${title} is empty`;
  if (c.op === 'between') return `${title} ${c.value}…${c.value2}`;
  if (c.op === 'in') return `${title} in {${c.value}}`;
  return `${title} ${c.op} ${c.value}`;
}

export function queryExpr(q: Query, numeric: (parameter: string) => boolean): Cql2Expression {
  const parts = q.conditions.map((c) => conditionExpr(c, numeric(c.parameter)));
  const expr: Cql2Expression = parts.length === 1 ? parts[0]! : { op: q.combinator, args: parts };
  return q.negate ? { op: 'not', args: [expr] } : expr;
}

export function queryLabel(q: Query, title: (parameter: string) => string): string {
  const labels = q.conditions.map((c) => conditionLabel(c, title(c.parameter)));
  return (q.negate ? 'NOT ' : '') + labels.join(q.combinator === 'and' ? ' AND ' : ' OR ');
}

/** Why a condition cannot be applied yet, or null when it can. */
export function conditionProblem(c: Condition, numeric: boolean): string | null {
  if (!c.parameter) return 'Choose a parameter';
  if (c.op === 'isNull') return null;
  if (c.value.trim() === '') return 'Enter a value';
  const bad = (v: string) => numeric && !Number.isFinite(Number(v));
  if (c.op === 'in') {
    const items = c.value.split(',').map((s) => s.trim());
    if (items.some((s) => s === '')) return 'Remove the empty item';
    if (items.some(bad)) return 'Values must be numbers';
    return null;
  }
  if (c.op === 'between') {
    if (c.value2.trim() === '') return 'Enter an upper value';
    if (!Number.isFinite(Number(c.value)) || !Number.isFinite(Number(c.value2)))
      return 'Values must be numbers';
    if (Number(c.value) > Number(c.value2)) return 'The lower value is above the upper';
    return null;
  }
  return bad(c.value) ? 'The value must be a number' : null;
}

function propertyOf(arg: unknown): string | null {
  return typeof arg === 'object' && arg !== null && 'property' in arg
    ? String((arg as { property: unknown }).property)
    : null;
}

const scalar = (v: unknown): v is string | number => typeof v === 'string' || typeof v === 'number';

function toCondition(e: Cql2Expression): Condition | null {
  const args = (e as { args?: unknown[] }).args ?? [];
  const parameter = propertyOf(args[0]);
  if (!parameter) return null;
  const base = { parameter, op: e.op, value: '', value2: '' };
  if (e.op === 'isNull' && args.length === 1) return base;
  if (e.op === 'between' && args.length === 3 && scalar(args[1]) && scalar(args[2]))
    return { ...base, value: String(args[1]), value2: String(args[2]) };
  if (e.op === 'in' && args.length === 2 && Array.isArray(args[1]) && args[1].every(scalar))
    return { ...base, value: args[1].join(', ') };
  if (SIMPLE.has(e.op) && args.length === 2 && scalar(args[1]))
    return { ...base, value: String(args[1]) };
  return null;
}

/**
 * Read a chip's expression back into builder form. Returns null for an expression the
 * builder could not have made; such a chip can be switched off or removed, not edited.
 */
export function exprToQuery(expr: Cql2Expression): Query | null {
  let e = expr;
  let negate = false;
  if (e.op === 'not') {
    const inner = (e as { args?: unknown[] }).args?.[0];
    if (!inner || typeof inner !== 'object') return null;
    e = inner as Cql2Expression;
    negate = true;
  }
  if (e.op === 'and' || e.op === 'or') {
    const parts = ((e as { args?: unknown[] }).args ?? []).map((a) =>
      a && typeof a === 'object' ? toCondition(a as Cql2Expression) : null,
    );
    if (parts.length === 0 || parts.some((p) => p === null)) return null;
    return { conditions: parts as Condition[], combinator: e.op, negate };
  }
  const c = toCondition(e);
  return c ? { conditions: [c], combinator: 'and', negate } : null;
}
