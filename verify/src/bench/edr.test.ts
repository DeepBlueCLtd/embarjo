/**
 * The query bench's arithmetic (VV-14): the request each query type makes, the reading of
 * a CoverageJSON answer, and the observations made about an answer.
 */
import { describe, expect, test } from 'vitest';
import {
  cellAt,
  cellsOffShape,
  colour,
  extent,
  halfCell,
  inside,
  nullCount,
  readCoverage,
  requestPath,
  sameValues,
  valueAt,
  type Inputs,
} from './edr';

const inputs: Inputs = {
  type: 'position',
  point: [-20.3, 55.4],
  box: [
    [-12, 60],
    [-30, 48],
  ],
  shape: [
    [-32, 47],
    [-10, 50],
    [-18, 62],
  ],
  parameters: [],
  months: null,
};
const base = '/collections/climatology';

const grid = {
  type: 'Coverage',
  domain: {
    domainType: 'Grid',
    axes: {
      x: { values: [0.5, 1.5, 2.5] },
      y: { values: [10.5, 11.5] },
      t: { values: ['2000-03-15T00:00:00Z', '2000-04-15T00:00:00Z'] },
    },
  },
  parameters: { temperature: { unit: { symbol: '°C' }, description: { en: 'Temperature' } } },
  ranges: {
    temperature: { shape: [2, 2, 3], values: [1, 2, 3, 4, 5, 6, 7, 8, null, 10, 11, 12] },
  },
};

describe('the requests the bench writes', () => {
  test('[VV-14] [FR-12] the three answered types use the contract\u2019s parameters', () => {
    expect(requestPath(inputs)).toBe(`${base}/position?coords=POINT(-20.3 55.4)`);
    expect(requestPath({ ...inputs, type: 'cube' })).toBe(`${base}/cube?bbox=-30,48,-12,60`);
    expect(requestPath({ ...inputs, type: 'area' })).toBe(
      `${base}/area?coords=POLYGON((-32 47,-10 50,-18 62,-32 47))`,
    );
  });

  test('[VV-14] parameters and months are added only when narrowed', () => {
    expect(requestPath({ ...inputs, parameters: ['salinity'], months: [3, 3] })).toBe(
      `${base}/position?coords=POINT(-20.3 55.4)&parameter-name=salinity&datetime=2000-03-15T00:00:00Z`,
    );
    expect(requestPath({ ...inputs, months: [11, 2] })).toContain(
      'datetime=2000-11-15T00:00:00Z/2000-02-15T00:00:00Z',
    );
  });

  test('[VV-14] the types the service does not offer are still well-formed requests', () => {
    expect(requestPath({ ...inputs, type: 'radius' })).toBe(
      `${base}/radius?coords=POINT(-20.3 55.4)&within=100&within-units=km`,
    );
    expect(requestPath({ ...inputs, type: 'trajectory' })).toBe(
      `${base}/trajectory?coords=LINESTRING(-32 47,-10 50,-18 62)`,
    );
    expect(requestPath({ ...inputs, type: 'corridor' })).toContain('corridor-width=100');
    expect(requestPath({ ...inputs, type: 'locations', months: [1, 2] })).toBe(`${base}/locations`);
  });
});

describe('reading an answer', () => {
  test('[VV-14] a grid is read in t, y, x order', () => {
    const c = readCoverage(grid);
    if (typeof c === 'string') throw new Error(c);
    expect(c.kind).toBe('Grid');
    expect(c.months).toEqual([3, 4]);
    expect(valueAt(c, 'temperature', 0, 1, 2)).toBe(6);
    expect(valueAt(c, 'temperature', 1, 0, 2)).toBeNull();
    expect(extent(c, 'temperature')).toEqual([1, 12]);
    expect(nullCount(c)).toBe(1);
    expect(c.parameters.temperature).toEqual({ unit: '°C', title: 'Temperature' });
    expect(cellAt(c, 1.2, 11.9)).toEqual({ x: 1, y: 1 });
    expect(cellAt(c, 3.2, 11)).toBeNull();
    expect(sameValues(c, c)).toBe(true);
  });

  test('[VV-14] a reply that is not a coverage, or is short of values, is refused', () => {
    expect(readCoverage({ code: 'NotFound' })).toContain('not a CoverageJSON');
    expect(readCoverage({ ...grid, ranges: { temperature: { values: [1, 2] } } })).toContain(
      '2 values for 12 cells',
    );
  });

  test('[VV-14] half a cell comes from the spacing, the other axis, then one degree', () => {
    expect(halfCell([0, 0.5, 1])).toBe(0.25);
    expect(halfCell([3], [0, 2])).toBe(1);
    expect(halfCell([3])).toBe(0.5);
  });
});

describe('observations about an answer', () => {
  test('[VV-14] cells wholly off a shape are counted; cells it touches are not', () => {
    const c = readCoverage(grid);
    if (typeof c === 'string') throw new Error(c);
    // A small triangle inside the cell centred at 0.5, 10.5.
    const shape: [number, number][] = [
      [0.2, 10.2],
      [0.8, 10.2],
      [0.5, 10.8],
    ];
    expect(inside(shape, 0.5, 10.4)).toBe(true);
    expect(inside(shape, 0.5, 10.9)).toBe(false);
    expect(cellsOffShape(c, shape)).toBe(5);
    // A shape around every cell leaves none off it.
    expect(
      cellsOffShape(c, [
        [-1, 9],
        [4, 9],
        [4, 13],
        [-1, 13],
      ]),
    ).toBe(0);
  });

  test('[VV-14] colours run from the dark end to the bright end', () => {
    expect(colour(1, [1, 12])).toBe('rgb(68, 1, 84)');
    expect(colour(12, [1, 12])).toBe('rgb(253, 231, 37)');
    expect(colour(5, [5, 5])).toBe('rgb(33, 145, 140)');
  });
});
