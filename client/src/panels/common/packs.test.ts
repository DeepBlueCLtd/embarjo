import { describe, expect, it } from 'vitest';
import type { Columns } from '../../api/api';
import { buildPackAligned } from '../plot/TimeSeries';
import { keepPacks, rowsByPack, shownPacks } from './packs';

const cols = (time: number[], pack: string[], v: number[]): Columns => ({
  length: time.length,
  time: Float64Array.from(time),
  lon: new Float64Array(time.length),
  lat: new Float64Array(time.length),
  numeric: { v: Float64Array.from(v) },
  text: { pack },
});

describe('sensor packs in panels [FR-05] [FR-35]', () => {
  const c = cols([0, 0, 1, 1, 2], ['pack1', 'pack2', 'pack1', 'pack2', 'pack1'], [1, 10, 2, 20, 3]);

  it('splits rows by pack in id order', () => {
    const m = rowsByPack(c);
    expect([...m.keys()]).toEqual(['pack1', 'pack2']);
    expect([...m.get('pack2')!]).toEqual([1, 3]);
  });

  it('keeps only the shown packs; all packs when the choice no longer applies', () => {
    expect([...keepPacks(c, ['pack2']).numeric.v!]).toEqual([10, 20]);
    expect(keepPacks(c, ['pack1', 'pack2'])).toBe(c);
    expect(shownPacks(['pack1', 'pack2'], ['pack9'])).toEqual(['pack1', 'pack2']);
    expect(shownPacks(['pack1', 'pack2'], null)).toEqual(['pack1', 'pack2']);
  });

  it('puts packs on one time axis without breaking lines where another pack has no reading [FR-32]', () => {
    const [x, a, b] = buildPackAligned([
      { time: Float64Array.from([0, 1, 2]), cols: [Float64Array.from([1, 2, 3])] },
      { time: Float64Array.from([0.5, 1.5]), cols: [Float64Array.from([10, 20])] },
    ]);
    expect(x).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(a).toEqual([1, undefined, 2, undefined, 3]);
    expect(b).toEqual([undefined, 10, undefined, 20, undefined]);
  });
});
