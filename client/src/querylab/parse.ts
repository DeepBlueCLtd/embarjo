/**
 * CQL2 text for the query lab's typed editor: a tokenizer (also used for highlighting),
 * a parser to the shared query tree, and context-aware completions. Covers the subset the
 * other editors produce: comparisons, BETWEEN, IN, LIKE, IS [NOT] NULL, AND, OR, NOT and
 * parentheses. The same text is valid SQL once identifiers are quoted.
 */
import type { Group, Node, Rule } from './model';
import { FIELDS, field, group, isNumeric, rule } from './model';

export type TokenType = 'field' | 'word' | 'kw' | 'num' | 'str' | 'op' | 'punct' | 'bad';
export interface Token {
  type: TokenType;
  text: string;
  start: number;
  end: number;
}

const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'BETWEEN', 'IN', 'LIKE', 'IS', 'NULL']);

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re =
    /\s+|(\d+(?:\.\d+)?|\.\d+)|('(?:[^']|'')*'?)|([A-Za-z_][\w]*)|(<>|!=|<=|>=|=|<|>)|([(),])|(.)/gy;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const [all, num, str, word, op, punct] = m;
    const start = m.index;
    const end = start + all.length;
    if (num) out.push({ type: 'num', text: num, start, end });
    else if (str)
      out.push({
        type: str.length > 1 && str.endsWith("'") ? 'str' : 'bad',
        text: str,
        start,
        end,
      });
    else if (word) {
      const up = word.toUpperCase();
      const type = KEYWORDS.has(up) ? 'kw' : field(word) ? 'field' : 'word';
      out.push({ type, text: word, start, end });
    } else if (op) out.push({ type: 'op', text: op === '!=' ? '<>' : op, start, end });
    else if (punct) out.push({ type: 'punct', text: punct, start, end });
    else if (all.trim()) out.push({ type: 'bad', text: all, start, end });
  }
  return out;
}

export class ParseError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
  ) {
    super(message);
  }
}

const isKw = (t: Token | undefined, kw: string) => t?.type === 'kw' && t.text.toUpperCase() === kw;
const unquote = (s: string) => s.slice(1, -1).replace(/''/g, "'");

/** Parse CQL2 text to a query tree. An empty text is the empty query. */
export function parse(src: string): Group {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const end = src.length;
  const fail = (msg: string, t = peek()): never => {
    throw new ParseError(msg, t?.start ?? end, t?.end ?? end);
  };
  const take = () => toks[i++] ?? fail('The query ends too early');

  const merge = (combinator: 'and' | 'or', parts: Node[]): Node => {
    if (parts.length === 1) return parts[0]!;
    const flat = parts.flatMap((p) =>
      p.kind === 'group' && !p.not && p.combinator === combinator ? p.children : [p],
    );
    return group(combinator, flat);
  };

  const orExpr = (): Node => {
    const parts = [andExpr()];
    while (isKw(peek(), 'OR')) {
      i++;
      parts.push(andExpr());
    }
    return merge('or', parts);
  };
  const andExpr = (): Node => {
    const parts = [notExpr()];
    while (isKw(peek(), 'AND')) {
      i++;
      parts.push(notExpr());
    }
    return merge('and', parts);
  };
  const notExpr = (): Node => {
    if (isKw(peek(), 'NOT')) {
      i++;
      const inner = notExpr();
      if (inner.kind === 'group' && !inner.not) return { ...inner, not: true };
      return group('and', [inner], true);
    }
    return primary();
  };
  const primary = (): Node => {
    const t = peek();
    if (t?.text === '(') {
      i++;
      const e = orExpr();
      if (peek()?.text !== ')') fail('Expected “)”');
      i++;
      return e;
    }
    return predicate();
  };

  const value = (name: string): string => {
    const t = take();
    if (isNumeric(name)) {
      if (t.type !== 'num') fail(`${field(name)!.title} needs a number`, t);
      return t.text;
    }
    if (t.type !== 'str') fail(`${field(name)!.title} needs a quoted value, such as 'CTD'`, t);
    return unquote(t.text);
  };

  const predicate = (): Node => {
    const t = take();
    if (t.type === 'word') fail(`Unknown field “${t.text}”`, t);
    if (t.type !== 'field') fail('Expected a field name', t);
    const name = t.text;
    let negate = false;
    const wrap = (r: Rule): Node => (negate ? group('and', [r], true) : r);
    if (isKw(peek(), 'IS')) {
      i++;
      if (isKw(peek(), 'NOT')) {
        i++;
        negate = true;
      }
      if (!isKw(take(), 'NULL')) fail('Expected NULL', toks[i - 1]);
      return wrap(rule(name, 'isNull'));
    }
    if (isKw(peek(), 'NOT')) {
      i++;
      negate = true;
    }
    const op = take();
    if (isKw(op, 'BETWEEN')) {
      if (!isNumeric(name)) fail('BETWEEN needs a numeric field', t);
      const lo = value(name);
      if (!isKw(take(), 'AND')) fail('Expected AND in BETWEEN … AND …', toks[i - 1]);
      return wrap(rule(name, 'between', lo, value(name)));
    }
    if (isKw(op, 'IN')) {
      if (peek()?.text !== '(') fail('Expected “(” after IN');
      i++;
      const vals = [value(name)];
      while (peek()?.text === ',') {
        i++;
        vals.push(value(name));
      }
      if (peek()?.text !== ')') fail('Expected “)” to close the list');
      i++;
      return wrap(rule(name, 'in', vals.join(', ')));
    }
    if (isKw(op, 'LIKE')) {
      const s = take();
      if (s.type !== 'str') fail('LIKE needs a quoted pattern', s);
      return wrap(rule(name, 'like', unquote(s.text)));
    }
    if (negate) fail('Expected BETWEEN, IN or LIKE after NOT', op);
    if (op.type !== 'op') fail('Expected an operator such as =, <, BETWEEN or IN', op);
    return rule(name, op.text, value(name));
  };

  if (toks.length === 0) return group('and', []);
  const tree = orExpr();
  if (i < toks.length) fail('Expected AND or OR');
  return tree.kind === 'group' ? tree : group('and', [tree]);
}

