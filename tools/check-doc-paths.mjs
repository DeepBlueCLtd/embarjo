#!/usr/bin/env node
// D-07: every repository path a document mentions must exist. Checks back-quoted paths
// in markdown that start with a top-level entry of this repository. Documents under
// docs/archive are not maintained and are not checked, except its README.
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const top = new Set(readdirSync(root).filter((n) => !n.startsWith('.') || n === '.github'));
const docs = [];
const walk = (dir) => {
  for (const name of readdirSync(join(root, dir))) {
    if (['node_modules', '.git', '.venv', 'dist', 'reports'].includes(name)) continue;
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) walk(rel);
    else if (name.endsWith('.md') && (dir !== join('docs', 'archive') || name === 'README.md'))
      docs.push(rel);
  }
};
walk('.');
const problems = [];
for (const doc of docs) {
  const text = readFileSync(join(root, doc), 'utf8');
  for (const m of text.matchAll(/`([^`\s]+)`/g)) {
    const p = m[1].replace(/[),.;:]+$/, '').replace(/^\.\//, '');
    const first = p.split('/')[0];
    if (!p.includes('/') && !/\.(md|json|ts|tsx|py|mjs|toml|yaml|yml|csv|geojson)$/.test(p))
      continue;
    if (!top.has(first) || /[*{}<>]/.test(p)) continue;
    if (!existsSync(join(root, p))) problems.push(`${doc}: \`${p}\` does not exist`);
  }
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`doc paths OK (${docs.length} documents)`);
