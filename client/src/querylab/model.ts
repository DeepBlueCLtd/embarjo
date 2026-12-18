/**
 * Query lab (blog demonstrator, D-03): one query tree that five editors share, and its
 * three renderings (CQL2 text, CQL2-JSON, SQL). Rules reuse the Filter Builder's
 * condition model (FR-32) so the lab and the app agree on operators and validation.
 */
import type { Cql2Expression } from '@embarjo/contracts';
import type { Condition } from '../shell/filterQuery';
import { conditionExpr, conditionProblem } from '../shell/filterQuery';

export interface Field {
  name: string;
  title: string;
  unit?: string;
  /** Numeric fields have a range; categorical fields list their values. */
  range?: [number, number];
  values?: string[];
}

export const FIELDS: Field[] = [
  { name: 'depth', title: 'Depth', unit: 'm', range: [0, 250] },
  { name: 'temperature', title: 'Temperature', unit: '°C', range: [2, 20] },
  { name: 'salinity', title: 'Salinity', unit: 'PSU', range: [33, 36] },
  { name: 'speed', title: 'Speed', unit: 'kn', range: [0, 5] },
  { name: 'sensor', title: 'Sensor', values: ['CTD', 'ADCP', 'Sonar', 'Nav'] },
  { name: 'trip', title: 'Trip', values: ['T-01', 'T-02', 'T-03', 'T-04', 'T-05', 'T-06'] },
  { name: 'quality', title: 'Quality', values: ['good', 'suspect', 'bad'] },
];

const byName = new Map(FIELDS.map((f) => [f.name, f]));
export const field = (name: string): Field | undefined => byName.get(name);
export const isNumeric = (name: string): boolean => !!byName.get(name)?.range;

export interface Rule extends Condition {
  kind: 'rule';
  id: string;
}
export interface Group {
  kind: 'group';
  id: string;
  combinator: 'and' | 'or';
  not: boolean;
  children: Node[];
}
export type Node = Rule | Group;

let next = 0;
export const newId = (): string => `n${++next}`;

export const rule = (parameter: string, op: string, value = '', value2 = ''): Rule => ({
  kind: 'rule',
  id: newId(),
  parameter,
  op,
  value,
  value2,
});
export const group = (combinator: 'and' | 'or', children: Node[], not = false): Group => ({
  kind: 'group',
  id: newId(),
  combinator,
  not,
  children,
});

/** A sensible new rule for a field: the operator and value a person most often wants. */
export function defaultRule(parameter: string): Rule {
  const f = field(parameter)!;
  if (f.range) return rule(parameter, '>', String(Math.round((f.range[0] + f.range[1]) / 2)));
  return rule(parameter, '=', f.values![0]!);
}

// ---------- tree edits (immutable) ----------

export function mapNode(root: Group, id: string, fn: (n: Node) => Node | null): Group {
  const walk = (n: Node): Node | null => {
    if (n.id === id) return fn(n);
    if (n.kind === 'rule') return n;
    const children = n.children.map(walk).filter((c): c is Node => c !== null);
    return { ...n, children };
  };
  return (walk(root) as Group | null) ?? group('and', []);
}

export const replaceNode = (root: Group, node: Node): Group => mapNode(root, node.id, () => node);
export const removeNode = (root: Group, id: string): Group => mapNode(root, id, () => null);
export const addChild = (root: Group, groupId: string, child: Node): Group =>
  mapNode(root, groupId, (n) =>
    n.kind === 'group' ? { ...n, children: [...n.children, child] } : n,
  );

export function findNode(root: Node, id: string): Node | null {
  if (root.id === id) return root;
  if (root.kind === 'rule') return null;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}

export function depth(n: Node): number {
  return n.kind === 'rule' ? 0 : 1 + Math.max(0, ...n.children.map(depth));
}

export function countRules(n: Node): number {
  return n.kind === 'rule' ? 1 : n.children.reduce((s, c) => s + countRules(c), 0);
}

/** The first rule that cannot be applied yet, with why; null when the query is complete. */
export function problem(n: Node): { id: string; message: string } | null {
  if (n.kind === 'rule') {
    const message = conditionProblem(n, isNumeric(n.parameter));
    return message ? { id: n.id, message } : null;
  }
  for (const c of n.children) {
    const p = problem(c);
    if (p) return p;
  }
  return null;
}

// ---------- renderings ----------

