/**
 * A kept view can name parameters its data no longer has (names change between versions
 * of the app; a model can be withdrawn). Opening such a view removes what used them and
 * says so once, in place of one raw query error per panel. The tests use the real
 * persistence code on an in-memory IndexedDB. All names and values are SYNTHETIC.
 */
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Queryables } from '@embarjo/contracts';
import { setTransport } from '../api/api';
import { pump, useData } from '../data/dataLayer';
import { SavedQueries } from '../shell/FilterBar';
import type { FilterChip, View } from '../state/store';
import { initialView, newContext, useStore } from '../state/store';
import { decodeState, encodeState, restoreState } from './copyState';
import { dbClear, dbPut } from './db';
import { describeDropped, dropOutOfDate } from './outOfDate';
import { useSavedPresets } from './presetsStore';
import { restoreSession, tidyRestoredSession } from './session';

const DATASET = 'ds-synthetic';
const OTHER = 'ds-not-loaded';
const KNOWN = { [DATASET]: new Set(['time', 'geometry', 'pack', 'temperature', 'depth']) };

const chip = (id: string, context: string, parameter: string): FilterChip => ({
  id,
  context,
  label: `${parameter} > 1`,
  expr: { op: '>', args: [{ property: parameter }, 1] },
  enabled: true,
  source: 'builder',
});

/** A view as an earlier version of the app could have left it: some names are gone. */
const oldView = (): View => ({
  ...initialView(),
  contexts: [
    { ...newContext(0), id: 'ctx-a', dataset: DATASET, window: [0, 3600] },
    { ...newContext(1), id: 'ctx-b', dataset: OTHER, window: [0, 3600] },
  ],
  filters: [
    chip('f1', 'ctx-a', 'temperature'),
    chip('f2', 'ctx-a', 'old_pressure'),
    {
      ...chip('f3', 'ctx-a', 'depth'),
      expr: {
        op: 'and',
        args: [
          { op: '>', args: [{ property: 'depth' }, 1] },
          { op: '<', args: [{ property: 'old_conductivity' }, 5] },
        ],
      },
    },
    chip('slider-s1', 'ctx-a', 'old_pressure'),
    chip('f4', 'ctx-b', 'old_pressure'),
  ],
  sliders: [
    { id: 's1', context: 'ctx-a', parameter: 'old_pressure', lo: 1, hi: null },
    { id: 's2', context: 'ctx-a', parameter: 'depth', lo: null, hi: null },
  ],
  layout: {
    panels: {
      'timeline-1': { id: 'timeline-1', params: { type: 'timeline', context: 'ctx-a' } },
      'plot-1': { id: 'plot-1', params: { type: 'plot', context: 'ctx-a' } },
      'table-1': { id: 'table-1', params: { type: 'table', context: 'ctx-a' } },
      'map-1': { id: 'map-1', params: { type: 'map', context: 'ctx-a' } },
      'stats-1': { id: 'stats-1', params: { type: 'statistics', context: 'ctx-a' } },
      'table-2': { id: 'table-2', params: { type: 'table', context: 'ctx-b' } },
    },
  },
  panelSettings: {
    'timeline-1': {
      timeline: {
        params: ['temperature', 'old_conductivity'],
        z: 'old_pressure',
        colourBy: 'z',
        yRanges: { temperature: [0, 20], old_conductivity: [0, 5] },
      },
    },
    'plot-1': {
      plot: { y: ['old_conductivity'], x: 'depth', z: null, colourBy: 'cluster', centroids: [[0]] },
    },
    'table-1': { columns: ['depth', 'old_conductivity'], packs: ['pack1'] },
    'map-1': { map: { colourBy: 'old_pressure', graticule: true } },
    'stats-1': { stats: { params: ['temperature', 'old_pressure'], centroids: [[0, 0]] } },
    'table-2': { columns: ['old_conductivity'] },
    'timebar-ctx-a': { parameter: 'old_conductivity' },
  },
});

describe('a view naming parameters its data no longer has [FR-48] [FR-53] [FR-61]', () => {
  it('loses the filters and sliders that use them, and keeps the rest', () => {
    const { view, dropped } = dropOutOfDate(oldView(), KNOWN);
    expect(view.filters.map((f) => f.id)).toEqual(['f1', 'f4']);
    expect(view.sliders.map((s) => s.id)).toEqual(['s2']);
    expect(dropped.filters).toBe(2);
    expect(dropped.sliders).toBe(1);
    expect(dropped.names).toEqual(['old_conductivity', 'old_pressure']);
  });

  it('loses the panel choices that use them, and keeps the rest', () => {
    const { view, dropped } = dropOutOfDate(oldView(), KNOWN);
    const s = view.panelSettings;
    expect(s['timeline-1']!.timeline).toEqual({
      params: ['temperature'],
      z: null,
      colourBy: 'pack',
      yRanges: { temperature: [0, 20] },
    });
    expect(s['plot-1']!.plot).toEqual({
      y: [],
      x: 'depth',
      z: null,
      colourBy: 'cluster',
      centroids: null,
    });
    expect(s['table-1']).toEqual({ columns: ['depth'], packs: ['pack1'] });
    expect(s['map-1']!.map).toEqual({ colourBy: null, graticule: true });
    expect(s['stats-1']!.stats).toEqual({ params: ['temperature'], centroids: null });
    expect(s['timebar-ctx-a']).toEqual({ parameter: '' });
    // timeline lane, timeline Z, plot Y, table column, map colour, statistics, overview.
    expect(dropped.choices).toBe(7);
  });

  it('leaves alone a context whose parameters are not known, and an up-to-date view', () => {
    const { view } = dropOutOfDate(oldView(), KNOWN);
    expect(view.filters.some((f) => f.id === 'f4')).toBe(true);
    expect(view.panelSettings['table-2']).toEqual({ columns: ['old_conductivity'] });
    const current = dropOutOfDate(view, KNOWN);
    expect(current.view).toBe(view);
    expect(describeDropped(current.dropped)).toBeNull();
  });

  it('says what was removed in one plain sentence', () => {
    expect(describeDropped(dropOutOfDate(oldView(), KNOWN).dropped)).toBe(
      'Removed 2 filters, 1 slider and 7 panel choices that used names this data no longer ' +
        'has: old_conductivity, old_pressure',
    );
    expect(describeDropped({ filters: 1, sliders: 0, choices: 0, names: ['old_pressure'] })).toBe(
      'Removed 1 filter that used a name this data no longer has: old_pressure',
    );
  });
});

