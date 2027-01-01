import { describe, expect, test } from 'vitest';
import type { Coverage } from '../../api/api';
import { depthToAsk, heatmapCells, valueRange } from './heatmap';

const cube = (xs: number[], ys: number[], values: (number | null)[], zs?: number[]): Coverage => ({
  domain: {
    axes: {
      x: { values: xs },
      y: { values: ys },
      ...(zs ? { z: { values: zs } } : {}),
      t: { values: ['2000-03-15T00:00:00Z'] },
    },
  },
  ranges: { temperature: { shape: [], values } },
});

describe('the map\u2019s climatology heatmap', () => {
  test('[FR-35] [FR-12] the depth asked for: the level chosen, else the shallowest, none without levels', () => {
    expect(depthToAsk([], null)).toBeNull();
    expect(depthToAsk([], 50)).toBeNull();
    expect(depthToAsk([0, 10, 50], null)).toBe(0);
    expect(depthToAsk([0, 10, 50], 50)).toBe(50);
    // A level kept from another climatology that this one lacks.
    expect(depthToAsk([5, 25], 50)).toBe(5);
  });
  test('[FR-35] [FR-12] cells take the grid\u2019s own spacing, and a cell without a value is not drawn', () => {
    const cells = heatmapCells(
      cube([-16.25, -15.75], [48.5, 49.5], [1, null, 3, 4]),
      'temperature',
    );
    expect(cells.map((c) => c.value)).toEqual([1, 3, 4]);
    expect(cells[0]!.ring).toEqual([
      [-16.5, 48],
      [-16, 48],
      [-16, 49],
      [-16.5, 49],
      [-16.5, 48],
    ]);
    // One cell alone is taken as one degree.
    expect(heatmapCells(cube([0.5], [10.5], [7]), 'temperature')[0]!.ring[2]).toEqual([1, 11]);
    expect(heatmapCells(cube([0.5], [10.5], [7]), 'salinity')).toEqual([]);
  });
  test('[FR-35] [FR-12] one colour scale for every depth level, so a deeper level looks different', () => {
    // Two levels of two cells: the deeper is the shallower less 6, as the synthetic
    // field's levels are each a plain function of the surface.
    const both = cube([0.5, 1.5], [10.5], [10, 12, 4, 6], [0, 200]);
    expect(valueRange(both, 'temperature')).toEqual([4, 12]);
    expect(heatmapCells(both, 'temperature', 0).map((c) => c.value)).toEqual([10, 12]);
    expect(heatmapCells(both, 'temperature', 200).map((c) => c.value)).toEqual([4, 6]);
    // Against the one scale the two levels sit at different places; each against its
    // own smallest and largest would sit at the same places, 0 and 1.
    const [lo, hi] = valueRange(both, 'temperature')!;
    const place = (depth: number) =>
      heatmapCells(both, 'temperature', depth).map((c) => (c.value - lo) / (hi - lo));
    expect(place(0)).toEqual([0.75, 1]);
    expect(place(200)).toEqual([0, 0.25]);
    // A level the answer does not hold draws nothing; no values, no range.
    expect(heatmapCells(both, 'temperature', 50)).toEqual([]);
    expect(valueRange(cube([0.5], [10.5], [null]), 'temperature')).toBeNull();
  });
  test('[FR-35] [FR-12] an answer at one depth level is read the same way', () => {
    const cells = heatmapCells(cube([0.5, 1.5], [10.5], [2, 9], [150]), 'temperature');
    expect(cells.map((c) => c.value)).toEqual([2, 9]);
  });
});
