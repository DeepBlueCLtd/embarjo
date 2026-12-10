#!/usr/bin/env -S npx tsx
/**
 * Write synthetic trips to disk for Python tests and manual use:
 *   pnpm --filter @embarjo/synth generate <out-dir> [trip-index|all] [--hours N]
 * Each trip folder gets its CSV files and ground-truth.json. All data is SYNTHETIC.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_TRIPS, generateTrip } from './index';

const [out = 'tmp-synth', which = 'all', ...rest] = process.argv.slice(2);
const hoursFlag = rest.indexOf('--hours');
const hours = hoursFlag >= 0 ? Number(rest[hoursFlag + 1]) : undefined;
const specs = which === 'all' ? DEMO_TRIPS : [DEMO_TRIPS[Number(which)]!];
for (const base of specs) {
  const spec = hours ? { ...base, durationSeconds: Math.round(hours * 3600) } : base;
  const { files, truth } = generateTrip(spec);
  const dir = join(out, spec.folder);
  mkdirSync(dir, { recursive: true });
  for (const file of files) writeFileSync(join(dir, file.name), file.text);
  writeFileSync(join(dir, 'ground-truth.json'), JSON.stringify(truth, null, 2));
  console.log(`${dir}: ${files.length} files`);
}
