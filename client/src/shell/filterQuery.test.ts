import { describe, expect, it } from 'vitest';
import type { Query } from './filterQuery';
import { conditionProblem, exprToQuery, queryExpr, queryLabel } from './filterQuery';

const numeric = (p: string) => p !== 'label';
const title = (p: string) => p.toUpperCase();

describe('filter builder query model [FR-32]', () => {
  const cases: Query[] = [
    {
      conditions: [{ parameter: 't', op: '>', value: '5', value2: '' }],
      combinator: 'and',
      negate: false,
    },
    {
      conditions: [
        { parameter: 't', op: 'between', value: '1', value2: '2' },
        { parameter: 'label', op: 'in', value: 'a, b', value2: '' },
        { parameter: 'p', op: 'isNull', value: '', value2: '' },
      ],
      combinator: 'or',
      negate: true,
    },
  ];

  it('reads every expression the builder makes back into the same query [FR-32]', () => {
    for (const q of cases) expect(exprToQuery(queryExpr(q, numeric))).toEqual(q);
  });

  it('reads slider chips, and refuses expressions the builder could not make [FR-32] [FR-33]', () => {
    expect(exprToQuery({ op: '>=', args: [{ property: 't' }, 1] })?.conditions[0]).toEqual({
      parameter: 't',
      op: '>=',
      value: '1',
      value2: '',
    });
    expect(
      exprToQuery({ op: 's_intersects', args: [{ property: 'geometry' }, { bbox: [0, 0, 1, 1] }] }),
    ).toBeNull();
    expect(
      exprToQuery({
        op: 'and',
        args: [{ op: 'not', args: [{ op: 'isNull', args: [{ property: 't' }] }] }],
      }),
    ).toBeNull();
  });

  it('labels a query as its chip shows it [FR-32]', () => {
    expect(queryLabel(cases[1]!, title)).toBe('NOT T 1…2 OR LABEL in {a, b} OR P is empty');
  });

  it('says why a condition cannot be applied yet [FR-32]', () => {
    const c = { parameter: 't', op: '>', value: '', value2: '' };
    expect(conditionProblem(c, true)).toBe('Enter a value');
    expect(conditionProblem({ ...c, value: 'x' }, true)).toBe('The value must be a number');
    expect(conditionProblem({ ...c, value: 'x' }, false)).toBeNull();
    expect(conditionProblem({ ...c, op: 'between', value: '3', value2: '1' }, true)).toMatch(
      /above/,
    );
    expect(conditionProblem({ ...c, op: 'isNull' }, true)).toBeNull();
  });
});