describe('opening the app on an out-of-date view [FR-53] [FR-61]', () => {
  const queryables = {
    properties: Object.fromEntries([...KNOWN[DATASET]].map((k) => [k, { title: k }])),
  } as unknown as Queryables;

  beforeEach(async () => {
    await dbClear('kv');
    useStore.setState({ view: initialView(), past: [], future: [] });
    useStore
      .getState()
      .setSession((s) => ({ ...s, notices: [], queryables: { [DATASET]: queryables } }));
  });
  afterEach(async () => {
    cleanup();
    await dbClear('kv');
  });

  it('removes what is out of date and shows one message', async () => {
    await dbPut('kv', oldView(), 'session');
    expect(await restoreSession()).toBe(true);
    tidyRestoredSession();
    const { view, session, past } = useStore.getState();
    expect(view.filters.map((f) => f.id)).toEqual(['f1', 'f4']);
    expect(session.notices.map((n) => [n.kind, n.message])).toEqual([
      [
        'info',
        'Removed 2 filters, 1 slider and 7 panel choices that used names this data no longer ' +
          'has: old_conductivity, old_pressure',
      ],
    ]);
    // Not a step the analyst took: undo does not bring the removed items back.
    expect(past).toEqual([]);
    // Nothing is left to remove, so nothing more is said.
    tidyRestoredSession();
    expect(useStore.getState().session.notices).toHaveLength(1);
  });

  it('says nothing when the view is up to date', async () => {
    await dbPut('kv', dropOutOfDate(oldView(), KNOWN).view, 'session');
    await restoreSession();
    tidyRestoredSession();
    expect(useStore.getState().session.notices).toEqual([]);
  });

  it('does the same for a pasted state string [FR-54]', () => {
    useStore.getState().setSession((s) => ({
      ...s,
      datasets: [DATASET, OTHER].map((id) => ({ id })) as typeof s.datasets,
    }));
    restoreState(encodeState(oldView()));
    expect(useStore.getState().view.filters.map((f) => f.id)).toEqual(['f1', 'f4']);
    expect(useStore.getState().session.notices).toHaveLength(1);
    // Reading a state string alone changes nothing in it.
    expect(decodeState(encodeState(oldView()))).toEqual(oldView());
  });

  it('does the same for a saved query loaded into a context [FR-59]', () => {
    useStore.setState({ view: { ...oldView(), filters: [], sliders: [], panelSettings: {} } });
    const { context: _a, ...gone } = chip('q1', 'ctx-a', 'old_pressure');
    const { context: _b, ...kept } = chip('q2', 'ctx-a', 'depth');
    useSavedPresets.setState({ queries: [{ id: 'q', name: 'Old', filters: [gone, kept] }] });
    render(<SavedQueries />);
    fireEvent.change(screen.getByLabelText('Saved queries'), { target: { value: 'load|ctx-a|q' } });
    expect(useStore.getState().view.filters.map((f) => f.label)).toEqual(['depth > 1']);
    expect(useStore.getState().session.notices.map((n) => n.message)).toEqual([
      'Removed 1 filter that used a name this data no longer has: old_pressure',
    ]);
    useSavedPresets.setState({ queries: [] });
  });
});

describe('a data query that keeps failing [FR-53]', () => {
  it('is reported once, not each time it is tried again', async () => {
    let sent = 0;
    setTransport(() => {
      sent++;
      return Promise.resolve(
        new Response(
          JSON.stringify({ code: 'UnknownProperty', description: 'property "x" is not queryable' }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    useStore.setState({ view: { ...oldView(), filters: [], panelSettings: {} } });
    useStore.getState().setSession((s) => ({ ...s, notices: [] }));
    useData.setState({
      byContext: {},
      needs: { 'timeline-1': { context: 'ctx-a', params: ['temperature'] } },
    });
    await pump();
    await pump();
    expect(sent).toBe(2);
    const errors = useStore.getState().session.notices.filter((n) => n.kind === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/^Data query failed: /);
    useData.setState({ byContext: {}, needs: {} });
  });
});
