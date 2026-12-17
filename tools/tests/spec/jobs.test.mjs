// Jobs and processes conformance fixtures (docs/spec/jobs/fixtures/) against the mock.
// The service runs them in service/tests/test_spec_http.py.
import { httpExchange } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice('jobs', '[FR-09] [FR-10] [AR-08]', { httpExchange }, { whole: ['httpExchange'] });
