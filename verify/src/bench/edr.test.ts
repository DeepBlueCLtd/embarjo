/**
 * The query bench's arithmetic (VV-14): the request each query type makes, the reading of
 * a CoverageJSON answer, and the observations made about an answer.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  cellAt,
  cellsOffShape,
  circle,
  circleBox,
  colour,
  distance,
  expectedLevels,
  gridWithin,
  extent,
  halfCell,
  inside,
  nearestLevel,
  nullCount,
  readCoverage,
  requestPath,
  sameValues,
  valueAt,
  valueAtPoint,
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
  within: 120,
  units: 'km',
  depth: '',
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
  test('[VV-14] [FR-12] the answered types use the contract\u2019s parameters', () => {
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

  test('[VV-14] a radius carries its distance and unit; a path is given one month', () => {
    expect(requestPath({ ...inputs, type: 'radius' })).toBe(
      `${base}/radius?coords=POINT(-20.3 55.4)&within=120&within-units=km`,
    );
    expect(requestPath({ ...inputs, type: 'radius', within: 60.5, units: 'nmi' })).toContain(
      'within=60.5&within-units=nmi',
    );
    expect(requestPath({ ...inputs, type: 'trajectory' })).toBe(
      `${base}/trajectory?coords=LINESTRING(-32 47,-10 50,-18 62)&datetime=2000-01-15T00:00:00Z`,
    );
    expect(requestPath({ ...inputs, type: 'trajectory', months: [6, 9] })).toContain(
      'datetime=2000-06-15T00:00:00Z',
    );
  });

  test('[VV-14] the types the service does not offer are still well-formed requests', () => {
    expect(requestPath({ ...inputs, type: 'corridor' })).toContain(
      'coords=LINESTRING(-32 47,-10 50,-18 62)&corridor-width=100',
    );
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

  test('[VV-14] the two kinds that list places are read in the answer\u2019s order', () => {
    const radius = readCoverage({
      type: 'Coverage',
      domain: {
        domainType: 'MultiPointSeries',
        axes: {
          t: { values: ['2000-08-15T00:00:00Z', '2000-09-15T00:00:00Z'] },
          composite: {
            coordinates: ['x', 'y'],
            values: [
              [0.5, -0.5],
              [0.5, 0.5],
            ],
          },
        },
      },
      ranges: { salinity: { values: [1, 2, 3, 4] } },
    });
    if (typeof radius === 'string') throw new Error(radius);
    expect(radius.points).toEqual([
      [0.5, -0.5],
      [0.5, 0.5],
    ]);
    expect(valueAtPoint(radius, 'salinity', 1, 0)).toBe(3);
    const path = readCoverage({
      type: 'Coverage',
      domain: {
        domainType: 'Trajectory',
        axes: {
          composite: {
            coordinates: ['t', 'x', 'y'],
            values: [
              ['2026-08-01T00:00:00Z', -16.2, 48.5],
              ['2027-02-10T12:00:00Z', -15.1, 49.2],
            ],
          },
        },
      },
      ranges: { temperature: { values: [15.646, null] } },
    });
    if (typeof path === 'string') throw new Error(path);
    expect(path.points[1]).toEqual([-15.1, 49.2]);
    expect(path.pointTimes).toEqual(['2026-08-01T00:00:00Z', '2027-02-10T12:00:00Z']);
    expect(valueAtPoint(path, 'temperature', 0, 0)).toBe(15.646);
    expect(nullCount(path)).toBe(1);
    expect(
      readCoverage({
        type: 'Coverage',
        domain: { domainType: 'Trajectory', axes: { composite: { coordinates: ['x', 'y'] } } },
      }),
    ).toContain('not t, x, y');
  });

  test('[VV-14] the page\u2019s own distances: a degree of latitude, a circle and its box', () => {
    // One degree of latitude on the sphere of radius 6 371 008.8 m is 111.195 km.
    expect(distance([0.5, 0.5], [0.5, 1.5])).toBeCloseTo(111_195.08, 1);
    expect(distance([179.9, 0], [-179.9, 0])).toBeCloseTo(22_239.02, 1);
    for (const p of circle([-20, 55], 300_000))
      expect(distance([-20, 55], p)).toBeCloseTo(300_000, 3);
    const box = circleBox([0, 0], 111_195.08)!;
    expect(box[1]).toBeCloseTo(-1, 5);
    expect(box[2]).toBeCloseTo(1, 5);
    expect(circleBox([179.9, 0], 120_000)).toBeNull();
    expect(circleBox([0, 89.5], 120_000)).toBeNull();
    const c = readCoverage(grid);
    if (typeof c === 'string') throw new Error(c);
    // Of the six cells, only the one holding the place and its neighbour to the east.
    expect([...gridWithin(c, 'temperature', [0.9, 10.5], 80_000)]).toEqual([
      ['0.5 10.5', [1, 7]],
      ['1.5 10.5', [2, 8]],
    ]);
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

describe('depth levels', () => {
  const LEVELS = [0, 10, 30, 100];
  test('[VV-14] [FR-67] the page\u2019s own nearest-level rule meets every case of the specification', () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL('../../../docs/spec/reference-data/fixtures/depth-level.json', import.meta.url),
        'utf8',
      ),
    ) as {
      cases: {
        id: string;
        given: { levels: number[]; depth: number | null };
        expect: { result: number | null };
      }[];
    };
    expect(fixture.cases.length).toBeGreaterThan(10);
    for (const c of fixture.cases)
      expect(nearestLevel(c.given.levels, c.given.depth ?? NaN), c.id).toBe(c.expect.result);
  });
  test('[VV-14] the levels expected for a depth, a list or a range as typed', () => {
    expect(expectedLevels(LEVELS, '65')).toEqual([100]);
    expect(expectedLevels(LEVELS, '100,0,9')).toEqual([0, 10, 100]);
    expect(expectedLevels(LEVELS, '5/30')).toEqual([10, 30]);
    expect(expectedLevels(LEVELS, '40/90')).toBeNull();
    expect(expectedLevels(LEVELS, '30/10')).toBeNull();
    expect(expectedLevels(LEVELS, '250')).toBeNull();
    expect(expectedLevels(LEVELS, 'deep')).toBeNull();
    expect(expectedLevels(LEVELS, '')).toBeNull();
  });
  test('[VV-14] a depth typed is sent as z; none typed sends none', () => {
    expect(requestPath({ ...inputs, type: 'cube', depth: ' 10/100 ' })).toBe(
      '/collections/climatology/cube?bbox=-30,48,-12,60&z=10/100',
    );
    expect(requestPath({ ...inputs, type: 'cube' })).not.toContain('z=');
  });
  test('[VV-14] a grid with levels is read in t, z, y, x order; places carry their one level', () => {
    const grid = readCoverage({
      type: 'Coverage',
      domain: {
        domainType: 'Grid',
        axes: {
          x: { values: [0.5, 1.5] },
          y: { values: [10.5] },
          z: { values: [0, 30] },
          t: { values: ['2000-03-15T00:00:00Z', '2000-04-15T00:00:00Z'] },
        },
      },
      ranges: { temperature: { values: [1, 2, 3, 4, 5, 6, 7, 8] } },
    });
    if (typeof grid === 'string') throw new Error(grid);
    expect(grid.zs).toEqual([0, 30]);
    expect(valueAt(grid, 'temperature', 0, 0, 1)).toBe(2);
    expect(valueAt(grid, 'temperature', 0, 0, 1, 1)).toBe(4);
    expect(valueAt(grid, 'temperature', 1, 0, 0, 1)).toBe(7);
    const places = readCoverage({
      type: 'Coverage',
      domain: {
        domainType: 'Trajectory',
        axes: {
          composite: {
            coordinates: ['t', 'x', 'y', 'z'],
            values: [
              ['2000-03-15T00:00:00Z', 1, 2, 30],
              ['2000-03-15T00:00:00Z', 3, 4, 30],
            ],
          },
        },
      },
      ranges: { temperature: { values: [9, 8] } },
    });
    if (typeof places === 'string') throw new Error(places);
    expect(places.zs).toEqual([30]);
    expect(places.points).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(valueAtPoint(places, 'temperature', 0, 1)).toBe(8);
  });
});
