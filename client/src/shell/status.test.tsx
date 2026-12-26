/**
 * The status footer and the status panel it opens. The footer is fed by the catalogue
 * the client follows; here a stand-in transport plays the backend's answers, one
 * catalogue after another, so each attention state is reached the way it is in use. All
 * names are SYNTHETIC.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProperties, JobInfo, SystemStatus } from '@embarjo/contracts';
import { setTransport } from '../api/api';
import { refreshCatalogue, refreshStatus } from '../app/sync';
import { initialView, newContext, useStore } from '../state/store';
import { APP_VERSION, StatusFooter, footerText } from './StatusFooter';
import { StatusPanel } from './StatusPanel';
import { useUi } from './ui';

const T0 = Date.parse('2026-03-02T06:00:00Z') / 1000;

const trip = (id: string, over: Partial<DatasetProperties> = {}) =>
  ({
    id,
    label: `Synthetic trip ${id}`,
    status: 'ready',
    stale: false,
    job: null,
    pending_resolution: false,
    time_start: '2026-03-02T06:00:00Z',
    time_end: '2026-03-02T12:00:00Z',
    models: [],
    files: [],
    dropped_repeats: [],
    quarantined: [],
    ...over,
  }) as unknown as DatasetProperties;

const job = (jobID: string, over: Partial<JobInfo> = {}): JobInfo => ({
  jobID,
  processID: 'trip-import',
  status: 'accepted',
  progress: 0,
  message: 'waiting',
  created: '2026-03-02T06:00:00Z',
  started: null,
  finished: null,
  dataset: 'ds-1',
  ...over,
});

let catalogue: DatasetProperties[] = [];
let status: SystemStatus | null = null;
let sent: { method: string; path: string; body: unknown }[] = [];

const json = (body: unknown, code = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: code,
      headers: { 'content-type': 'application/json' },
    }),
  );

/** The catalogue as the backend now has it; the client reads it as it does on its timer. */
async function backendNow(datasets: DatasetProperties[]): Promise<void> {
  catalogue = datasets;
  await act(async () => {
    await refreshCatalogue();
  });
}

const footer = () => screen.getByRole('status');
const flagged = () => footer().classList.contains('attention');

beforeEach(async () => {
  sent = [];
  status = null;
  setTransport(async (req) => {
    const path = new URL(req.url).pathname;
    const body = req.method === 'GET' ? null : await req.json().catch(() => null);
    sent.push({ method: req.method, path, body });
    if (path === '/collections/datasets/items')
      return json({
        type: 'FeatureCollection',
        features: catalogue.map((p) => ({
          type: 'Feature',
          id: p.id,
          geometry: null,
          properties: p,
        })),
      });
    if (path === '/processes/system-status/execution')
      return status ? json(status) : json({ code: 'unavailable', description: 'down' }, 503);
    if (path.startsWith('/jobs/')) return json(job(path.slice(6), { status: 'dismissed' }));
    return json({ properties: {} });
  });
  useStore.setState({ view: initialView(), prefs: { theme: 'dark', timeZone: 'UTC' } });
  useStore.getState().setSession((s) => ({
    ...s,
    datasets: [],
    attention: [],
    status: null,
    serverUp: true,
    preset: null,
  }));
  useUi.setState({ statusOpen: false, summaryFor: null, focusAttention: null });
  // The first catalogue the client sees is where it starts from: nothing in it is news.
  await backendNow([]);
});

afterEach(cleanup);

