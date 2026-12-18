import { describe, expect, test } from 'vitest';
import { matchResults, parseJUnit, parseMethods, reqStatus, score } from '../req-matrix-lib.mjs';

// Synthetic JUnit snippets in the shapes vitest, pytest and Playwright write.
const vitest = `<testsuites><testsuite name="a">
<testcase classname="client/src/x.test.ts" name="group [FR-43] &gt; keeps gaps [FR-43]" time="0.1"></testcase>
<testcase classname="client/src/x.test.ts" name="group [FR-43] &gt; skips this" time="0"><skipped/></testcase>
</testsuite></testsuites>`;
const pytest = `<testsuites><testsuite name="pytest">
<testcase classname="helper.tests.test_cli" name="test_register" time="0.5" />
<testcase classname="helper.tests.test_cli" name="test_chunks[2]" time="0.1"><failure message="x"/></testcase>
</testsuite></testsuites>`;
const playwright = `<testsuites><testsuite name="explore.spec.ts">
<testcase name="compare two contexts [V-06] [FR-29]" classname="explore.spec.ts" time="6"></testcase>
</testsuite></testsuites>`;

const tests = [
  { file: 'client/src/x.test.ts', name: 'keeps gaps [FR-43]', ids: ['FR-43'] },
  { file: 'client/src/x.test.ts', name: 'skips this', ids: [] },
  { file: 'helper/tests/test_cli.py', name: 'test_register', ids: ['FR-20'] },
  { file: 'helper/tests/test_cli.py', name: 'test_chunks', ids: ['FR-22'] },
  {
    file: 'e2e/tests/explore.spec.ts',
    name: 'compare two contexts [V-06] [FR-29]',
    ids: ['V-06', 'FR-29'],
  },
];

describe('requirement matrix results [VV-08] [VV-12]', () => {
  test('reads the test name, not the class name, from each testcase [VV-08]', () => {
    const [c] = parseJUnit(vitest, 'junit-vitest');
    expect(c).toEqual({
      suite: 'junit-vitest',
      classname: 'client/src/x.test.ts',
      name: 'group [FR-43] > keeps gaps [FR-43]',
      status: 'passed',
    });
  });

  test('counts a run once per requirement and keeps skipped runs [VV-08] [VV-12]', () => {
    const { results } = matchResults(tests, parseJUnit(vitest, 'junit-vitest'));
    expect(results.get('FR-43')).toEqual({ passed: 1, failed: 0, skipped: 1 });
  });

  test('maps pytest runs to the IDs in their docstrings [VV-08]', () => {
    const { results } = matchResults(tests, parseJUnit(pytest, 'junit-python'));
    expect(results.get('FR-20')).toEqual({ passed: 1, failed: 0, skipped: 0 });
    expect(results.get('FR-22')).toEqual({ passed: 0, failed: 1, skipped: 0 });
  });

  test('links each requirement to the runs that are its evidence [VV-12]', () => {
    const { evidence } = matchResults(tests, parseJUnit(playwright, 'junit-e2e'));
    expect(evidence.get('FR-29')).toEqual([
      {
        file: 'e2e/tests/explore.spec.ts',
        test: 'compare two contexts [V-06] [FR-29]',
        suite: 'junit-e2e',
        status: 'passed',
      },
    ]);
  });

  test('counts IDs a test only reports at run time as citations [VV-08]', () => {
    // A test whose title is built at run time (e.g. a conformance suite that takes its
    // requirement IDs as a parameter) cites nothing a source scan can read.
    const runtime = `<testsuites><testsuite name="a">
<testcase classname="tools/tests/spec/x.test.mjs" name="conformance: x [AR-08] &gt; op &gt; X-01 case (required) [AR-08]" time="0.1"></testcase>
<testcase classname="client/src/x.test.ts" name="group [FR-43] &gt; keeps gaps [FR-43]" time="0.1"></testcase>
</testsuite></testsuites>`;
    const { citations } = matchResults(tests, parseJUnit(runtime, 'junit-vitest'));
    expect(citations.get('AR-08')).toEqual([
      'tools/tests/spec/x.test.mjs › conformance: x [AR-08] > op > X-01 case (required) [AR-08]',
    ]);
    // A static citation is not repeated.
    expect(citations.has('FR-43')).toBe(false);
  });
});

const strategy = `# V&V
## Verification methods

| Requirement group | Method |
|---|---|
| FR, NFR | Test |
| C, D | Inspection |

| Requirement | Method | Why |
|---|---|---|
| NFR-01 | Inspection | defines |
| FR-57 | Demonstration | shown |

## Next
| XX-01 | Analysis | outside the section |
`;

describe('verification methods [VV-08] [VV-12]', () => {
  test('reads group methods and per-requirement exceptions [VV-08]', () => {
    const method = parseMethods(strategy);
    expect(
      ['FR-01', 'NFR-02', 'C-03', 'D-15', 'NFR-01', 'FR-57', 'XX-01', 'AR-01'].map(method),
    ).toEqual([
      'Test',
      'Test',
      'Inspection',
      'Inspection',
      'Inspection',
      'Demonstration',
      'Test',
      'Test',
    ]);
  });

  test('scores only requirements verified by test; others show their method [VV-12]', () => {
    const rows = [
      { id: 'FR-01', method: 'Test', tests: ['t'], results: { passed: 1, failed: 0, skipped: 0 } },
      { id: 'FR-02', method: 'Test', tests: [], results: null },
      { id: 'FR-03', method: 'Test', tests: ['t'], results: { passed: 0, failed: 1, skipped: 0 } },
      { id: 'C-01', method: 'Inspection', tests: [], results: null },
      {
        id: 'D-01',
        method: 'Inspection',
        tests: ['t'],
        results: { passed: 1, failed: 0, skipped: 0 },
      },
    ];
    expect(rows.map(reqStatus)).toEqual(['passed', 'no test', 'failing', 'inspection', 'passed']);
    expect(score(rows)).toEqual({ byTest: 3, passed: 1, percent: 33.3, otherMethods: 2 });
  });
});