// ---------- completions ----------

export interface Completion {
  label: string;
  insert: string;
  detail?: string;
}
export interface Completions {
  from: number;
  to: number;
  items: Completion[];
}

const FIELD_ITEMS: Completion[] = FIELDS.map((f) => ({
  label: f.name,
  insert: f.name + ' ',
  detail: f.range ? `${f.range[0]}–${f.range[1]} ${f.unit ?? ''}` : f.values!.join(', '),
}));
const kw = (k: string, detail?: string): Completion => ({ label: k, insert: k + ' ', detail });

/** Suggestions at the cursor, from the tokens before it. */
export function complete(src: string, cursor: number): Completions {
  const before = src.slice(0, cursor);
  const partial = /[A-Za-z_]\w*$|'[^']*$/.exec(before)?.[0] ?? '';
  const from = cursor - partial.length;
  const toks = tokenize(src.slice(0, from));
  const last = toks.at(-1);
  const prev = toks.at(-2);
  const fieldBack = (k: number) => {
    for (let j = toks.length - 1; j >= Math.max(0, toks.length - k); j--)
      if (toks[j]!.type === 'field') return toks[j]!.text;
    return null;
  };
  let items: Completion[];
  const valuesOf = (name: string | null, closer = '') => {
    const f = name ? field(name) : undefined;
    if (!f) return [];
    if (f.values) return f.values.map((v) => ({ label: `'${v}'`, insert: `'${v}'${closer}` }));
    const [lo, hi] = f.range!;
    return [lo, Math.round((lo + hi) / 2), hi].map((v) => ({
      label: String(v),
      insert: `${v}${closer}`,
      detail: `${f.title} ${lo}–${hi} ${f.unit ?? ''}`,
    }));
  };
  if (!last || isKw(last, 'AND') || isKw(last, 'OR') || isKw(last, 'NOT') || last.text === '(') {
    if (isKw(last, 'AND') && isKw(toks.at(-3), 'BETWEEN')) items = valuesOf(fieldBack(5), ' ');
    else if (last?.text === '(' && isKw(prev, 'IN')) items = valuesOf(fieldBack(4), ', ');
    else items = [...FIELD_ITEMS, kw('NOT'), { label: '(', insert: '(' }];
  } else if (last.type === 'field') {
    const num = isNumeric(last.text);
    items = [
      ...['=', '<>', '<', '<=', '>', '>='].map((o) => ({ label: o, insert: o + ' ' })),
      ...(num ? [kw('BETWEEN', 'lo AND hi')] : [{ label: 'IN', insert: 'IN (', detail: 'list' }]),
      ...(num ? [] : [kw('LIKE', "'pattern%'")]),
      kw('IS NULL'),
      kw('IS NOT NULL'),
    ];
  } else if (last.type === 'op' || isKw(last, 'BETWEEN') || isKw(last, 'LIKE')) {
    items = valuesOf(fieldBack(3), ' ');
  } else if (last.text === ',') {
    items = valuesOf(fieldBack(40), ', ');
  } else {
    items = [kw('AND'), kw('OR'), { label: ')', insert: ') ' }];
  }
  const p = partial.toLowerCase();
  const filtered = p ? items.filter((c) => c.label.toLowerCase().startsWith(p)) : items;
  return { from, to: cursor, items: filtered };
}
