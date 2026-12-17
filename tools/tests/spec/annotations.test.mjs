// Annotation and tag conformance fixtures (docs/spec/annotations/fixtures/) against the mock. The
// service runs them in service/tests/test_spec_scenarios.py.
import { httpScenario } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice(
  'annotations',
  '[FR-44] [FR-45] [FR-46] [FR-47]',
  { httpScenario },
  { whole: ['httpScenario'] },
);
