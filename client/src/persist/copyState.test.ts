/**
 * Copy state (FR-54): the string made on one installation restores the whole session on
 * another that holds the same datasets. "Another installation" here is a session that
 * starts from nothing but a catalogue with the same dataset ids. All names are SYNTHETIC.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatasetProperties } from '@embarjo/contracts';
import type { View } from '../state/store';
import { initialView, newContext, useStore } from '../state/store';
import { decodeState, encodeState, restoreState } from './copyState';

const T0 = Date.parse('2026-03-02T06:00:00Z') / 1000;

/** A session with every part FR-54 names, and text that is not plain ASCII. */
const session = (): View => {
  const a = {
    ...newContext(0),
    id: 'ctx-a',
    dataset: 'ds-north',
    window: [T0, T0 + 7200] as [number, number],
  };
  const b = {
    ...newContext(1, { parent: 'ctx-a', dataset: 'ds-north', offset: 1800 }),
    id: 'ctx-b',
  };
  const c = {
    ...newContext(2),
    id: 'ctx-c',
    dataset: 'ds-south',
    variant: 'cold-1',
    window: [T0 + 86400, T0 + 90000] as [number, number],
    selection: {
      time: [T0 + 86500, T0 + 86600] as [number, number],
      area: null,
      source: 'timeline-1',
    },
    exactFilter: true,
  };
  return {
    ...initialView(),
    contexts: [a, b, c],
    filters: [
      {
        id: 'f1',
        context: 'ctx-a',
        label: 'Température ≥ 12 °C',
        expr: { op: '>=', args: [{ property: 'temperature' }, 12] },
        enabled: true,
        source: 'builder',
      },
      {
        id: 'slider-s1',
        context: 'ctx-c',
        label: 'Depth 5–…',
        expr: { op: '>=', args: [{ property: 'depth' }, 5] },
        enabled: false,
        source: 'slider',
      },
    ],
    sliders: [{ id: 's1', context: 'ctx-c', parameter: 'depth', lo: 5, hi: null }],
    layout: {
      grid: { root: { type: 'branch', data: [{ type: 'leaf', data: { id: 'g1' } }] } },
      panels: { 'timeline-1': { id: 'timeline-1' } },
    },
    panelSettings: {
      'timeline-1': {
        timeline: { params: ['temperature'], yRanges: { temperature: [9.5, 14.25] } },
      },
    },
    replay: { position: T0 + 3601.5, speed: 600, mode: 'upto' },
    dataOfInterest: [
      { id: 'doi-1', label: 'Front à 61° N', dataset: 'ds-north', window: [T0, T0 + 600] },
    ],
    loaded: ['ds-north', 'ds-south', 'ds-extra'],
  };
};

/** Start an installation that has nothing of the analyst's but holds these datasets. */
function otherInstallation(ids: string[]): void {
  useStore.setState({ view: initialView(), prefs: { theme: 'light', timeZone: 'local' } });
  useStore.getState().setSession((s) => ({
    ...s,
    notices: [],
    preset: null,
    datasets: ids.map((id) => ({
      type: 'Feature' as const,
      id,
      geometry: null,
      properties: { id, label: `Held here as ${id}` } as unknown as DatasetProperties,
    })),
  }));
}

const notices = () => useStore.getState().session.notices.map((n) => `${n.kind}: ${n.message}`);

beforeEach(() => otherInstallation([]));

describe('copy state [FR-54]', () => {
  it('restores datasets, contexts, windows, filters, layout and replay position on another installation [FR-54]', () => {
    const made = session();
    const text = encodeState(made);
    expect(text).toMatch(/^embarjo-state:1:[A-Za-z0-9+/]+=*$/);

    otherInstallation(['ds-south', 'ds-north', 'ds-extra', 'ds-unrelated']);
    restoreState(`\n  ${text}  \n`);
    const got = useStore.getState().view;
    expect(got).toEqual(made);
    expect(got.contexts.map((c) => [c.dataset, c.window, c.parent, c.offset])).toEqual([
      ['ds-north', [T0, T0 + 7200], null, 0],
      ['ds-north', null, 'ctx-a', 1800],
      ['ds-south', [T0 + 86400, T0 + 90000], null, 0],
    ]);
    expect(got.filters.map((f) => f.label)).toEqual(['Température ≥ 12 °C', 'Depth 5–…']);
    expect(got.replay.position).toBe(T0 + 3601.5);
    expect(notices()).toEqual([]);
    // What belongs to the installation, not the session, is left as it was there.
    expect(useStore.getState().prefs).toEqual({ theme: 'light', timeZone: 'local' });
  });

  it('names each dataset the other installation does not hold, and still restores the rest [FR-54]', () => {
    const made = session();
    otherInstallation(['ds-north']);
    restoreState(encodeState(made));
    expect(useStore.getState().view).toEqual(made);
    expect(notices()).toEqual([
      'error: This installation lacks 1 dataset(s) named in the state: ds-south',
    ]);
  });

  it('refuses text that is not a copied state, and changes nothing [FR-54]', () => {
    otherInstallation(['ds-north']);
    const before = useStore.getState().view;
    const good = encodeState(session());
    for (const bad of [
      '',
      'D:\\trips\\synthetic-a',
      good.replace('embarjo-state:1:', 'embarjo-state:2:'),
      good.slice(0, good.length - 40),
      `embarjo-state:1:${btoa('{"contexts":"none"}')}`,
    ]) {
      expect(() => restoreState(bad), bad.slice(0, 30)).toThrow();
      expect(useStore.getState().view).toBe(before);
    }
  });

  it('gives back exactly the view it was made from [FR-54]', () => {
    const made = session();
    expect(decodeState(encodeState(made))).toEqual(made);
    expect(encodeState(decodeState(encodeState(made)))).toBe(encodeState(made));
  });
});
