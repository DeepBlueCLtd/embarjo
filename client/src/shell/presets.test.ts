import { describe, expect, it } from 'vitest';
import { presetSettings } from './presets';

describe('shipped presets hand each panel its settings [FR-48]', () => {
  it('puts plot, map and statistics settings under the key those panels read', () => {
    expect(presetSettings('plot', { mode: 'timeseries', y: ['temperature'] })).toEqual({
      plot: { mode: 'timeseries', y: ['temperature'] },
    });
    expect(presetSettings('map', { heatmap: true })).toEqual({ map: { heatmap: true } });
    expect(presetSettings('statistics', { kind: 'descriptive' })).toEqual({
      stats: { kind: 'descriptive' },
    });
  });
  it('leaves the table, which reads its settings flat, as written', () => {
    expect(presetSettings('table', { columns: ['temperature'] })).toEqual({
      columns: ['temperature'],
    });
  });
});
