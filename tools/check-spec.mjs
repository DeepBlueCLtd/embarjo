#!/usr/bin/env node
// Checks the system specification (docs/spec/, D-07) and that pull requests carry their
// documentation.
//
//   node tools/check-spec.mjs                 structure only
//   node tools/check-spec.mjs --base <ref>    also the changes since <ref> (pull requests)
//
// Structure: the specification is self-contained (its links stay inside docs/spec/ and it
// names no repository path outside it), holds no code other than JSON and Mermaid,
// fixture files are well formed, and every rule or open question a fixture cites exists.
// Changes: a change to a slice's sources (tools/spec/slices.json) also changes that
// slice (or one of them, for a source several slices describe), and a change to product code also changes some documentation, unless a commit
// message in the range carries a `Spec-unaffected: <reason>` or `Docs-unaffected:
// <reason>` line.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fixtureProblems, loadFixtures, root, slices, specDir } from './spec/fixtures.mjs';

const problems = [];
const top = new Set(readdirSync(root).filter((n) => !n.startsWith('.')));

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const rel = (p) => relative(root, p).split(sep).join('/');
const inside = (p) => p === specDir || p.startsWith(specDir + sep);

// ---------- structure ----------
const files = walk(specDir);
const ruleText = new Map(); // slice -> text of its markdown
for (const file of files.filter((f) => f.endsWith('.md'))) {
  const text = readFileSync(file, 'utf8');
  const slice = relative(specDir, file).split(sep)[0];
  ruleText.set(slice, (ruleText.get(slice) ?? '') + text);
  for (const m of text.matchAll(/```(\w*)/g))
    if (m[1] && !['json', 'mermaid', 'text'].includes(m[1]))
      problems.push(`${rel(file)}: a \`${m[1]}\` code block; the specification holds no code`);
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const href = m[1];
    if (/^([a-z]+:|#)/i.test(href)) continue;
    const target = resolve(dirname(file), href.split('#')[0]);
    if (!inside(target)) problems.push(`${rel(file)}: link "${href}" leaves docs/spec/`);
    else if (!existsSync(target)) problems.push(`${rel(file)}: link "${href}" does not exist`);
  }
  for (const m of text.matchAll(/`([^`\s]+\/[^`\s]*)`/g)) {
    const first = m[1].replace(/^\.\//, '').split('/')[0];
    if (top.has(first) && first !== 'docs')
      problems.push(`${rel(file)}: names repository path \`${m[1]}\` outside the specification`);
  }
}
for (const file of files.filter((f) => f.endsWith('.json'))) {
  let json;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    problems.push(`${rel(file)}: not valid JSON (${e.message})`);
    continue;
  }
  const refs = [];
  JSON.stringify(json, (k, v) => {
    if ((k === '$ref' || k === '$schema') && typeof v === 'string' && !/^(https?:|#)/.test(v))
      refs.push(v);
    return v;
  });
  for (const r of refs) {
    const target = resolve(dirname(file), r.split('#')[0]);
    if (!inside(target) || !existsSync(target))
      problems.push(`${rel(file)}: reference "${r}" does not resolve inside docs/spec/`);
  }
}
let caseCount = 0;
for (const slice of slices()) {
  // A fixture may cite a rule or open question defined anywhere in the specification.
  const text = [...ruleText.values()].join('\n');
  for (const f of loadFixtures(slice).values()) {
    problems.push(...fixtureProblems(f));
    for (const c of f.cases ?? []) {
      caseCount++;
      for (const id of [...(c.rules ?? []), ...((c.note ?? '').match(/OQ-\d{2}/g) ?? [])])
        if (!new RegExp(`\\*\\*${id} `).test(text) && !text.includes(`**${id}**`))
          problems.push(`${f.file} ${c.id}: cites ${id}, which the slice does not define`);
    }
  }
}

// ---------- changes ----------
const base = process.argv.includes('--base')
  ? process.argv[process.argv.indexOf('--base') + 1]
  : null;
if (base) {
  const git = (...args) => execFileSync('git', args, { cwd: root }).toString();
  const changed = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  const messages = git('log', '--format=%B', `${base}..HEAD`);
  const waived = (key) => new RegExp(`^${key}:\\s*\\S`, 'mi').test(messages);
  const map = JSON.parse(readFileSync(join(root, 'tools/spec/slices.json'), 'utf8'));
  // A source may belong to several slices; changing it needs any one of them to change.
  // A source ending in "/" covers every file below it.
  const covers = (source, f) => (source.endsWith('/') ? f.startsWith(source) : f === source);
  const slicesOf = (f) =>
    Object.entries(map)
      .filter(([slice, sources]) => !slice.startsWith('$') && sources.some((s) => covers(s, f)))
      .map(([slice]) => slice);
  if (!waived('Spec-unaffected'))
    for (const f of changed) {
      const owners = slicesOf(f);
      if (
        owners.length &&
        !owners.some((s) => changed.some((c) => c.startsWith(`docs/spec/${s}/`)))
      )
        problems.push(
          `${f} changed but none of ${owners.map((s) => `docs/spec/${s}/`).join(', ')} did. ` +
            `Update the specification and its fixtures, or add a "Spec-unaffected: <reason>" ` +
            `line to a commit message.`,
        );
    }
  const code = changed.filter(
    (f) =>
      /^(client|mock|service|helper|launcher|contracts|synth)\//.test(f) &&
      !/(\.test\.|\/tests\/|test_)/.test(f),
  );
  if (code.length && !changed.some((f) => f.endsWith('.md')) && !waived('Docs-unaffected'))
    problems.push(
      `Product code changed (${code.slice(0, 3).join(', ')}${code.length > 3 ? ', …' : ''}) but no documentation did. ` +
        `Update the docs it affects, or add a "Docs-unaffected: <reason>" line to a commit message.`,
    );
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(
  `spec OK (${slices().length} slice, ${caseCount} fixture cases${base ? `, changes since ${base}` : ''})`,
);
