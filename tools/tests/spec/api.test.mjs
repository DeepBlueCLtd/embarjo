// HTTP API basics conformance fixtures (docs/spec/api/fixtures/) against the mock,
// in-process. The service runs the same fixtures in service/tests/test_spec_api.py.
import { measuredName, derivedName, normaliseName } from '../../../contracts/src/rules.ts';
import { createMock } from '../../../mock/src/index.ts';
import { exchange, runSlice } from '../../spec/run.mjs';

const mock = await createMock({ seedDemo: false, stepDelayMs: 2, hangMs: 2000 });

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
    httpExchange: (given, c) => exchange(mock.handle, given, c.expect.response),
  },
  { whole: ['httpExchange'] },
);
