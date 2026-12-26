/**
 * What the browser keeps for the analyst: saved queries, data-of-interest records, the
 * last view, their own presets, and "export all". The tests use the real persistence
 * code on an in-memory IndexedDB, and the real controls; no backend is involved. All
 * names and values are SYNTHETIC.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProperties, Feature } from '@embarjo/contracts';
import { AskDialog } from '../shell/Ask';
import { SavedQueries } from '../shell/FilterBar';
import { PRESETS } from '../shell/presets';
import { PresetsDialog } from '../shell/PresetsDialog';
import { DataOfInterestSelect } from '../shell/TimeBar';
import { useUi } from '../shell/ui';
import type { FilterChip, View } from '../state/store';
import { initialView, newContext, useStore } from '../state/store';
import { DB_VERSION, dbClear, exportAll, importAll } from './db';
import {
  loadSaved,
  saveDataOfInterest,
  savePresetAs,
  saveQuery,
  useSavedPresets,
} from './presetsStore';
import { restoreSession, startSessionSaving } from './session';

const T0 = Date.parse('2026-03-02T06:00:00Z') / 1000;
const DATASET = 'ds-synthetic';

const dataset = {
  type: 'Feature',
  id: DATASET,
  geometry: null,
  properties: {
    id: DATASET,
    label: 'Synthetic trip',
    status: 'ready',
    time_start: '2026-03-02T06:00:00Z',
    time_end: '2026-03-02T12:00:00Z',
  },
} as unknown as Feature<DatasetProperties>;

const chip = (id: string, context: string, parameter: string, value: number): FilterChip => ({
  id,
  context,
  label: `${parameter} > ${value}`,
  expr: { op: '>', args: [{ property: parameter }, value] },
  enabled: true,
  source: 'builder',
});

const twoContexts = (): View => ({
  ...initialView(),
  contexts: [
    { ...newContext(0), id: 'ctx-a', dataset: DATASET, window: [T0, T0 + 3600] },
    { ...newContext(1), id: 'ctx-b', dataset: DATASET, window: [T0 + 7200, T0 + 9000] },
  ],
  filters: [
    chip('f1', 'ctx-a', 'temperature', 11.2),
    chip('f2', 'ctx-a', 'depth', 40),
    chip('f3', 'ctx-b', 'salinity', 35),
  ],
});

/** The app as it is when the page has just loaded: nothing in memory. */
function freshPage(): void {
  useStore.setState({
    view: initialView(),
    prefs: { theme: 'dark', timeZone: 'UTC' },
    past: [],
    future: [],
  });
  useStore.getState().setSession((s) => ({ ...s, datasets: [dataset], preset: null }));
  useSavedPresets.setState({ presets: [], queries: [], records: [] });
}

/** Stops the saving that `startSessionSaving` began, as closing the page does. */
let stopSaving: () => void = () => undefined;

function startSaving(): void {
  const subscribe = useStore.subscribe;
  useStore.subscribe = ((listener: Parameters<typeof subscribe>[0]) =>
    (stopSaving = subscribe(listener))) as typeof subscribe;
  try {
    startSessionSaving();
  } finally {
    useStore.subscribe = subscribe;
  }
}

/** Close the app and open it again in the same browser profile, as the app starts. */
async function reopen(): Promise<boolean> {
  await settle();
  stopSaving();
  freshPage();
  const restored = await restoreSession();
  startSaving();
  await loadSaved();
  return restored;
}

/** Long enough for the view to be written (it is saved half a second after a change). */
const settle = () => new Promise((r) => setTimeout(r, 700));

async function clearStores(): Promise<void> {
  for (const s of ['presets', 'savedQueries', 'dataOfInterest', 'kv'] as const) await dbClear(s);
  localStorage.clear();
}

beforeAll(() => {
  expect(indexedDB).toBeInstanceOf(IDBFactory);
});

beforeEach(async () => {
  stopSaving();
  await clearStores();
  freshPage();
  startSaving();
});

