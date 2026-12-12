#!/usr/bin/env node
// VV-08: generate the requirement-to-test matrix. Tests cite requirement IDs as tags in
// their titles, e.g. test('[FR-06] quarantines unreadable rows') or, in pytest, the first
// line of the docstring (decision record 0003). Results come from JUnit XML files in
// reports/ when present. Writes reports/requirements-matrix.{json,md}; never fails the
// build, but lists requirements with no test or a failing test.
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const ID = /\b(FR|NFR|AR|CON|OPS|V|VV|D|C)-\d{2}\b/g;

// Requirements: bold IDs at the start of list items in the SRD, V&V strategy and delivery plan.
const reqs = new Map();
for (const doc of ['docs/srd.md', 'docs/vv-strategy.md', 'docs/delivery-plan.md']) {
  const text = readFileSync(join(root, doc), 'utf8');
  for (const m of text.matchAll(
    /^\s*[-|]\s*\*\*((?:FR|NFR|AR|CON|OPS|V|VV|D)-\d{2})\b([^*]*)\*\*/gm,
  )) {
    reqs.set(m[1], { id: m[1], title: m[2].trim().replace(/\.$/, ''), doc, tests: [] });
  }
  for (const m of text.matchAll(/^\|\s*(C-\d{2})\s*\|\s*([^|]+)\|/gm))
    reqs.set(m[1], { id: m[1], title: m[2].trim(), doc, tests: [] });
}

// Test sources.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(join(root, dir))) {
    if (['node_modules', '.git', '.venv', 'dist', 'reports', 'vendor'].includes(name)) continue;
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) walk(rel);
    else if (
      /\.(test|spec)\.tsx?$/.test(name) ||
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

// Results from JUnit XML (vitest, pytest, Playwright).
const results = new Map();
const reportDir = join(root, 'reports');
if (existsSync(reportDir)) {
  for (const name of readdirSync(reportDir).filter((n) => n.endsWith('.xml'))) {
    const xml = readFileSync(join(reportDir, name), 'utf8');
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const nameAttr = /name="([^"]*)"/.exec(m[1])?.[1] ?? '';
      const body = m[3] ?? '';
      const status = /<(failure|error)\b/.test(body)
        ? 'failed'
        : /<skipped\b/.test(body)
          ? 'skipped'
          : 'passed';
      const key = nameAttr
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
      for (const id of key.match(ID) ?? []) {
        const prev = results.get(id) ?? { passed: 0, failed: 0, skipped: 0 };
        prev[status]++;
        results.set(id, prev);
      }
    }
  }
}

for (const t of tests) for (const id of t.ids) reqs.get(id)?.tests.push(`${t.file} › ${t.name}`);
const rows = [...reqs.values()].map((r) => ({ ...r, results: results.get(r.id) ?? null }));
const untested = rows.filter((r) => r.tests.length === 0);
const failing = rows.filter((r) => r.results && r.results.failed > 0);
const unknown = [...new Set(tests.flatMap((t) => t.ids).filter((id) => !reqs.has(id)))];
mkdirSync(reportDir, { recursive: true });
writeFileSync(
  join(reportDir, 'requirements-matrix.json'),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      rows,
      untested: untested.map((r) => r.id),
      failing: failing.map((r) => r.id),
      unknown,
    },
    null,
    2,
  ),
);
const status = (r) =>
  !r.tests.length
    ? 'NO TEST'
    : !r.results
      ? 'not run'
      : r.results.failed
        ? 'FAILING'
        : r.results.passed
          ? 'passed'
          : 'skipped';
const md = [
  '# Requirement-to-test matrix',
  '',
  `Generated ${new Date().toISOString()}. ${rows.length} requirements; ${rows.length - untested.length} cited by tests; ${untested.length} with no test; ${failing.length} failing.`,
  '',
  '| ID | Requirement | Status | Tests |',
  '|---|---|---|---|',
  ...rows.map(
    (r) => `| ${r.id} | ${r.title.replace(/\|/g, '\\|')} | ${status(r)} | ${r.tests.length} |`,
  ),
  '',
  unknown.length ? `Tests cite unknown IDs: ${unknown.join(', ')}` : 'All cited IDs exist.',
];
writeFileSync(join(reportDir, 'requirements-matrix.md'), md.join('\n') + '\n');
console.log(
  `requirements: ${rows.length}, cited: ${rows.length - untested.length}, no test: ${untested.length}, failing: ${failing.length}${unknown.length ? `, unknown IDs cited: ${unknown.join(', ')}` : ''}`,
);