describe('status footer [FR-50]', () => {
  it('always shows the version, dataset, window, context, preset and time zone', () => {
    render(<StatusFooter />);
    expect(footer().textContent).toContain(`UUV Display Retrofit ${APP_VERSION}`);
    for (const blank of [
      'Dataset: —',
      'Window: —',
      'Context: Context A',
      'Preset: —',
      'Times: UTC',
    ])
      expect(footer().textContent).toContain(blank);

    act(() => {
      useStore.getState().setSession((s) => ({
        ...s,
        preset: 'Synthetic preset',
        datasets: [{ type: 'Feature', id: 'ds-1', geometry: null, properties: trip('ds-1') }],
      }));
      useStore.getState().setView((v) => ({
        ...v,
        contexts: [{ ...newContext(0), id: 'ctx-a', dataset: 'ds-1', window: [T0, T0 + 3600] }],
      }));
      useStore.getState().setPrefs({ timeZone: 'local' });
    });
    const text = footer().textContent!;
    expect(text).toContain('Dataset: Synthetic trip ds-1');
    expect(text).toContain('Context: Context A');
    expect(text).toContain('Preset: Synthetic preset');
    expect(text).toContain('Times: local');
    act(() => useStore.getState().setPrefs({ timeZone: 'UTC' }));
    expect(footer().textContent).toContain('Window: 2026-03-02 06:00:00 – 2026-03-02 07:00:00');
    // The same line is written under a saved image.
    expect(footerText()).toContain('Window: 2026-03-02 06:00:00 – 2026-03-02 07:00:00');
    expect(footerText()).toContain('Times: UTC');
  });

  it('is plain while nothing needs attention, including while a build is only running', async () => {
    render(<StatusFooter />);
    expect(flagged()).toBe(false);
    await backendNow([trip('ds-1', { status: 'building', job: 'job-1' })]);
    expect(flagged()).toBe(false);
  });

  it('changes for a new dataset that has become ready', async () => {
    render(<StatusFooter />);
    await backendNow([trip('ds-1', { status: 'building', job: 'job-1' })]);
    await backendNow([trip('ds-1')]);
    expect(flagged()).toBe(true);
    expect(within(footer()).getByText('New dataset ready: Synthetic trip ds-1').className).toMatch(
      /ready/,
    );
    // Seeing it again on the next look at the catalogue does not raise it twice.
    await backendNow([trip('ds-1')]);
    expect(useStore.getState().session.attention).toHaveLength(1);
  });

  it('changes for a failed import', async () => {
    render(<StatusFooter />);
    await backendNow([trip('ds-2', { status: 'building', job: 'job-2' })]);
    await backendNow([trip('ds-2', { status: 'failed' })]);
    expect(flagged()).toBe(true);
    expect(within(footer()).getByText('Import failed: Synthetic trip ds-2').className).toMatch(
      /failed/,
    );
  });

  it('changes for a build that awaits keep or discard, until it is resolved', async () => {
    render(<StatusFooter />);
    await backendNow([trip('ds-3', { status: 'building', job: 'job-3' })]);
    await backendNow([trip('ds-3', { status: 'partial', pending_resolution: true })]);
    expect(flagged()).toBe(true);
    const alert = within(footer()).getByText('Build of Synthetic trip ds-3 awaits keep or discard');
    expect(alert.className).toMatch(/pending/);
    // It is not also announced as ready while the choice is open.
    expect(useStore.getState().session.attention.map((a) => a.kind)).toEqual(['pending']);
    await backendNow([trip('ds-3', { status: 'partial', pending_resolution: false })]);
    expect(flagged()).toBe(false);
  });

  it('changes when the server stops answering, and back when it answers again', async () => {
    render(<StatusFooter />);
    await act(refreshStatus);
    expect(flagged()).toBe(true);
    expect(footer().textContent).toContain('Server not responding');
    status = {
      server_up: true,
      running_job: null,
      queued_jobs: [],
      recent_model_failures: [],
      free_disk_bytes: 5e9,
      missing_paths: [],
    };
    await act(refreshStatus);
    expect(flagged()).toBe(false);
  });

  it('gives each attention state its own colour in the stylesheet', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../styles.css'),
      'utf8',
    );
    const rule = (selector: string) =>
      css
        .slice(css.indexOf(`${selector} {`))
        .split('}')[0]!
        .replace(/\s+/g, ' ');
    expect(rule('.status-footer.attention')).toMatch(/var\(--warn\)/);
    const colours = ['failed', 'pending', 'ready'].map(
      (k) => /background: (var\(--[a-z]+\))/.exec(rule(`.footer-alert.${k}`))?.[1],
    );
    expect(colours).toEqual(['var(--danger)', 'var(--warn)', 'var(--ok)']);
  });

  it('opens the status panel, at the dataset an alert is about', async () => {
    render(
      <>
        <StatusFooter />
        <StatusPanel />
      </>,
    );
    expect(screen.queryByTestId('status-panel')).toBeNull();
    fireEvent.click(screen.getByTitle('Open the status panel'));
    expect(screen.getByTestId('status-panel')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('status-panel')).toBeNull();

    await backendNow([trip('ds-1', { status: 'building', job: 'job-1' })]);
    await backendNow([trip('ds-1')]);
    fireEvent.click(within(footer()).getByText('New dataset ready: Synthetic trip ds-1'));
    expect(screen.getByTestId('import-summary').textContent).toContain(
      'Import summary: Synthetic trip ds-1',
    );
    // Dismissing the item returns the footer to normal.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(flagged()).toBe(false);
  });
});

