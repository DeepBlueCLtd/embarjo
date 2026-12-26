/** Annotation CSV text in the mock: the same numbers and shapes as the service writes. */
import { expect, test } from 'vitest';
import { csvNumber, wkt } from './routes/catalogue';

test('[FR-77] numbers are shortest, with no exponent and no decimal point when whole', () => {
  const cases: [number, string][] = [
    [48, '48'],
    [-16.5, '-16.5'],
    [0.00001, '0.00001'],
    [1e-7, '0.0000001'],
    [-1.5e-7, '-0.00000015'],
    [-0, '0'],
    [0.1 + 0.2, '0.30000000000000004'],
    [-179.999999, '-179.999999'],
  ];
  for (const [value, text] of cases) {
    expect(csvNumber(value)).toBe(text);
    expect(Number(text)).toBe(value === 0 ? 0 : value);
  }
  expect(csvNumber(null)).toBe('');
});

test('[FR-77] points, lines and polygons with holes are written as well-known text', () => {
  expect(wkt(null)).toBe('');
  expect(wkt({ type: 'Point', coordinates: [-16.2, 48] })).toBe('POINT (-16.2 48)');
  expect(
    wkt({
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1.5, 2],
      ],
    }),
  ).toBe('LINESTRING (0 0, 1.5 2)');
  expect(
    wkt({
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [4, 0],
          [4, 4],
          [0, 0],
        ],
        [
          [1, 1],
          [2, 1],
          [2, 2],
          [1, 1],
        ],
      ],
    }),
  ).toBe('POLYGON ((0 0, 4 0, 4 4, 0 0), (1 1, 2 1, 2 2, 1 1))');
});
