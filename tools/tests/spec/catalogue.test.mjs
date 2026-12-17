// Catalogue conformance fixtures (docs/spec/catalogue/fixtures/) against the mock. The
// service runs them in service/tests/test_spec_scenarios.py and test_spec_catalogue.py.
import { staleFor } from '../../../mock/src/core.ts';
import { httpScenario } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice(
  'catalogue',
  '[FR-03] [FR-07] [FR-11] [FR-14]',
  {
    httpScenario,
    isStale: ({ builtWith, parameters, active, current }) =>
      staleFor(builtWith, parameters, active, current),
  },
  { whole: ['httpScenario'] },
);
