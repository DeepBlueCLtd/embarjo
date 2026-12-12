// VV-08, VV-12: JUnit parsing and test-to-result matching for the requirement matrix.
// Kept apart from tools/req-matrix.mjs so it can be unit tested.

export const ID = /\b(FR|NFR|AR|CON|OPS|V|VV|D|C)-\d{2}\b/g;

const unescape = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

const attr = (attrs, name) => {
  // A leading space keeps `name` from matching inside `classname`.
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs);
  return m ? unescape(m[1]) : '';
};

/** Every testcase in a JUnit file: its class name, name, status and the file it came from. */
export function parseJUnit(xml, suite) {
  const out = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[3] ?? '';
    const status = /<(failure|error)\b/.test(body)
      ? 'failed'
      : /<skipped\b/.test(body)
        ? 'skipped'
        : 'passed';
    out.push({ suite, classname: attr(m[1], 'classname'), name: attr(m[1], 'name'), status });
  }
  return out;
}

/**
 * Finds the source test a JUnit case ran. pytest reports `pkg.tests.test_mod` and the
 * function name (with any parameters in brackets); vitest reports the file and the
 * describe path joined by ` > `; Playwright reports the file under its test folder and
 * the title path joined by ` › `.
 */
function findTest(tests, c) {
  const pyFile = c.classname.replace(/\./g, '/') + '.py';
  const pyName = c.name.replace(/\[.*$/, '');
  return tests.find((t) => {
    if (t.file.endsWith('.py')) return t.file === pyFile && t.name === pyName;
    const fileMatches = t.file === c.classname || t.file.endsWith('/' + c.classname);
    return (
      fileMatches &&
      (c.name === t.name || c.name.endsWith(` > ${t.name}`) || c.name.endsWith(` › ${t.name}`))
    );
  });
}

/**
 * Per requirement: counts of passed, failed and skipped runs, and the evidence list (each
 * run with its test and suite). A run counts towards the IDs its test cites and any IDs in
 * its reported name, each once.
 */
export function matchResults(tests, cases) {
  const results = new Map();
  const evidence = new Map();
  for (const c of cases) {
    const test = findTest(tests, c);
    const ids = new Set([...(test?.ids ?? []), ...(c.name.match(ID) ?? [])]);
    for (const id of ids) {
      const r = results.get(id) ?? { passed: 0, failed: 0, skipped: 0 };
      r[c.status]++;
      results.set(id, r);
      const list = evidence.get(id) ?? [];
      list.push({
        file: test?.file ?? c.classname,
        test: test?.name ?? c.name,
        suite: c.suite,
        status: c.status,
      });
      evidence.set(id, list);
    }
  }
  return { results, evidence };
}
