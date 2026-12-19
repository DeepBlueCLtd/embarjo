#!/usr/bin/env node
// VV-08: generate the requirement-to-test matrix. Tests cite requirement IDs as tags in
// their titles, e.g. test('[FR-06] quarantines unreadable rows') or, in pytest, the first
// line of the docstring (decision record 0003). Results come from JUnit XML files in
// reports/ when present; a test whose title is built at run time cites the IDs in the name
// it reports there. Each requirement's verification method comes from the V&V strategy.
// Writes reports/requirements-matrix.{json,md}; never fails the build, but lists
// requirements verified by test that have no test or a failing test.
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ID, matchResults, parseJUnit, parseMethods, reqStatus, score } from './req-matrix-lib.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// Requirements: bold IDs at the start of list items in the SRD, V&V strategy and delivery plan.
const reqs = new Map();
for (const doc of ['docs/srd.md', 'docs/vv-strategy.md', 'docs/delivery-plan.md']) {
  const text = readFileSync(join(root, doc), 'utf8');
  for (const m of text.matchAll(
    /^\s*[-|]\s*\*\*((?:FR|NFR|AR|CON|OPS|V|VV|D)-\d{2})\b([^*]*)\*\*/gm,
  )) {
    // When the bold part is only the ID (e.g. **CON-01** Target: ...), the title is the
    // start of the rest of the line.
    const rest = text.slice(m.index + m[0].length).split('\n')[0];
    const title =
      m[2].trim() ||
      rest
        .replace(/\*\*|`/g, '')
        .split(/[:.;]/)[0]
        .trim();
    // The full statement: the rest of the item, including its indented continuation lines.
    const lines = text.slice(m.index + m[0].length).split('\n');
    const end = lines.findIndex((l, i) => i > 0 && !/^\s{2,}\S/.test(l));
    const statement = lines
      .slice(0, end < 0 ? undefined : end)
      .map((l) => l.trim())
      .join('\n')
      .trim();
    reqs.set(m[1], {
      id: m[1],
      title: title.replace(/[.:]$/, ''),
      statement,
      doc,
      tests: [],
    });
  }
  for (const m of text.matchAll(/^\|\s*(C-\d{2})\s*\|\s*([^|]+)\|\s*([^|]*)\|/gm))
    reqs.set(m[1], { id: m[1], title: m[2].trim(), statement: m[3].trim(), doc, tests: [] });
}

// Test sources.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(join(root, dir))) {
    if (['node_modules', '.git', '.venv', 'dist', 'reports', 'vendor'].includes(name)) continue;
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) walk(rel);
    else if (
      /\.(test|spec)\.(tsx?|mjs)$/.test(name) ||
      /^test_.*\.py$/.test(name) ||
      /(^|\/)tests\/[^/]+\.ts$/.test(rel)
    )
      files.push(rel);
  }
};
walk('.');
const tests = [];
for (const f of files) {
  const text = readFileSync(join(root, f), 'utf8');
  const titles = f.endsWith('.py')
    ? [...text.matchAll(/def (test_\w+)\([^)]*\)[^:]*:\s*\n\s*(?:"""|''')([^\n]*)/g)].map((m) => ({
        name: m[1],
        title: m[2],
      }))
    : [...text.matchAll(/\b(?:test|it)(?:\.skip)?\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => ({
        name: m[2],
        title: m[2],
      }));
  for (const t of titles) {
    const ids = [...new Set(t.title.match(ID) ?? [])];
    tests.push({ file: relative(root, join(root, f)), name: t.name, ids });
  }
}

// Results from JUnit XML (vitest, pytest, Playwright), matched to the tests above so each
// requirement links to the runs that are its evidence (VV-12).
const reportDir = join(root, 'reports');
const cases = [];
if (existsSync(reportDir)) {
  for (const name of readdirSync(reportDir).filter((n) => n.endsWith('.xml')))
    cases.push(
      ...parseJUnit(readFileSync(join(reportDir, name), 'utf8'), name.replace(/\.xml$/, '')),
    );
}
const { results, evidence, citations } = matchResults(tests, cases);
for (const t of tests) for (const id of t.ids) reqs.get(id)?.tests.push(`${t.file} › ${t.name}`);
// Tests that cite an ID only in the name they report at run time (titles built from
// parameters) are citations too, but only when results are present.
for (const [id, keys] of citations) reqs.get(id)?.tests.push(...keys);
// Verification method per requirement (V&V strategy, "Verification methods").
const method = parseMethods(readFileSync(join(root, 'docs/vv-strategy.md'), 'utf8'));
const rows = [...reqs.values()].map((r) => ({
  ...r,
  method: method(r.id),
  results: results.get(r.id) ?? null,
  evidence: evidence.get(r.id) ?? [],
}));
// Untested: verified by test, yet no test cites it.
const untested = rows.filter((r) => r.method === 'Test' && r.tests.length === 0);
const summary = score(rows);
const failing = rows.filter((r) => r.results && r.results.failed > 0);
const unknown = [...new Set(tests.flatMap((t) => t.ids).filter((id) => !reqs.has(id)))];
mkdirSync(reportDir, { recursive: true });
writeFileSync(
  join(reportDir, 'requirements-matrix.json'),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      score: summary,
      rows,
      untested: untested.map((r) => r.id),
      failing: failing.map((r) => r.id),
      unknown,
    },
    null,
    2,
  ),
);
const status = (r) => {
  const s = reqStatus(r);
  return s === 'no test' || s === 'failing' ? s.toUpperCase() : s;
};
const md = [
  '# Requirement-to-test matrix',
  '',
  `Generated ${new Date().toISOString()}. ${rows.length} requirements, ${summary.byTest} of them verified by test: ${summary.passed} passed (${summary.percent}%), ${untested.length} with no test, ${failing.length} failing. ${summary.otherMethods} verified by inspection, analysis or demonstration.`,
  '',
  '| ID | Requirement | Method | Status | Tests |',
  '|---|---|---|---|---|',
  ...rows.map(
    (r) =>
      `| ${r.id} | ${r.title.replace(/\|/g, '\\|')} | ${r.method} | ${status(r)} | ${r.tests.length} |`,
  ),
  '',
  unknown.length ? `Tests cite unknown IDs: ${unknown.join(', ')}` : 'All cited IDs exist.',
];
writeFileSync(join(reportDir, 'requirements-matrix.md'), md.join('\n') + '\n');
console.log(
  `requirements: ${rows.length}, verified by test: ${summary.byTest}, passed: ${summary.passed} (${summary.percent}%), no test: ${untested.length}, failing: ${failing.length}${unknown.length ? `, unknown IDs cited: ${unknown.join(', ')}` : ''}`,
);
