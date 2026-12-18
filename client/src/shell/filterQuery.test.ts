import { describe, expect, it } from 'vitest';
import type { Query } from './filterQuery';
import {
  allConditions,
  conditionProblem,
  exprToQuery,
  groupAt,
  queryExpr,
  queryLabel,
  updateGroupAt,
} from './filterQuery';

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
    expect(exprToQuery({ op: 'and', args: [] })).toBeNull();
    expect(
      exprToQuery({ op: 'and', args: [{ op: '>', args: [{ property: 't' }, { property: 'p' }] }] }),
    ).toBeNull();
  });

  // Decision record 0005: groups nest to any depth, each with its own AND/OR and NOT.
  const nested: Query = {
    conditions: [
      { parameter: 'label', op: '=', value: 'calm', value2: '' },
      {
        conditions: [
          { parameter: 't', op: '>', value: '100', value2: '' },
          {
            conditions: [
              { parameter: 'p', op: '<', value: '1', value2: '' },
              { parameter: 'p', op: 'isNull', value: '', value2: '' },
            ],
            combinator: 'or',
            negate: true,
          },
        ],
        combinator: 'and',
        negate: false,
      },
    ],
    combinator: 'or',
    negate: false,
  };

  it('builds, labels and reads back nested groups [FR-32]', () => {
    const expr = queryExpr(nested, numeric);
    expect(expr).toEqual({
      op: 'or',
      args: [
        { op: '=', args: [{ property: 'label' }, 'calm'] },
        {
          op: 'and',
          args: [
            { op: '>', args: [{ property: 't' }, 100] },
            {
              op: 'not',
              args: [
                {
                  op: 'or',
                  args: [
                    { op: '<', args: [{ property: 'p' }, 1] },
                    { op: 'isNull', args: [{ property: 'p' }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(exprToQuery(expr)).toEqual(nested);
    expect(queryLabel(nested, title)).toBe(
      'LABEL = calm OR (T > 100 AND NOT (P < 1 OR P is empty))',
    );
  });

  it('reads a negated condition inside a group as a negated group [FR-32]', () => {
    expect(
      exprToQuery({
        op: 'and',
        args: [{ op: 'not', args: [{ op: 'isNull', args: [{ property: 't' }] }] }],
      }),
    ).toEqual({
      conditions: [
        {
          conditions: [{ parameter: 't', op: 'isNull', value: '', value2: '' }],
          combinator: 'and',
          negate: true,
        },
      ],
      combinator: 'and',
      negate: false,
    });
  });

  it('finds and replaces a group by its path [FR-32]', () => {
    expect(groupAt(nested, [1, 1]).combinator).toBe('or');
    const changed = updateGroupAt(nested, [1, 1], (g) => ({ ...g, negate: false }));
    expect(groupAt(changed, [1, 1]).negate).toBe(false);
    expect(groupAt(nested, [1, 1]).negate).toBe(true);
    expect(allConditions(changed)).toHaveLength(4);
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
