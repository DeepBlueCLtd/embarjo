/**
 * The Datasets browser (FR-13): what it lists for each imported trip, how each build
 * state reads, and the loaded list that decides what a context is offered. The catalogue
 * is put straight into the client's session, so no backend is involved. All names are
 * SYNTHETIC.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProperties } from '@embarjo/contracts';
import { initialView, loadedDatasets, useStore } from '../state/store';
import { DatasetsBrowser } from './DatasetsBrowser';
import { Rail } from './Rail';
import { useUi } from './ui';

const HASH = '9f2c4e1ab7d05c3388aa61f0e4b2d7c9515e0f6a2b3c4d5e6f708192a3b4c5d6';

const trip = (
  id: string,
  day: number,
  over: Partial<DatasetProperties> = {},
): DatasetProperties => ({
  id,
  label: `Synthetic ${id}`,
  source_folder: `D:\\trips\\${id}`,
  sources_present: true,
  files: [
    { pack: 'pack1', files: [{ name: 'PACK1_0001.csv', hash: 'a', rows: 3600 }] },
    {
      pack: 'pack2',
      files: [
        { name: 'PACK2_0001.csv', hash: 'b', rows: 1800 },
        { name: 'PACK2_0002.csv', hash: 'c', rows: 1700 },
      ],
    },
  ] as DatasetProperties['files'],
  quarantined: [{ file: 'PACK2_0002.csv', line: 7, reason: 'time "x" is not a UTC timestamp' }],
  dropped_repeats: [],
  time_start: `2026-03-${String(day).padStart(2, '0')}T06:00:00Z`,
  time_end: `2026-03-${String(day).padStart(2, '0')}T08:00:00Z`,
  packs: [
    {
      id: 'pack1',
      time_start: `2026-03-${String(day).padStart(2, '0')}T06:00:00Z`,
      time_end: `2026-03-${String(day).padStart(2, '0')}T07:00:00Z`,
      rows: 3600,
    },
    {
      id: 'pack2',
      time_start: `2026-03-${String(day).padStart(2, '0')}T06:30:00Z`,
      time_end: `2026-03-${String(day).padStart(2, '0')}T08:00:00Z`,
      rows: 3500,
    },
  ],
  status: 'ready',
  stale: false,
  job: null,
  build_kind: null,
  pending_resolution: false,
  models: [{ name: 'front_detector', version: '1.2.0', code_hash: HASH, outcome: 'ok' }],
  variants: [],
  format_version: '3',
  climatology_version: 'synthetic-clim-1',
  mapping_version: 'map-7',
  size_bytes: 42_300_000,
  ...over,
});

/** One trip in each state the catalogue can report. */
const CATALOGUE = [
  trip('ready', 9),
  trip('partial', 8, { status: 'partial' }),
  trip('stale', 7, { stale: true }),
  trip('undecided', 6, { status: 'partial', pending_resolution: true }),
  trip('building', 5, { status: 'building', time_start: null, time_end: null, packs: [] }),
  trip('failed', 4, { status: 'failed', time_start: null, time_end: null, packs: [] }),
  trip('deleted', 3, { status: 'deleted_annotations_retained', size_bytes: 0 }),
  trip('moved', 2, { sources_present: false }),
];

/** As the browser orders them: newest first, then those with no rows built yet. */
const ORDER = ['ready', 'partial', 'stale', 'undecided', 'deleted', 'moved', 'building', 'failed'];

const row = (id: string) => screen.getByTestId(`db-row-${id}`);
const rowIds = () =>
  screen.getAllByTestId(/^db-row-/).map((r) => r.getAttribute('data-testid')!.slice(7));
const offered = (context = 'Context A') =>
  [...screen.getByLabelText<HTMLSelectElement>(`${context} dataset`).options]
    .map((o) => o.textContent)
    .slice(1);

beforeEach(() => {
  useStore.setState({ view: initialView(), prefs: { theme: 'dark', timeZone: 'UTC' } });
  useStore.getState().setSession((s) => ({
    ...s,
    datasets: CATALOGUE.map((p) => ({ type: 'Feature', id: p.id, geometry: null, properties: p })),
  }));
  useUi.setState({ page: 'datasets' });
});

afterEach(cleanup);