export function toCql2Json(n: Node): Cql2Expression | null {
  if (n.kind === 'rule') return conditionExpr(n, isNumeric(n.parameter));
  const parts = n.children.map(toCql2Json).filter((e): e is Cql2Expression => e !== null);
  if (parts.length === 0) return null;
  const expr = parts.length === 1 ? parts[0]! : { op: n.combinator, args: parts };
  return n.not ? { op: 'not', args: [expr] } : expr;
}

type Dialect = 'cql2' | 'sql';

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (name: string, d: Dialect) => (d === 'sql' ? `"${name}"` : name);
const literal = (r: Rule, v: string) => (isNumeric(r.parameter) ? String(Number(v)) : quote(v));

function ruleText(r: Rule, d: Dialect): string {
  const p = ident(r.parameter, d);
  switch (r.op) {
    case 'isNull':
      return `${p} IS NULL`;
    case 'between':
      return `${p} BETWEEN ${Number(r.value)} AND ${Number(r.value2)}`;
    case 'in':
      return `${p} IN (${splitList(r.value)
        .map((v) => literal(r, v))
        .join(', ')})`;
    case 'like':
      return `${p} LIKE ${quote(r.value)}`;
    default:
      return `${p} ${r.op} ${literal(r, r.value)}`;
  }
}

export const splitList = (v: string): string[] =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function text(n: Node, d: Dialect, top: boolean): string {
  if (n.kind === 'rule') return ruleText(n, d);
  if (n.children.length === 1 && !n.not) return text(n.children[0]!, d, top);
  const kids = n.children.map((c) => text(c, d, false)).filter(Boolean);
  if (kids.length === 0) return '';
  const body = kids.join(n.combinator === 'and' ? ' AND ' : ' OR ');
  if (n.not) return `NOT (${body})`;
  return kids.length > 1 && !top ? `(${body})` : body;
}

/** CQL2 text. SQL differs only in quoted identifiers: the two languages share their core. */
export const toCql2Text = (n: Node): string => text(n, 'cql2', true);
export const toSql = (n: Node): string => {
  const where = text(n, 'sql', true);
  return `SELECT * FROM observations${where ? `\nWHERE ${where}` : ''};`;
};

/** A short human label for a node, as chips and flow boxes show it. */
export function label(n: Node): string {
  if (n.kind === 'group') {
    const kids = n.children.map(label);
    const body = kids.join(n.combinator === 'and' ? ' and ' : ' or ');
    return n.not ? `not (${body})` : kids.length > 1 ? `(${body})` : body;
  }
  const t = field(n.parameter)?.title ?? n.parameter;
  if (n.op === 'isNull') return `${t} is empty`;
  if (n.op === 'between') return `${t} ${n.value}–${n.value2}`;
  if (n.op === 'in') return `${t} in ${splitList(n.value).join('/')}`;
  const op = { '>=': '≥', '<=': '≤', '<>': '≠' }[n.op] ?? n.op;
  return `${t} ${op} ${n.value}`;
}

// ---------- evaluation (SQL three-valued logic: null means unknown) ----------

export type Row = Record<string, number | string | null>;
type Tri = boolean | null;

function evalRule(r: Rule, row: Row): Tri {
  const v = row[r.parameter];
  if (r.op === 'isNull') return v === null || v === undefined;
  if (v === null || v === undefined) return null;
  const num = isNumeric(r.parameter);
  const a: number | string = num ? Number(r.value) : r.value;
  switch (r.op) {
    case '=':
      return v === a;
    case '<>':
      return v !== a;
    case '<':
      return v < a;
    case '<=':
      return v <= a;
    case '>':
      return v > a;
    case '>=':
      return v >= a;
    case 'between':
      return (v as number) >= Number(r.value) && (v as number) <= Number(r.value2);
    case 'in':
      return splitList(r.value).some((s) => (num ? Number(s) === v : s === v));
    case 'like': {
      const re = r.value
        .replace(/[.+?^${}()|[\]\\*]/g, '\\$&')
        .replace(/%/g, '.*')
        .replace(/_/g, '.');
      return new RegExp(`^${re}$`).test(String(v));
    }
    default:
      return null;
  }
}

export function evaluate(n: Node, row: Row): Tri {
  if (n.kind === 'rule') return evalRule(n, row);
  if (n.children.length === 0) return n.not ? false : true;
  let out: Tri = n.combinator === 'and';
  for (const c of n.children) {
    const v = evaluate(c, row);
    if (n.combinator === 'and') {
      if (v === false) {
        out = false;
        break;
      }
      if (v === null) out = null;
    } else {
      if (v === true) {
        out = true;
        break;
      }
      if (v === null) out = null;
    }
  }
  return n.not ? (out === null ? null : !out) : out;
}

