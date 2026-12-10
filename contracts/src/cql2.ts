/**
 * CQL2-JSON expressions as used by this contract (§2.2, §5). The client's Filter Builder
 * produces them; the mock evaluates them; the service translates them to SQL.
 */
export type Cql2Literal = number | string | boolean | null;
export interface Cql2Property {
  property: string;
}
export interface Cql2Interval {
  interval: [string, string];
}
export interface Cql2Timestamp {
  timestamp: string;
}
export interface Cql2Bbox {
  bbox: [number, number, number, number];
}
export type Cql2Operand =
  | Cql2Literal
  | Cql2Property
  | Cql2Timestamp
  | Cql2Interval
  | Cql2Bbox
  | { type: string; coordinates: unknown }
  | Cql2Expression
  | Cql2Operand[];

export interface Cql2Expression {
  op: string;
  args: Cql2Operand[];
}

/** Operators declared in /conformance (§5). Anything else is a 400 naming the operator. */
export const SUPPORTED_OPERATORS = new Set([
  // Basic CQL2
  'and',
  'or',
  'not',
  '=',
  '<>',
  '<',
  '<=',
  '>',
  '>=',
  'isNull',
  // Advanced comparison
  'like',
  'between',
  'in',
  // Arithmetic
  '+',
  '-',
  '*',
  '/',
  // Basic spatial
  's_intersects',
  // Temporal (annotations only)
  't_intersects',
  't_before',
  't_after',
  't_during',
  't_overlaps',
  't_contains',
]);

export const TEMPORAL_OPERATORS = new Set([
  't_intersects',
  't_before',
  't_after',
  't_during',
  't_overlaps',
  't_contains',
]);

export function isExpression(x: unknown): x is Cql2Expression {
  return typeof x === 'object' && x !== null && 'op' in x && 'args' in x;
}

export function isProperty(x: unknown): x is Cql2Property {
  return typeof x === 'object' && x !== null && 'property' in x;
}

/** The first unsupported operator in an expression, or null. */
export function firstUnsupportedOperator(expr: unknown, allowTemporal: boolean): string | null {
  if (Array.isArray(expr)) {
    for (const e of expr) {
      const bad = firstUnsupportedOperator(e, allowTemporal);
      if (bad) return bad;
    }
    return null;
  }
  if (!isExpression(expr)) return null;
  if (!SUPPORTED_OPERATORS.has(expr.op)) return expr.op;
  if (!allowTemporal && TEMPORAL_OPERATORS.has(expr.op)) return expr.op;
  return firstUnsupportedOperator(expr.args, allowTemporal);
}

/** Properties referenced by an expression. */
export function referencedProperties(expr: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(expr)) for (const e of expr) referencedProperties(e, out);
  else if (isProperty(expr)) out.add(expr.property);
  else if (isExpression(expr)) referencedProperties(expr.args, out);
  return out;
}
