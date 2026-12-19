// Verification extension conformance fixtures (docs/spec/verification/fixtures/) against
// the mock, in-process. The service runs the same fixtures in
// service/tests/test_spec_verification.py and test_spec_http.py.
import { createMock } from '../../../mock/src/index.ts';
import { readText } from '../../../mock/src/routes/verification.ts';
import { Trace } from '../../../mock/src/trace.ts';
import { httpExchange } from '../../spec/mock.mjs';
import { exchange, resultOrError, runSlice } from '../../spec/run.mjs';

let enabled;

runSlice(
  'verification',
  '[FR-58] [NFR-11]',
  {
    httpExchange,
    verificationExchange: async (given, c) => {
      enabled ??= await createMock({ seedDemo: false, verification: true });
      return exchange(enabled.handle, given, c.expect.response);
    },
    readText: ({ text, offset, limit }) =>
      resultOrError(async () => {
        const out = await readText(text, offset, limit);
        return { offset: out.offset, length: out.length, text: out.text, eof: out.eof };
      }),
    traceSince: ({ added, since, limit }) => {
      const trace = new Trace(true);
      for (let i = 0; i < added; i++) trace.add('service', 'job', {});
      const page = trace.since(since, limit);
      return { seqs: page.events.map((e) => e.seq), next: page.next, dropped: page.dropped };
    },
  },
  { whole: ['httpExchange', 'verificationExchange', 'readText'] },
);
