// Catalogue conformance fixtures (docs/spec/catalogue/fixtures/) against the mock. The
// service runs them in service/tests/test_spec_scenarios.py.
import { httpScenario } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice('catalogue', '[FR-03] [FR-07] [FR-14]', { httpScenario }, { whole: ['httpScenario'] });