describe('status panel [FR-51]', () => {
  const open = () => {
    useUi.setState({ statusOpen: true });
    render(<StatusPanel />);
    return screen.getByTestId('status-panel');
  };
  const section = (panel: HTMLElement, title: string) =>
    within(panel).getByRole('heading', { name: title }).parentElement!;

  it('shows the server, the running job with its progress, the queue, model failures and disk space', async () => {
    status = {
      server_up: true,
      running_job: job('job-1', {
        status: 'running',
        progress: 42,
        message: 'running models',
        dataset: 'ds-1',
      }),
      queued_jobs: [
        job('job-2', { processID: 'dataset-rebuild', dataset: 'ds-2' }),
        job('job-3', { dataset: 'ds-3' }),
      ],
      recent_model_failures: [
        {
          dataset: 'ds-1',
          model: 'synthetic_model',
          message: 'division by zero in row 12',
          time: '2026-03-02T06:10:00Z',
        },
      ],
      free_disk_bytes: 123_400_000_000,
      missing_paths: [
        { kind: 'script', path: 'models/synthetic_model.py', owner: 'synthetic_model 1.0.0' },
        { kind: 'trip_folder', path: 'trips/synthetic', owner: 'ds-9' },
      ],
    };
    await act(refreshStatus);
    const panel = open();

    const server = section(panel, 'Server');
    expect(server.textContent).toContain('Up');
    expect(server.textContent).toContain('Free disk: 123.4 GB');

    const running = panel.querySelector('.job')!;
    expect(running.textContent).toContain('trip-import · ds-1');
    expect(running.textContent).toContain('running models');
    expect(running.querySelector('progress')!.value).toBe(42);
    expect(running.querySelector('progress')!.max).toBe(100);

    const queue = within(panel).getByRole('heading', { name: 'Queue' }).nextElementSibling!;
    expect([...queue.querySelectorAll('li')].map((li) => li.textContent!.trim())).toEqual([
      'dataset-rebuild · ds-2 Cancel',
      'trip-import · ds-3 Cancel',
    ]);

    const failures = section(panel, 'Recent model failures');
    expect(failures.textContent).toContain(
      'synthetic_model on ds-1 at 2026-03-02 06:10:00: division by zero in row 12',
    );
    expect(failures.textContent).toContain('Model script models/synthetic_model.py');
    expect(failures.textContent).toContain('Trip folder trips/synthetic (ds-9)');

    // Cancel acts on the job it sits beside.
    fireEvent.click(within(queue as HTMLElement).getAllByRole('button', { name: 'Cancel' })[1]!);
    await waitFor(() =>
      expect(sent.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual(['/jobs/job-3']),
    );
    fireEvent.click(within(running as HTMLElement).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(sent.filter((r) => r.method === 'DELETE').map((r) => r.path)).toEqual([
        '/jobs/job-3',
        '/jobs/job-1',
      ]),
    );
  });

  it('says so when nothing is running, queued or failed, and when the server is down', async () => {
    status = {
      server_up: true,
      running_job: null,
      queued_jobs: [],
      recent_model_failures: [],
      free_disk_bytes: 2_000_000,
      missing_paths: [],
    };
    await act(refreshStatus);
    const panel = open();
    expect(panel.querySelector('.job')).toBeNull();
    expect(panel.textContent).toContain('Free disk: 2.0 MB');
    expect(
      within(panel).getByRole('heading', { name: 'Queue' }).nextElementSibling!.textContent,
    ).toBe('Empty');
    expect(section(panel, 'Recent model failures').textContent).toContain('None');
    expect(within(panel).queryByRole('heading', { name: 'Missing paths' })).toBeNull();
    expect(section(panel, 'Needs attention').textContent).toContain('Nothing.');

    status = null;
    await act(refreshStatus);
    expect(section(panel, 'Server').textContent).toContain('Not responding');
    // The last figures stay on show, marked as from a server that no longer answers.
    expect(section(panel, 'Server').querySelector('.bad')).toBeTruthy();
  });

  it('offers keep and discard for a build that awaits the choice, and sends the one chosen', async () => {
    await backendNow([trip('ds-3', { status: 'building', job: 'job-3' })]);
    await backendNow([trip('ds-3', { status: 'partial', pending_resolution: true })]);
    const panel = open();
    const item = within(section(panel, 'Needs attention')).getByText(
      'Build of Synthetic trip ds-3 awaits keep or discard',
    ).parentElement!;
    // The choice cannot be waved away.
    expect(within(item).queryByRole('button', { name: 'Dismiss' })).toBeNull();
    fireEvent.click(within(item).getByRole('button', { name: 'Discard' }));
    await waitFor(() =>
      expect(sent.find((r) => r.path === '/processes/build-resolve/execution')?.body).toMatchObject(
        {
          inputs: { dataset: 'ds-3', choice: 'discard' },
        },
      ),
    );
  });
});
