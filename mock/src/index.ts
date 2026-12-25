/**
 * The mock backend (AR-09, C-14): the whole API contract over SYNTHETIC demo trips, in
 * the browser or in Node. Public entry point; nothing else in this package is imported by
 * other packages.
 */
import type { Transport } from '@embarjo/contracts';
import { ORIGIN } from '@embarjo/contracts';
import type { TripSpec } from '@embarjo/synth';
import { MockCore, type JobRecord, type MockOptions } from './core';
import { Router } from './http';
import { JobEngine } from './jobs';
import { IndexedDbStore, MemoryStore, type KeyValueStore } from './kv';
import { registerCatalogue } from './routes/catalogue';
import { registerCommon } from './routes/common';
import { registerObservations } from './routes/observations';
import { registerProcesses } from './routes/processes';
import { registerReference } from './routes/reference';
import { registerVerification } from './routes/verification';
import { traceHttp, traceJobs } from './trace';

export { IndexedDbStore, MemoryStore };
export type { KeyValueStore, MockOptions, JobRecord };

export interface MockBackend {
  /** For the analyst client: requests are treated as coming from the app's own page. */
  transport: Transport;
  /** For the mock command line (D-13) and contract tests: requests carry no Origin. */
  cliTransport: Transport;
  /** Raw handler: the request is taken exactly as given (guard tests). */
  handle: Transport;
  /** Resolves when no build is running or queued. */
  idle(): Promise<void>;
  /** Clear all visitor state and start again (D-12 "reset demo"). */
  reset(): Promise<void>;
  /** Mock-only instrumentation for the stakeholder view (D-13); not part of the contract. */
  instrumentation: {
    onEvent(listener: (e: { type: string; job?: JobRecord; stage?: string }) => void): () => void;
    setStageHook(hook: ((stage: string, job: JobRecord) => Promise<void>) | null): void;
    addTrip(spec: TripSpec): string;
    /** A trip folder with explicit files; returns its path. */
    addTripFiles(folder: string, files: { name: string; text: string }[]): string;
    removeSourceFile(folder: string, name: string): void;
    /** FR-07: a source file is still there but its content has changed. */
    changeSourceFile(folder: string, name: string): void;
    setFreeDisk(bytes: number): void;
  };
}

/** Folders of the demo trips, as the mock's file system shows them. */
export function demoFolders(mock: MockBackend): Promise<string[]> {
  return mock
    .cliTransport(
      new Request(`${ORIGIN}/processes/fs-list/execution`, {
        method: 'POST',
        body: JSON.stringify({ inputs: { path: '/data/demo-trips' } }),
      }),
    )
    .then((r) => r.json() as Promise<{ entries: { path: string }[] }>)
    .then((j) => j.entries.map((e) => e.path));
}

export async function createMock(opts: Partial<MockOptions> = {}): Promise<MockBackend> {
  const options: MockOptions = { store: opts.store ?? new MemoryStore(), seedDemo: true, ...opts };
  const core = new MockCore(options);
  await core.load();
  const jobs = new JobEngine(core);
  const router = new Router();
  registerReference(router, core);
  registerCatalogue(router, core, jobs);
  registerObservations(router, core);
  registerProcesses(router, core, jobs);
  registerCommon(router, core);
  if (options.verification) registerVerification(router, core);
  traceJobs(core);
  await jobs.recover();

  const handle: Transport = (req) => traceHttp(core.trace, req, (r) => router.handle(r));
  const withHeader = (req: Request): Request => {
    const headers = new Headers(req.headers);
    if (!headers.has('origin')) headers.set('x-mock-origin', ORIGIN);
    return new Request(req, { headers });
  };
  const mock: MockBackend = {
    transport: (req) => handle(withHeader(req)),
    cliTransport: handle,
    handle,
    idle: () => jobs.idle(),
    reset: async () => {
      await options.store.clear();
      await core.load();
      if (options.seedDemo) await seed(core, mock);
    },
    instrumentation: {
      onEvent(listener) {
        core.listeners.add(listener);
        return () => core.listeners.delete(listener);
      },
      setStageHook(hook) {
        core.stageHook = hook;
      },
      addTrip: (spec) => core.vfs.addTrip(spec),
      addTripFiles: (folder, files) => core.vfs.addFiles(folder, files),
      removeSourceFile: (folder, name) => core.vfs.removeFile(folder, name),
      changeSourceFile: (folder, name) => core.vfs.changeFile(folder, name),
      setFreeDisk: (bytes) => {
        core.freeDiskBytes = bytes;
      },
    },
  };
  if (options.seedDemo && !core.state.seeded) await seed(core, mock);
  return mock;
}

/**
 * D-12: demo datasets, annotations and a cold-start variant are produced through the
 * mock's own import and model paths, never written directly.
 */
async function seed(core: MockCore, mock: MockBackend): Promise<void> {
  const post = (process: string, inputs: unknown) =>
    mock.transport(
      new Request(`${ORIGIN}/processes/${process}/execution`, {
        method: 'POST',
        body: JSON.stringify({ inputs }),
      }),
    );
  for (const folder of core.vfs.tripFolders()) {
    const label = core.vfs.files(folder).length ? labelFor(core, folder) : folder;
    await post('trip-import', { folder, label });
  }
  await mock.idle();
  const first = Object.values(core.state.datasets).find((d) => d.status === 'ready');
  if (first?.time_start && first.time_end) {
    const start = Date.parse(first.time_start) / 1000 + 3600;
    const end = Math.min(start + 3 * 3600, Date.parse(first.time_end) / 1000);
    const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
    await post('cold-start-run', {
      dataset: first.id,
      start_time: iso(start),
      window: [iso(start), iso(end)],
      label: 'Cold start +1 h (demo)',
    });
    await mock.idle();
  }
  core.state.seeded = true;
  await core.save();
}

function labelFor(core: MockCore, folder: string): string {
  const spec = core.vfs.spec(folder);
  return spec?.label ?? folder.split('/').pop()!;
}