afterEach(async () => {
  cleanup();
  await settle();
});

async function answer(text: string): Promise<void> {
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

describe('saved queries [FR-59]', () => {
  it('saves one context’s filter under a name, and loads it into another context in place of that context’s filter', async () => {
    useStore.setState({ view: twoContexts() });
    render(
      <>
        <SavedQueries />
        <AskDialog />
      </>,
    );
    const select = screen.getByLabelText('Saved queries');
    fireEvent.change(select, { target: { value: '__save' } });
    await answer('Warm and deep');
    await waitFor(() => expect(useSavedPresets.getState().queries).toHaveLength(1));
    const saved = useSavedPresets.getState().queries[0]!;
    expect(saved.name).toBe('Warm and deep');
    // The whole filter of that context, and nothing of the other's.
    expect(saved.filters.map((f) => f.label)).toEqual(['temperature > 11.2', 'depth > 40']);
    expect(saved.filters.every((f) => !('context' in f))).toBe(true);

    fireEvent.change(select, { target: { value: `load|ctx-b|${saved.id}` } });
    const { filters } = useStore.getState().view;
    const of = (ctx: string) => filters.filter((f) => f.context === ctx);
    expect(of('ctx-b').map((f) => f.label)).toEqual(['temperature > 11.2', 'depth > 40']);
    expect(of('ctx-b').map((f) => f.expr)).toEqual(saved.filters.map((f) => f.expr));
    // The context it came from is untouched, and the two do not share chips.
    expect(of('ctx-a').map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(new Set(filters.map((f) => f.id)).size).toBe(4);
    // Loading is a step the analyst can undo.
    useStore.getState().undo();
    expect(
      useStore
        .getState()
        .view.filters.filter((f) => f.context === 'ctx-b')
        .map((f) => f.label),
    ).toEqual(['salinity > 35']);
  });

  it('offers the saved queries again when the app is opened later [FR-49]', async () => {
    useStore.setState({ view: twoContexts() });
    render(
      <>
        <SavedQueries />
        <AskDialog />
      </>,
    );
    fireEvent.change(screen.getByLabelText('Saved queries'), { target: { value: 'save|ctx-b' } });
    await answer('Salty');
    await waitFor(() => expect(useSavedPresets.getState().queries).toHaveLength(1));
    cleanup();

    await reopen();
    render(<SavedQueries />);
    expect(useSavedPresets.getState().queries.map((q) => q.name)).toEqual(['Salty']);
    expect(screen.getAllByRole('option', { name: 'Salty' }).length).toBeGreaterThan(0);
  });

  it('saves nothing when the analyst cancels the name', async () => {
    useStore.setState({ view: twoContexts() });
    render(
      <>
        <SavedQueries />
        <AskDialog />
      </>,
    );
    fireEvent.change(screen.getByLabelText('Saved queries'), { target: { value: '__save' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await settle();
    await loadSaved();
    expect(useSavedPresets.getState().queries).toEqual([]);
  });
});

describe('data-of-interest records [FR-60] [FR-30]', () => {
  const ctx = () => useStore.getState().view.contexts[0]!;
  const Control = () => {
    const c = useStore((s) => s.view.contexts[0]!);
    return (
      <>
        <DataOfInterestSelect ctx={c} />
        <AskDialog />
      </>
    );
  };

  it('saves a labelled window of a dataset and returns to it later, after the app has been closed', async () => {
    const window: [number, number] = [T0 + 600, T0 + 1500];
    useStore.setState({ view: { ...twoContexts(), filters: [] } });
    useStore.getState().setView((v) => ({
      ...v,
      contexts: v.contexts.map((c, i) => (i === 0 ? { ...c, window } : c)),
    }));
    render(<Control />);
    fireEvent.change(screen.getByLabelText('Data of interest'), { target: { value: '__save' } });
    await answer('Synthetic front');
    await waitFor(() => expect(useSavedPresets.getState().records).toHaveLength(1));
    expect(useSavedPresets.getState().records[0]).toMatchObject({
      label: 'Synthetic front',
      dataset: DATASET,
      window,
    });
    cleanup();

    await reopen();
    useStore.setState({ view: { ...twoContexts(), filters: [] } });
    expect(ctx().window).toEqual([T0, T0 + 3600]);
    render(<Control />);
    const record = useSavedPresets.getState().records[0]!;
    fireEvent.change(screen.getByLabelText('Data of interest'), { target: { value: record.id } });
    expect(ctx().window).toEqual(window);
  });

  it('offers a record only on the dataset it was saved from', async () => {
    useStore.setState({ view: { ...twoContexts(), filters: [] } });
    render(<Control />);
    fireEvent.change(screen.getByLabelText('Data of interest'), { target: { value: '__save' } });
    await answer('Synthetic eddy');
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'Synthetic eddy' })).toBeTruthy(),
    );
    useStore.getState().setView((v) => ({
      ...v,
      contexts: v.contexts.map((c, i) => (i === 0 ? { ...c, dataset: 'ds-other' } : c)),
    }));
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: 'Synthetic eddy' })).toBeNull(),
    );
  });
});

