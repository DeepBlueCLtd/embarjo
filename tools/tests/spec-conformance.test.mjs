// Runs the Filter Builder conformance fixtures of the system specification
// (docs/spec/filter-builder/fixtures/) against the current client and mock, so the
// specification cannot drift from the implementation. Every case must match today's
// behaviour, including those marked incidental or open. The service runs the
// evaluation fixtures in service/tests/test_spec_conformance.py.
import { describe, expect, test } from 'vitest';
import {
  ADVANCED,
  NUMERIC_OPS,
  TEXT_OPS,
  conditionProblem,
  exprToQuery,
  opLabel,
  queryExpr,
  queryLabel,
} from '../../client/src/shell/filterQuery.ts';
import { contextFilter } from '../../client/src/state/store.ts';
import { evaluate, validateFilter } from '../../mock/src/cql2eval.ts';
import { fixtureProblems, loadFixtures } from '../spec/fixtures.mjs';

const fixtures = loadFixtures('filter-builder');

const rowEnvelope = (kind, v) => {
  if (v === null || v === undefined || (kind === 'number' && Number.isNaN(v)))
    return { type: 'null' };
  return kind === 'number' ? { type: 'num', lo: v, hi: v } : { type: 'set', values: new Set([v]) };
};
const bucketEnvelope = (v) => {
  if (v === null || v === undefined) return { type: 'null' };
  if ('values' in v)
    return v.values.length ? { type: 'set', values: new Set(v.values) } : { type: 'null' };
  return { type: 'num', lo: v.min, hi: v.max };
};
const lookupOf = (columns, record, envelope) => (name) =>
  name in columns ? envelope(columns[name], record[name]) : undefined;

/** The current implementation of each specified operation. */
const operations = {
  operatorsFor: ({ numeric, advanced }) =>
    (numeric ? NUMERIC_OPS : TEXT_OPS).filter((o) => advanced || !ADVANCED.has(o)),
  operatorLabel: ({ op }) => opLabel(op),
  checkCondition: ({ condition, numeric }) => conditionProblem(condition, numeric),
  buildExpression: ({ query, numericParameters }) =>
    queryExpr(query, (p) => numericParameters.includes(p)),
  describeQuery: ({ query, titles }) => queryLabel(query, (p) => titles[p] ?? p),
  readExpression: ({ expr }) => exprToQuery(expr),
  combineChips: ({ chips, contextId }) => contextFilter({ filters: chips }, contextId),
  validateFilter: ({ filter, queryables, allowTemporal = false }) => {
    try {
      validateFilter(filter, { temporal: allowTemporal, known: new Set(queryables) });
      return { result: 'ok' };
    } catch (e) {
      return { error: e.code };
    }
  },
  evaluateRows: ({ columns, rows, filter }) => ({
    matches: rows.flatMap((row, i) =>
      evaluate(filter, lookupOf(columns, row, rowEnvelope)).could ? [i] : [],
    ),
  }),
  evaluateBuckets: ({ columns, buckets, filter }) => ({
    kept: buckets.flatMap((b, i) =>
      evaluate(
        filter,
        lookupOf(columns, b, (_k, v) => bucketEnvelope(v)),
      ).could
        ? [i]
        : [],
    ),
  }),
};
// Operations whose implementation returns the whole `expect` object, not `result`.
const WHOLE = new Set(['validateFilter', 'evaluateRows', 'evaluateBuckets']);

describe('system specification conformance: Filter Builder [FR-32] [FR-33] [FR-34]', () => {
  test('every fixture file is well formed and every operation has a runner [FR-32]', () => {
    for (const f of fixtures.values()) expect(fixtureProblems(f)).toEqual([]);
    expect([...fixtures.keys()].sort()).toEqual(Object.keys(operations).sort());
  });

  for (const [operation, file] of fixtures) {
    describe(operation, () => {
      for (const c of file.cases) {
        test(`${c.id} ${c.title} (${c.status}) [FR-32]`, () => {
          const run = operations[operation];
          const got = WHOLE.has(operation) ? run(c.given) : { result: run(c.given) };
          expect(got).toEqual(c.expect);
        });
      }
    });
  }
});