describe('Datasets browser [FR-13]', () => {
  it('lists every imported trip with its label, folder, state, span, packs and disk use [FR-13]', () => {
    render(<DatasetsBrowser />);
    expect(rowIds()).toEqual(ORDER);
    const cells = [...row('ready').querySelectorAll('td')].map((c) => c.textContent);
    expect(cells.slice(0, 6)).toEqual([
      'Synthetic readyD:\\trips\\ready',
      'Not loadedCurrent',
      '2026-03-09 06:00:00',
      '2.0 h',
      '2',
      '42.3 MB',
    ]);
    expect(screen.getByText(/8 in the datasets folder · 0 loaded · 1 stale/)).toBeTruthy();
  });

  it('gives each build state its own words, and lets only a built trip be loaded [FR-13]', () => {
    render(<DatasetsBrowser />);
    const state = (id: string) =>
      [...row(id).querySelectorAll('.db-state')].slice(1).map((s) => s.textContent);
    expect(Object.fromEntries(CATALOGUE.map((d) => [d.id, state(d.id)]))).toEqual({
      ready: ['Current'],
      partial: ['Partial'],
      stale: ['Stale'],
      undecided: ['Keep or discard?'],
      building: ['Building'],
      failed: ['Failed'],
      deleted: ['Deleted, annotations kept'],
      moved: ['Current', 'Sources missing'],
    });
    const canLoad = (id: string) =>
      !within(row(id)).getByRole<HTMLButtonElement>('button', { name: 'Load' }).disabled;
    expect(CATALOGUE.filter((d) => canLoad(d.id)).map((d) => d.id)).toEqual([
      'ready',
      'partial',
      'stale',
      'undecided',
      'moved',
    ]);
    // A trip with no rows built has no span to show.
    expect(row('building').querySelectorAll('td')[2]!.textContent).toBe('—');
  });

  it('shows the packs, files, models with version and code hash, and reference versions of the chosen trip [FR-13]', () => {
    render(<DatasetsBrowser />);
    fireEvent.click(row('partial'));
    const detail = screen.getByLabelText('Synthetic partial details').textContent!;
    expect(detail).toContain('pack1: 3,600 rows, 60 min');
    expect(detail).toContain('pack2: 3,500 rows, 90 min');
    expect(detail).toContain('pack1 1 · pack2 2');
    expect(detail).toContain('1 quarantined · 0 repeats dropped');
    expect(detail).toContain('format 3 · mapping map-7 · climatology synthetic-clim-1');
    expect(detail).toContain(`front_detector 1.2.0 (code ${HASH.slice(0, 12)})`);
    expect(detail).toContain('D:\\trips\\partial');
    expect(detail).toContain('42.3 MB');
  });

  it('narrows the list by state, by loaded or not, and by label or folder [FR-13]', () => {
    render(<DatasetsBrowser />);
    const show = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    show('Stale');
    expect(rowIds()).toEqual(['stale']);
    show('Needs attention');
    expect(rowIds()).toEqual(['partial', 'stale', 'undecided', 'moved', 'failed']);
    show('All');
    fireEvent.change(screen.getByLabelText('Search datasets'), { target: { value: 'TRIPS\\MOV' } });
    expect(rowIds()).toEqual(['moved']);
    fireEvent.change(screen.getByLabelText('Search datasets'), { target: { value: 'nothing' } });
    expect(screen.getByText('No dataset matches.')).toBeTruthy();
  });

  it('offers a context only the loaded datasets, and keeps the loaded list in the view [FR-13]', () => {
    render(
      <>
        <DatasetsBrowser />
        <Rail />
      </>,
    );
    expect(offered()).toEqual([]);
    const load = (id: string) =>
      fireEvent.click(within(row(id)).getByRole('button', { name: 'Load' }));
    load('stale');
    // The first dataset loaded goes into the first context; a stale one says so there.
    expect(offered()).toEqual(['Synthetic stale (stale)']);
    expect(useStore.getState().view.contexts[0]!.dataset).toBe('stale');
    load('ready');
    expect(offered()).toEqual(['Synthetic ready', 'Synthetic stale (stale)']);
    expect(useStore.getState().view.loaded).toEqual(['stale', 'ready']);
    expect(loadedDatasets(useStore.getState().view)).toEqual(['stale', 'ready']);

    // A dataset a context shows cannot be unloaded; one that no context shows can.
    expect(
      within(row('stale')).getByRole<HTMLButtonElement>('button', { name: 'In A' }).disabled,
    ).toBe(true);
    fireEvent.click(within(row('ready')).getByRole('button', { name: 'Unload' }));
    expect(offered()).toEqual(['Synthetic stale (stale)']);
    expect(useStore.getState().view.loaded).toEqual(['stale']);

    // Loaded and Not loaded are filters of the same list.
    fireEvent.click(screen.getByRole('button', { name: 'Loaded' }));
    expect(rowIds()).toEqual(['stale']);
  });

  it('shows one dataset in each of several contexts at once [FR-13]', () => {
    act(() => useStore.getState().setView((v) => ({ ...v, loaded: ['ready', 'partial'] })));
    render(<Rail />);
    fireEvent.click(screen.getByRole('button', { name: '+ Context' }));
    fireEvent.change(screen.getByLabelText('Context A dataset'), { target: { value: 'ready' } });
    fireEvent.change(screen.getByLabelText('Context B dataset'), { target: { value: 'partial' } });
    expect(useStore.getState().view.contexts.map((c) => c.dataset)).toEqual(['ready', 'partial']);
    expect(offered('Context B')).toEqual(['Synthetic ready', 'Synthetic partial']);
  });
});
