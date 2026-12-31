import { describe, expect, test } from 'vitest';
import type { Coverage } from '../../api/api';
import { depthToAsk, heatmapCells } from './heatmap';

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
  test('[FR-35] [FR-12] an answer at one depth level is read the same way', () => {
    const cells = heatmapCells(cube([0.5, 1.5], [10.5], [2, 9], [150]), 'temperature');
    expect(cells.map((c) => c.value)).toEqual([2, 9]);
  });
});
