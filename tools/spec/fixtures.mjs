// Loads the language-neutral conformance fixtures of the system specification
// (docs/spec/) and checks their structure against docs/spec/fixture.schema.json's rules.
// Used by the conformance runners and by tools/check-spec.mjs.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../..', import.meta.url));
export const specDir = join(root, 'docs/spec');

const ID = /^[A-Z]{2,3}-\d{2}$/;
const STATUS = new Set(['required', 'incidental', 'open']);
const CASE_KEYS = new Set(['id', 'rules', 'status', 'title', 'note', 'given', 'expect']);

/** Slices: folders of docs/spec that hold a fixtures/ folder. */
export function slices() {
  return readdirSync(specDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(specDir, d.name, 'fixtures')))
    .map((d) => d.name);
}

/** Every fixture file of a slice, parsed, keyed by operation. */
export function loadFixtures(slice) {
  const dir = join(specDir, slice, 'fixtures');
  const out = new Map();
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()) {
    const file = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    out.set(file.operation, { ...file, file: `docs/spec/${slice}/fixtures/${name}` });
  }
  return out;
}

/** Structural problems in a parsed fixture file, as messages. */
export function fixtureProblems(f) {
  const p = [];
  const where = f.file ?? f.operation;
  if (typeof f.operation !== 'string') p.push(`${where}: operation must be a string`);
  if (typeof f.description !== 'string') p.push(`${where}: description must be a string`);
  if (!Array.isArray(f.cases) || f.cases.length === 0)
    p.push(`${where}: cases must be a non-empty list`);
  const seen = new Set();
  for (const c of f.cases ?? []) {
    const at = `${where} ${c.id ?? '(no id)'}`;
    for (const k of Object.keys(c)) if (!CASE_KEYS.has(k)) p.push(`${at}: unexpected key "${k}"`);
    if (!ID.test(c.id ?? '')) p.push(`${at}: id must look like AB-01`);
    if (seen.has(c.id)) p.push(`${at}: duplicate id`);
    seen.add(c.id);
    if (!Array.isArray(c.rules) || c.rules.length === 0 || !c.rules.every((r) => ID.test(r)))
      p.push(`${at}: rules must be a non-empty list of rule IDs`);
    if (!STATUS.has(c.status)) p.push(`${at}: status must be required, incidental or open`);
    if (typeof c.title !== 'string') p.push(`${at}: title must be a string`);
    if (typeof c.given !== 'object' || c.given === null || Array.isArray(c.given))
      p.push(`${at}: given must be an object`);
    if (typeof c.expect !== 'object' || c.expect === null || Object.keys(c.expect).length !== 1)
      p.push(`${at}: expect must hold exactly one key`);
  }
  return p;
}