// ---------- which editors can show a query ----------

export type EditorId = 'chips' | 'groups' | 'text' | 'flow' | 'facets';
export interface Fit {
  ok: boolean;
  note?: string;
}

const FACET_NUMERIC = new Set(['between', '>', '>=', '<', '<=']);
const FACET_TEXT = new Set(['in', '=']);

export function fits(editor: EditorId, root: Group): Fit {
  if (editor === 'groups' || editor === 'text') return { ok: true };
  if (editor === 'chips')
    return depth(root) > 2
      ? { ok: true, note: 'Nested groups open one level at a time' }
      : { ok: true };
  if (editor === 'flow')
    return depth(root) > 3 ? { ok: true, note: 'Deep nesting makes a wide diagram' } : { ok: true };
  // Facets: a conjunction of one constraint per field (Shneiderman 1994).
  if (root.not || (root.combinator === 'or' && root.children.length > 1))
    return { ok: false, note: 'Sliders and checkboxes combine only with AND' };
  const seen = new Set<string>();
  for (const c of root.children) {
    if (c.kind === 'group') return { ok: false, note: 'Facets cannot show nested groups' };
    const allowed = isNumeric(c.parameter) ? FACET_NUMERIC : FACET_TEXT;
    if (!allowed.has(c.op)) return { ok: false, note: `Facets cannot show “${label(c)}”` };
    if (seen.has(c.parameter))
      return { ok: false, note: `${field(c.parameter)?.title} is used twice` };
    seen.add(c.parameter);
  }
  return { ok: true };
}

// ---------- example queries ----------

export interface Sample {
  title: string;
  make: () => Group;
}

export const SAMPLES: Sample[] = [
  {
    title: 'Two conditions',
    make: () => group('and', [rule('depth', '<', '40'), rule('temperature', '>', '12')]),
  },
  {
    title: 'Ranges and categories',
    make: () =>
      group('and', [
        rule('depth', 'between', '20', '120'),
        rule('sensor', 'in', 'CTD, ADCP'),
        rule('quality', '=', 'good'),
      ]),
  },
  {
    title: 'Either of two cases',
    make: () =>
      group('or', [
        group('and', [rule('sensor', '=', 'Sonar'), rule('depth', '>', '150')]),
        group('and', [rule('temperature', '<', '6'), rule('quality', '<>', 'bad')]),
      ]),
  },
  {
    title: 'Missing values, two trips left out',
    make: () =>
      group('and', [
        rule('salinity', 'isNull'),
        group('and', [rule('trip', 'in', 'T-02, T-05')], true),
      ]),
  },
  {
    title: 'Three levels deep',
    make: () =>
      group('and', [
        rule('quality', '=', 'good'),
        group('or', [
          group('and', [
            rule('depth', '>', '100'),
            group('or', [rule('speed', '<', '1'), rule('sensor', '=', 'Sonar')]),
          ]),
          rule('temperature', '>', '15'),
        ]),
      ]),
  },
];

/**
 * Put `fresh` beside node `id`, joined by `combinator`: into the parent group when it
 * already combines that way, otherwise by wrapping the node in a new group.
 */
export function insertBeside(
  root: Group,
  id: string,
  combinator: 'and' | 'or',
  fresh: Node,
): Group {
  if (root.id === id) {
    if (root.children.length === 0) return { ...root, children: [fresh] };
    if (root.combinator === combinator && !root.not)
      return { ...root, children: [...root.children, fresh] };
    return group(combinator, [root, fresh]);
  }
  const walk = (g: Group): Group => {
    const i = g.children.findIndex((c) => c.id === id);
    if (i >= 0) {
      const children = [...g.children];
      if (g.combinator === combinator && !g.not) children.splice(i + 1, 0, fresh);
      else children[i] = group(combinator, [children[i]!, fresh]);
      return { ...g, children };
    }
    return { ...g, children: g.children.map((c) => (c.kind === 'group' ? walk(c) : c)) };
  };
  return walk(root);
}

/** Negate a node: toggles a group's NOT, wraps a rule, unwraps a single negated rule. */
export function toggleNot(root: Group, id: string): Group {
  return mapNode(root, id, (n) => {
    if (n.kind === 'rule') return group('and', [n], true);
    if (n.not && n.children.length === 1 && n.id !== root.id) return n.children[0]!;
    return { ...n, not: !n.not };
  });
}
