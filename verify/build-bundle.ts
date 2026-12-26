/**
 * Writes the bundle the verification environment's interpreters load (decision record
 * 0008): our Python sources with the resources beside them, SYNTHETIC trips (the demo
 * trips asked for, and the filter bench's own small trip), and any extra files for the
 * user data folder.
 *
 *   pnpm --filter @embarjo/verify bundle [--trips 0:2] [--user-file path]...
 *
 * `--trips` lists demo trip numbers, each optionally cut to a number of hours
 * (`0:2,1:6`). Short trips keep a tour quick on slow devices and within an iPad's memory.
 */
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_TRIPS, generateTrip } from '@embarjo/synth';
import { CASES_FOLDER, casesTrip } from './src/bench/casesTrip';
import type { Manifest } from './src/protocol';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(here, 'public/bundle');
const args = process.argv.slice(2);
const values = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]!] : []));

function walk(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name !== '__pycache__')
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Packages are importable from the code root; resources keep their place in the repository,
// which is where the service looks for them.
const code: Record<string, string> = {};
for (const pkg of ['service/src/embarjo_service', 'helper/src/embarjo_helper'])
  for (const file of walk(join(root, pkg)))
    if (file.endsWith('.py') || file.endsWith('.typed'))
      code[relative(join(root, pkg, '..'), file).replaceAll('\\', '/')] = readFileSync(
        file,
        'utf8',
      );
for (const res of ['contracts/reference', 'helper/examples'])
  for (const file of walk(join(root, res)))
    code[relative(root, file).replaceAll('\\', '/')] = readFileSync(file, 'utf8');
writeFileSync(join(out, 'code.json'), JSON.stringify(code));

const tripRoot = '/data/trips';
const trips: Record<string, string> = {};
for (const item of (values('--trips')[0] ?? '0:2').split(',')) {
  const [index, hours] = item.split(':').map(Number);
  const base = DEMO_TRIPS[index!];
  if (!base) throw new Error(`no demo trip ${index}`);
  const spec = hours ? { ...base, durationSeconds: Math.round(hours * 3600) } : base;
  const { files, truth } = generateTrip(spec);
  for (const file of files) trips[`${tripRoot}/${spec.folder}/${file.name}`] = file.text;
  trips[`${tripRoot}/${spec.folder}/ground-truth.json`] = JSON.stringify(truth, null, 2);
}
// The filter bench's own trip, made for the awkward cases of filtering (SYNTHETIC).
for (const file of casesTrip()) trips[`${tripRoot}/${CASES_FOLDER}/${file.name}`] = file.text;
writeFileSync(join(out, 'trips.json'), JSON.stringify(trips));

const userFiles = values('--user-file').map((path) => {
  copyFileSync(path, join(out, basename(path)));
  return basename(path);
});

const lock = JSON.parse(readFileSync(join(root, 'tools/pyodide/lock.json'), 'utf8')) as {
  version: string;
  packages: Manifest['packages'];
};
const manifest: Manifest = {
  code: 'code.json',
  trips: 'trips.json',
  tripRoot,
  userFiles,
  packages: lock.packages,
  pyodideVersion: lock.version,
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(
  `bundle: ${Object.keys(code).length} code files, ${Object.keys(trips).length} trip files (SYNTHETIC), ${userFiles.length} user files`,
);
