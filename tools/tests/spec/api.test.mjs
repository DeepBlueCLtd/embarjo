// HTTP API basics conformance fixtures (docs/spec/api/fixtures/) against the mock,
// in-process. The service runs the same fixtures in service/tests/test_spec_api.py.
import { measuredName, derivedName, normaliseName } from '../../../contracts/src/rules.ts';
import { httpExchange } from '../../spec/mock.mjs';
import { runSlice } from '../../spec/run.mjs';

runSlice(
  'api',
  '[NFR-11] [AR-09]',
  {
    parameterName: ({ kind, owner, raw }) =>
      kind === 'normalise'
        ? normaliseName(raw)
        : kind === 'measured'
          ? measuredName(owner, raw)
          : derivedName(owner, raw),
    httpExchange,
  },
  { whole: ['httpExchange'] },
);
