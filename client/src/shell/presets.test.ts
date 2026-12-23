import { describe, expect, it } from 'vitest';
import { presetSettings } from './presets';

describe('shipped presets hand each panel its settings [FR-48]', () => {
  it('puts timeline, plot, map and statistics settings under the key those panels read', () => {
    expect(presetSettings('timeline', { params: ['temperature'] })).toEqual({
      timeline: { params: ['temperature'] },
    });
    expect(presetSettings('plot', { x: 'temperature', y: ['pressure'] })).toEqual({
      plot: { x: 'temperature', y: ['pressure'] },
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
