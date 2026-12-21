/**
 * The run order of the models, worked out one move at a time for the animated
 * illustration of the "Run the models" step. This is the page's own re-enactment of the
 * specification's rule (MOD-06), not the product's code: the product works the order out
 * in the build worker. A test holds it to the specification's conformance fixtures, and
 * the illustration compares its result with the order the worker reported.
 */
export interface OrderModel {
  name: string;
  inputs: string[];
  /** Short output names; the parameter a model produces is `name__output`. */
  outputs: string[];
}

export type Move =
  /** Take the next model in name order. */
  | { kind: 'visit'; model: string }
  /** It was already placed, when another model needed it. */
  | { kind: 'placed-already'; model: string; position: number }
  /** One of its inputs is another model's output: that model goes first. */
  | { kind: 'needs'; model: string; input: string; from: string }
  /** Nothing (more) to wait for: it takes the next place. */
  | { kind: 'place'; model: string; position: number }
  /** Back to the model that was waiting for the one just placed. */
  | { kind: 'resume'; model: string; after: string }
  /** A model that needs itself, directly or through others: refused. */
  | { kind: 'cycle'; path: string[] }
  | { kind: 'done' };

/** Names compare by Unicode code point, never by locale. */
export function byCodePoint(a: string, b: string): number {
  const x = Array.from(a, (c) => c.codePointAt(0)!);
  const y = Array.from(b, (c) => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

export const derived = (model: string, output: string) => `${model}__${output}`;

export function orderMoves(models: OrderModel[]): { moves: Move[]; order: string[] | null } {
  const producer = new Map<string, OrderModel>();
  for (const m of models) for (const o of m.outputs) producer.set(derived(m.name, o), m);
  const moves: Move[] = [];
  const order: string[] = [];
  const state = new Map<string, 'waiting' | 'placed'>();

  /** False once a cycle has been found. */
  const visit = (m: OrderModel, path: string[]): boolean => {
    if (state.get(m.name) === 'waiting') {
      moves.push({ kind: 'cycle', path: [...path, m.name] });
      return false;
    }
    state.set(m.name, 'waiting');
    for (const input of m.inputs) {
      const from = producer.get(input);
      if (!from) continue;
      if (state.get(from.name) === 'placed') continue;
      moves.push({ kind: 'needs', model: m.name, input, from: from.name });
      if (!visit(from, [...path, m.name])) return false;
      moves.push({ kind: 'resume', model: m.name, after: from.name });
    }
    state.set(m.name, 'placed');
    order.push(m.name);
    moves.push({ kind: 'place', model: m.name, position: order.length });
    return true;
  };

  for (const m of [...models].sort((a, b) => byCodePoint(a.name, b.name))) {
    if (state.get(m.name) === 'placed') {
      moves.push({
        kind: 'placed-already',
        model: m.name,
        position: order.indexOf(m.name) + 1,
      });
      continue;
    }
    moves.push({ kind: 'visit', model: m.name });
    if (!visit(m, [])) return { moves, order: null };
  }
  moves.push({ kind: 'done' });
  return { moves, order };
}

/** One sentence for a move. */
export function caption(move: Move): string {
  switch (move.kind) {
    case 'visit':
      return `Next by name: ${move.model}. Do any of its inputs come from another model?`;
    case 'placed-already':
      return `Next by name: ${move.model}. It already has its place (${ordinal(move.position)}), because another model needed it. It is not placed again, and runs only once.`;
    case 'needs':
      return `${move.model} takes ${move.input}, which ${move.from} produces. So ${move.from} must run first: ${move.model} waits.`;
    case 'place':
      return `${move.model} waits for nothing${move.position === 1 ? '' : ' more'}: it runs ${ordinal(move.position)}.`;
    case 'resume':
      return `${move.after} has its place, so back to ${move.model}, which was waiting for it.`;
    case 'cycle':
      return `${move.path.join(' needs ')}: a cycle. No order exists, and the registration is refused.`;
    case 'done':
      return 'Every model has its place. This is the order the build worker runs them in, for every chunk.';
  }
}

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/** What the picture shows after the first `count` moves. */
export function pictureAt(
  moves: Move[],
  count: number,
): {
  placed: string[];
  waiting: string[];
  current: string | null;
  edge: { model: string; from: string } | null;
} {
  const placed: string[] = [];
  const waiting: string[] = [];
  let current: string | null = null;
  let edge: { model: string; from: string } | null = null;
  for (const move of moves.slice(0, count)) {
    edge = null;
    if (move.kind === 'visit' || move.kind === 'placed-already') current = move.model;
    else if (move.kind === 'needs') {
      waiting.push(move.model);
      current = move.from;
      edge = { model: move.model, from: move.from };
    } else if (move.kind === 'resume') {
      waiting.splice(waiting.indexOf(move.model), 1);
      current = move.model;
    } else if (move.kind === 'place') {
      placed.push(move.model);
      current = move.model;
    } else if (move.kind === 'done') current = null;
  }
  return { placed, waiting, current, edge };
}
