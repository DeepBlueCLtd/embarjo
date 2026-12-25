import { beforeEach, describe, expect, it } from 'vitest';
import type { JobInfo } from '@embarjo/contracts';
import { execute, setTransport, startedJobs } from '../api/api';
import { useStore } from '../state/store';
import { reportEndedJobs } from './sync';

const job = (over: Partial<JobInfo>): JobInfo => ({
  jobID: 'job-1',
  processID: 'dataset-rebuild',
  status: 'running',
  progress: 0,
  message: 'starting',
  created: '2026-03-02T06:00:00Z',
  started: '2026-03-02T06:00:00Z',
  finished: null,
  dataset: 'ds-1',
  ...over,
});

/** A backend that accepts one job and then reports it as `ends`. */
function backend(ends: Partial<JobInfo>): void {
  setTransport((req) =>
    Promise.resolve(
      req.method === 'POST'
        ? new Response(JSON.stringify(job({})), { status: 201 })
        : new Response(JSON.stringify(job(ends)), { status: 200 }),
    ),
  );
}

describe('[FR-19] [FR-50] a job that fails without changing its dataset is still reported', () => {
  beforeEach(() => {
    startedJobs.clear();
    useStore.getState().setSession((s) => ({ ...s, attention: [] }));
  });

  it('adds an attention item that carries the reason the service gave', async () => {
    const reason = 'model front_detector changed since registration; re-register or revert';
    backend({ status: 'failed', message: reason });
    await execute('dataset-rebuild', { dataset: 'ds-1' });
    await reportEndedJobs();
    const { attention } = useStore.getState().session;
    expect(attention).toHaveLength(1);
    expect(attention[0]).toMatchObject({ kind: 'failed', dataset: 'ds-1' });
    expect(attention[0]!.message).toBe(`Rebuild failed: ${reason}`);
    // Reported once: the job is no longer followed.
    await reportEndedJobs();
    expect(useStore.getState().session.attention).toHaveLength(1);
  });

  it('keeps following a running job and says nothing when it succeeds', async () => {
    backend({ status: 'running' });
    await execute('dataset-rebuild', { dataset: 'ds-1' });
    await reportEndedJobs();
    expect(startedJobs.size).toBe(1);
    backend({ status: 'successful' });
    await reportEndedJobs();
    expect(startedJobs.size).toBe(0);
    expect(useStore.getState().session.attention).toEqual([]);
  });
});
