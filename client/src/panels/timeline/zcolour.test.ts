import { describe, expect, it } from 'vitest';
import { zStops } from './zcolour';

describe('timeline lines coloured by a third parameter [FR-35] [FR-37]', () => {
  it('gives each reading the colour of its Z value on the shared scale', () => {
    const stops = zStops([0, 10, 20], [0, 5, 10], [0, 10]);
    expect(stops.map((s) => s.t)).toEqual([0, 10, 20]);
    expect(stops[0]!.colour).toBe('rgb(68,1,84)');
    expect(stops[2]!.colour).toBe('rgb(253,231,37)');
  });
  it('shows a missing Z value as grey', () => {
    expect(zStops([0], [NaN], [0, 10])[0]!.colour).toBe('#888888');
  });
  it('thins long series to a bounded number of stops', () => {
    const time = Float64Array.from({ length: 10_000 }, (_, i) => i);
    expect(zStops(time, time, [0, 9999], 256).length).toBeLessThanOrEqual(256);
  });
  it('copes with a Z that never varies', () => {
    expect(zStops([0, 1], [3, 3], [3, 3])).toHaveLength(2);
  });
});
