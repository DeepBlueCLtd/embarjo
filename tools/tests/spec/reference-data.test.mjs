// Reference data conformance fixtures (docs/spec/reference-data/fixtures/) against the
// shared mapping rules and the mock. The service runs them in
// service/tests/test_spec_reference_data.py and the HTTP fixtures in test_spec_http.py
// and test_spec_scenarios.py.
import { parseMapping } from '../../../contracts/src/mapping.ts';
import { climatologyValue, nearestLevel } from '../../../mock/src/climatology.ts';
import { mappingVersion } from '../../../mock/src/core.ts';
import { httpExchange, httpScenario } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice(
  'reference-data',
  '[FR-12] [FR-16] [FR-17] [FR-18]',
  {
    parseMapping: ({ text }) => {
      const { entries, errors } = parseMapping(text);
      return { parameters: entries.map((e) => e.parameter), errorLines: errors.map((e) => e.line) };
    },
    mappingVersion: ({ text }) => mappingVersion(text),
    climatologyValue: ({ variable, lat, lon, month }) => {
      const v = climatologyValue(variable, lat, lon, month);
      return Number.isNaN(v) ? null : v;
    },
    nearestLevel: ({ levels, depth }) => nearestLevel(levels, depth),
    httpExchange,
    httpScenario,
  },
  { whole: ['httpExchange', 'httpScenario'] },
);
