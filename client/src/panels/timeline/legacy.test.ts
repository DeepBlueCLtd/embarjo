import { describe, expect, it } from 'vitest';
import { currentPanelType } from '../registry';
import { timelineSettings } from './index';

describe('views saved before the Timeline existed still open [FR-35] [FR-48]', () => {
  it('shows a track stack and a time-series plot as a Timeline', () => {
    expect(currentPanelType('tracks', undefined)).toBe('timeline');
    expect(currentPanelType('plot', { plot: { mode: 'timeseries', y: ['depth'] } })).toBe(
      'timeline',
    );
  });
  it('leaves a scatter plot, a new plot and other panels as they are', () => {
    expect(currentPanelType('plot', { plot: { mode: 'scatter', x: 'a', y: ['b'] } })).toBe('plot');
    expect(currentPanelType('plot', undefined)).toBe('plot');
    expect(currentPanelType('map', { map: {} })).toBe('map');
  });
  it('reads the lanes from a track stack or from a time-series plot', () => {
    expect(timelineSettings({ tracks: { params: ['depth', 'speed'] } }).params).toEqual([
      'depth',
      'speed',
    ]);
    const fromPlot = timelineSettings({
      plot: { mode: 'timeseries', y: ['temperature'], packs: ['pack1'], errorBars: false },
    });
    expect(fromPlot).toMatchObject({ params: ['temperature'], packs: ['pack1'], errorBars: false });
  });
  it('prefers its own settings once the analyst has changed the Timeline', () => {
    expect(
      timelineSettings({ timeline: { params: ['speed'] }, plot: { y: ['temperature'] } }).params,
    ).toEqual(['speed']);
  });
});
