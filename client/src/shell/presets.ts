/**
 * Presets (FR-48): layout, panel settings, parameters, filters and contexts. The shipped
 * presets are read-only; analysts "save as" their own (held in the browser, FR-49).
 * The shipped presets are PROVISIONAL until the walkthrough with analysts (SRD §9;
 * delivery plan §10 item 6).
 */
import type { View } from '../state/store';
import { newContext, useStore } from '../state/store';
import { addPanel, applyLayout, dockApi } from './Dock';
import { openDataset } from './actions';
import { RAILS } from './rails/flag';

export interface PresetPanel {
  type: string;
  context: number;
  settings?: Record<string, unknown>;
  /** Place relative to the previous panel. */
  direction?: 'right' | 'below' | 'within';
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  readOnly: boolean;
  /** Shipped presets: a recipe. Saved presets: a full view. */
  panels?: PresetPanel[];
  contexts?: number;
  relativeSecond?: boolean;
  view?: View;
}

export const PRESETS: Preset[] = [
  {
    id: 'trip-overview',
    name: 'Trip overview (provisional)',
    description:
      'The trip catalogue, a temperature plot and the track map: a first look at a trip.',
    readOnly: true,
    contexts: 1,
    panels: [
      { type: 'datasets', context: 0 },
      {
        type: 'plot',
        context: 0,
        settings: { mode: 'timeseries', y: ['temperature'] },
        direction: 'right',
      },
      { type: 'map', context: 0, direction: 'below' },
    ],
  },
  {
    id: 'front-survey',
    name: 'Front survey (provisional)',
    description:
      'Find and characterise fronts: surface-equivalent temperature and gradient over time, track map with anomaly, annotations.',
    readOnly: true,
    contexts: 1,
    panels: [
      {
        type: 'plot',
        context: 0,
        settings: {
          mode: 'timeseries',
          y: ['surface_temp__temperature', 'front_detector__gradient'],
        },
      },
      {
        type: 'map',
        context: 0,
        settings: { colourBy: 'climatology__temperature_anomaly', heatmap: true },
        direction: 'right',
      },
      { type: 'annotations', context: 0, direction: 'below' },
      {
        type: 'sliders',
        context: 0,
        settings: { parameters: ['front_detector__gradient'] },
        direction: 'right',
      },
    ],
  },
  {
    id: 'climatology-comparison',
    name: 'Climatology comparison (provisional)',
    description: 'Compare measured temperature with climatology along the track.',
    readOnly: true,
    contexts: 1,
    panels: [
      {
        type: 'plot',
        context: 0,
        settings: {
          mode: 'timeseries',
          y: ['temperature', 'climatology__temperature', 'climatology__temperature_anomaly'],
        },
      },
      {
        type: 'plot',
        context: 0,
        settings: {
          mode: 'scatter',
          x: 'temperature',
          y: ['pressure'],
          colourBy: 'climatology__temperature_anomaly',
        },
        direction: 'right',
      },
      {
        type: 'map',
        context: 0,
        settings: { colourBy: 'climatology__temperature_anomaly', heatmap: true },
        direction: 'below',
      },
      {
        type: 'table',
        context: 0,
        settings: {
          columns: ['temperature', 'climatology__temperature', 'climatology__temperature_anomaly'],
        },
        direction: 'right',
      },
    ],
  },
  {
    id: 'compare-contexts',
    name: 'Compare two windows (provisional)',
    description: 'Two contexts side by side: B follows A one hour later (relative context).',
    readOnly: true,
    contexts: 2,
    relativeSecond: true,
    panels: [
      { type: 'plot', context: 0, settings: { mode: 'timeseries', y: ['temperature'] } },
      {
        type: 'plot',
        context: 1,
        settings: { mode: 'timeseries', y: ['temperature'] },
        direction: 'right',
      },
      { type: 'map', context: 0, direction: 'below' },
      { type: 'statistics', context: 0, direction: 'right' },
    ],
  },
];

/** Panels keep their settings under a key of their own; a preset's recipe lists them flat. */
const SETTINGS_KEY: Record<string, string> = { plot: 'plot', map: 'map', statistics: 'stats' };

export function presetSettings(
  type: string,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  const key = SETTINGS_KEY[type];
  return key ? { [key]: settings } : settings;
}

function buildPanels(panels: PresetPanel[]): void {
  const api = dockApi();
  if (!api) return;
  api.clear();
  const ctxIds = useStore.getState().view.contexts.map((c) => c.id);
  let previous: string | null = null;
  const settings: Record<string, Record<string, unknown>> = {};
  for (const p of panels) {
    // The rails shell has a Datasets browser in place of the catalogue panel.
    if (RAILS && p.type === 'datasets') continue;
    const id = addPanel(p.type, ctxIds[p.context] ?? ctxIds[0] ?? null);
    if (!id) continue;
    const panel = api.getPanel(id);
    const prev = previous ? api.getPanel(previous) : null;
    if (panel && prev && p.direction) {
      panel.api.moveTo({
        group: prev.group,
        position:
          p.direction === 'below' ? 'bottom' : p.direction === 'within' ? 'center' : 'right',
      });
    }
    if (p.settings) settings[id] = presetSettings(p.type, p.settings);
    previous = id;
  }
  useStore.getState().setView((v) => ({
    ...v,
    panelSettings: { ...v.panelSettings, ...settings },
    layout: api.toJSON(),
  }));
}

export function applyPreset(p: Preset, dataset?: string): void {
  const store = useStore.getState();
  const datasetId =
    dataset ??
    store.view.contexts[0]?.dataset ??
    store.session.datasets.find((d) => d.properties.status === 'ready')?.id ??
    null;
  if (p.view) {
    const view = p.view;
    store.setView(() => ({
      ...view,
      contexts: view.contexts.map((c, i) => (i === 0 && dataset ? { ...c, dataset } : c)),
    }));
    applyLayout(view.layout);
  } else {
    const n = p.contexts ?? 1;
    store.setView((v) => {
      const contexts = Array.from({ length: n }, (_x, i) => v.contexts[i] ?? newContext(i));
      if (p.relativeSecond && contexts[1])
        contexts[1] = { ...contexts[1], parent: contexts[0]!.id, offset: 3600, dataset: datasetId };
      return { ...v, contexts, filters: [], sliders: [] };
    });
    buildPanels(p.panels ?? []);
  }
  if (datasetId) {
    openDataset(datasetId);
    const ctx = useStore.getState().view.contexts[1];
    if (ctx?.parent)
      useStore.getState().setView((v) => ({
        ...v,
        contexts: v.contexts.map((c) => (c.id === ctx.id ? { ...c, dataset: datasetId } : c)),
      }));
  }
  useStore.getState().setSession((s) => ({ ...s, preset: p.name }));
}