describe('session restore [FR-61]', () => {
  it('brings back the last view and preferences when the app is reopened in the same profile', async () => {
    const view: View = {
      ...twoContexts(),
      layout: { grid: { synthetic: true }, panels: { 'timeline-1': {} } },
      panelSettings: { 'timeline-1': { timeline: { params: ['temperature'] } } },
      loaded: [DATASET, 'ds-second'],
      replay: { position: 120, speed: 300, mode: 'upto' },
    };
    useStore.getState().setView(() => view);
    useStore.getState().setPrefs({ theme: 'light', timeZone: 'local' });

    expect(await reopen()).toBe(true);
    const now = useStore.getState();
    expect(now.view).toEqual(view);
    expect(now.view.loaded).toEqual([DATASET, 'ds-second']);
    expect(now.view.contexts.map((c) => c.window)).toEqual([
      [T0, T0 + 3600],
      [T0 + 7200, T0 + 9000],
    ]);
    expect(now.view.filters).toHaveLength(3);
    expect(now.prefs).toEqual({ theme: 'light', timeZone: 'local' });
    // The restored view is where the analyst starts: there is nothing to undo back to.
    expect(now.past).toEqual([]);
  });

  it('keeps the last view of several changes, not the first', async () => {
    useStore.getState().setView(() => twoContexts());
    useStore.getState().setView((v) => ({ ...v, filters: v.filters.slice(0, 1) }));
    await reopen();
    expect(useStore.getState().view.filters.map((f) => f.id)).toEqual(['f1']);
  });

  it('starts empty in a browser profile that has never held the app', async () => {
    expect(await reopen()).toBe(false);
    expect(useStore.getState().view.contexts).toHaveLength(1);
    expect(useStore.getState().view.contexts[0]!.dataset).toBeNull();
  });
});

