/**
 * Vendors Pyodide for the verification environment (decision record 0008, NFR-12): downloads
 * the interpreter and exactly the packages the two interpreters load, and checks every
 * file against the SHA-256 recorded in tools/pyodide/lock.json. Nothing is fetched from a
 * CDN when the page runs.
 *
 *   node tools/pyodide/fetch.mjs [--out verify/public/pyodide]   download and verify
 *   node tools/pyodide/fetch.mjs --update                        rewrite the lock (review the diff)
 *
 * The files are not committed: they are about 45 MB and the lock pins them.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lockPath = join(here, 'lock.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const args = process.argv.slice(2);
const update = args.includes('--update');
const outFlag = args.indexOf('--out');
const out = outFlag >= 0 ? args[outFlag + 1] : join(here, '../../verify/public/pyodide');
const base = `https://cdn.jsdelivr.net/pyodide/v${lock.version}/full/`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function download(name) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(base + name);
      if (!res.ok) throw new Error(`${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt === 4) throw new Error(`download of ${name} failed: ${e.message}`, { cause: e });
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** A file from the output folder when it is already there and matches, else downloaded. */
async function get(name, expected) {
  const path = join(out, name);
  if (expected && existsSync(path) && sha256(readFileSync(path)) === expected) return null;
  const bytes = await download(name);
  const actual = sha256(bytes);
  if (expected && actual !== expected)
    throw new Error(`${name}: SHA-256 is ${actual}, the lock says ${expected}`);
  writeFileSync(path, bytes);
  return actual;
}

mkdirSync(out, { recursive: true });
const files = update ? {} : lock.files;
for (const name of lock.core) {
  const hash = await get(name, files[name]);
  if (update) files[name] = hash;
}
// The packages the interpreters ask for, with everything those depend on.
const index = JSON.parse(readFileSync(join(out, 'pyodide-lock.json'), 'utf8')).packages;
const key = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');
const byKey = new Map(Object.entries(index).map(([k, v]) => [key(k), v]));
const wanted = new Map();
const todo = [...new Set(Object.values(lock.packages).flat())];
while (todo.length) {
  const name = key(todo.pop());
  if (wanted.has(name)) continue;
  const pkg = byKey.get(name);
  if (!pkg) throw new Error(`Pyodide ${lock.version} has no package ${name}`);
  wanted.set(name, pkg);
  todo.push(...pkg.depends);
}
for (const pkg of [...wanted.values()].sort((a, b) => a.file_name.localeCompare(b.file_name))) {
  // Pyodide's own index is itself pinned above, so its hash for a package is trusted.
  if (update) files[pkg.file_name] = pkg.sha256;
  else if (files[pkg.file_name] !== pkg.sha256)
    throw new Error(`${pkg.file_name}: not in the lock, or its hash differs; run --update`);
  await get(pkg.file_name, pkg.sha256);
}
if (update) {
  lock.files = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}
console.log(`Pyodide ${lock.version}: ${Object.keys(files).length} files verified in ${out}`);
