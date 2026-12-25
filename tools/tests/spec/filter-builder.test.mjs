// Runs the Filter Builder conformance fixtures of the system specification
// (docs/spec/filter-builder/fixtures/) against the current client and mock. The service
// runs the evaluation fixtures in service/tests/test_spec_filter_builder.py.
import {
  ADVANCED,
  NUMERIC_OPS,
  TEXT_OPS,
  conditionProblem,
  exprToQuery,
  opLabel,
  queryExpr,
  queryLabel,
} from '../../../client/src/shell/filterQuery.ts';
import { contextFilter } from '../../../client/src/state/store.ts';
import { evaluate, validateFilter } from '../../../mock/src/cql2eval.ts';
import { runSlice } from '../../spec/run.mjs';

const rowEnvelope = (kind, v) => {
  if (v === null || v === undefined || (kind === 'number' && Number.isNaN(v)))
    return { type: 'null' };
  return kind === 'number' ? { type: 'num', lo: v, hi: v } : { type: 'set', values: new Set([v]) };
};
const bucketEnvelope = (v) => {
  if (v === null || v === undefined) return { type: 'null' };
  if ('values' in v)
    return v.values.length
      ? { type: 'set', values: new Set(v.values), gaps: v.gaps === true }
      : { type: 'null' };
  return { type: 'num', lo: v.min, hi: v.max, gaps: v.gaps === true };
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
  validateFilter: ({ filter, queryables, allowTemporal = false, textQueryables = [] }) => {
    try {
      validateFilter(filter, {
        temporal: allowTemporal,
        known: new Set(queryables),
        text: new Set(textQueryables),
      });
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
runSlice('filter-builder', '[FR-32] [FR-33] [FR-34]', operations, {
  whole: ['validateFilter', 'evaluateRows', 'evaluateBuckets'],
});
