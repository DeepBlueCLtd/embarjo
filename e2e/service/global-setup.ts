/**
 * Before the journeys on the real service: build the client that the service serves, write
 * the three SYNTHETIC demo trips to disk, and import them once into a user data folder
 * that each test then starts from as a copy. The same starting point as the mock's demo
 * (three trips and one cold-start run), reached through the real service.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_TRIPS, generateTrip } from '@embarjo/synth';
import { demoUserData, dataRoot, execute, REPO, startService, WORK_ENV } from './harness';

export default async function globalSetup(): Promise<() => Promise<void>> {
  const work = mkdtempSync(join(tmpdir(), 'embarjo-e2e-'));
  process.env[WORK_ENV] = work;
  if (process.env.EMBARJO_E2E_SKIP_BUILD !== '1')
    execFileSync('pnpm', ['--filter', '@embarjo/client', 'build'], {
      cwd: REPO,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  for (const spec of DEMO_TRIPS) {
    const dir = join(dataRoot(), spec.folder);
    mkdirSync(dir, { recursive: true });
    for (const file of generateTrip(spec).files) writeFileSync(join(dir, file.name), file.text);
  }
  // A port below the workers' own, so a slow stop here cannot collide with a test.
  const service = await startService(demoUserData(), 8759);
  try {
    let first: { dataset?: string } | null = null;
    for (const spec of DEMO_TRIPS) {
      const job = await execute(service.origin, 'trip-import', {
        folder: join(dataRoot(), spec.folder),
        label: spec.label,
      });
      if (job.status !== 'successful')
        throw new Error(`demo import failed: ${JSON.stringify(job)}\n${service.output()}`);
      first ??= job as { dataset?: string };
    }
    const start = Date.parse(DEMO_TRIPS[0]!.start) / 1000 + 3600;
    const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
    const run = await execute(service.origin, 'cold-start-run', {
      dataset: first!.dataset,
      start_time: iso(start),
      window: [iso(start), iso(start + 3 * 3600)],
      label: 'Cold start +1 h (demo)',
    });
    if (run.status !== 'successful')
      throw new Error(`demo cold-start run failed: ${JSON.stringify(run)}`);
  } finally {
    await service.stop();
  }
  return async () => {
    rmSync(work, { recursive: true, force: true });
  };
}
