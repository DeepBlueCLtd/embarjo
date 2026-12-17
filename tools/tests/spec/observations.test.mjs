// Observation query conformance fixtures (docs/spec/observations/fixtures/) against the
// mock. The service runs them in service/tests/test_spec_observations.py and
// service/tests/test_spec_http.py.
import { parseDatetime } from '../../../mock/src/routes/observations.ts';
import { httpExchange } from '../../spec/mock.mjs';
import { resultOrError, runSlice } from '../../spec/run.mjs';

const open = (x) => (Number.isFinite(x) ? x : null);

runSlice(
  'observations',
  '[FR-31] [AR-05]',
  {
    parseDatetime: ({ value }) =>
      resultOrError(() => parseDatetime(value).map(open)),
    httpExchange,
  },
  { whole: ['parseDatetime', 'httpExchange'] },
);