describe('export all and import [FR-15] [FR-49] [FR-61]', () => {
  it('exports everything the browser holds except the last view, and an import brings it all back', async () => {
    useStore.getState().setView(() => twoContexts());
    useStore.getState().setPrefs({ theme: 'light', timeZone: 'local' });
    await savePresetAs('My synthetic setup');
    await saveQuery('Warm', 'ctx-a');
    await saveDataOfInterest({ label: 'Synthetic front', dataset: DATASET, window: [T0, T0 + 60] });
    localStorage.setItem('embarjo-tours', JSON.stringify(['app', 'timeline']));
    await settle();

    const bundle = await exportAll();
    expect(bundle).toMatchObject({ kind: 'embarjo-browser-data', version: DB_VERSION });
    expect(bundle.presets).toHaveLength(1);
    expect(bundle.savedQueries).toHaveLength(1);
    expect(bundle.dataOfInterest).toHaveLength(1);
    expect(bundle.prefs).toEqual({ theme: 'light', timeZone: 'local' });
    expect(bundle.tours).toEqual(['app', 'timeline']);
    // The export time is UTC.
    expect(bundle.exported).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    // Session restore is not part of it: the bundle has no place for the last view.
    expect(Object.keys(bundle).sort()).toEqual(
      [
        'dataOfInterest',
        'exported',
        'kind',
        'prefs',
        'presets',
        'savedQueries',
        'tours',
        'version',
      ].sort(),
    );

    // The file is JSON text; everything is lost; the import brings it back.
    const file = JSON.parse(JSON.stringify(bundle)) as typeof bundle;
    await settle();
    stopSaving();
    await clearStores();
    expect(await reopen()).toBe(false);
    expect(useSavedPresets.getState()).toMatchObject({ presets: [], queries: [], records: [] });
    await importAll(file);
    expect(await reopen()).toBe(false);
    const saved = useSavedPresets.getState();
    expect(saved.presets.map((p) => p.name)).toEqual(['My synthetic setup']);
    expect(saved.presets[0]!.view).toEqual(twoContexts());
    expect(saved.queries.map((q) => q.name)).toEqual(['Warm']);
    expect(saved.records.map((r) => r.label)).toEqual(['Synthetic front']);
    expect(useStore.getState().prefs).toEqual({ theme: 'light', timeZone: 'local' });
    expect(JSON.parse(localStorage.getItem('embarjo-tours')!)).toEqual(['app', 'timeline']);
  });

  it('refuses a file that is not an export, or is from a newer version', async () => {
    const bundle = await exportAll();
    await expect(importAll({ ...bundle, kind: 'something-else' as never })).rejects.toThrow(
      /not an export/,
    );
    await expect(importAll({ ...bundle, version: DB_VERSION + 1 })).rejects.toThrow(
      /newer version/,
    );
  });
});

describe('presets [FR-48]', () => {
  it('ships three or more read-only presets, each bundling panels with their settings and contexts', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(3);
    for (const p of PRESETS) {
      expect(p.readOnly, p.id).toBe(true);
      expect(p.panels?.length, p.id).toBeGreaterThan(0);
      expect(p.contexts, p.id).toBeGreaterThan(0);
    }
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });

  it('“save as” keeps the analyst’s own copy of the whole view and leaves the shipped presets as they were', async () => {
    const before = JSON.stringify(PRESETS);
    const view: View = { ...twoContexts(), layout: { grid: { synthetic: true } } };
    useStore.getState().setView(() => view);
    const mine = await savePresetAs(PRESETS[0]!.name);
    expect(mine.readOnly).toBe(false);
    expect(PRESETS.some((p) => p.id === mine.id)).toBe(false);
    // Layout, panel settings, filters and contexts are all in it.
    expect(mine.view).toEqual(view);
    // A later change to the view does not change the saved preset.
    useStore.getState().setView((v) => ({ ...v, filters: [] }));
    await reopen();
    expect(useSavedPresets.getState().presets).toHaveLength(1);
    expect(useSavedPresets.getState().presets[0]!.view!.filters).toHaveLength(3);
    expect(JSON.stringify(PRESETS)).toBe(before);
  });

  it('offers delete for the analyst’s presets only, never for a shipped one', async () => {
    await savePresetAs('My synthetic setup');
    useUi.setState({ presetsOpen: true });
    render(<PresetsDialog />);
    const shipped = screen.getByRole('heading', {
      name: 'Shipped (read-only)',
    }).nextElementSibling!;
    expect(shipped.querySelectorAll('li')).toHaveLength(PRESETS.length);
    expect(shipped.textContent).not.toMatch(/Delete/);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(useSavedPresets.getState().presets).toEqual([]));
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(shipped.querySelectorAll('li')).toHaveLength(PRESETS.length);
    useUi.setState({ presetsOpen: false });
  });
});
