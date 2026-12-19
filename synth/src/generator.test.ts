import { describe, expect, test } from 'vitest';
import { DEMO_TRIPS, HEADER, generateTrip } from './index';

const spec = DEMO_TRIPS[0]!;

describe('synthetic trip generator', () => {
  const { files, truth } = generateTrip(spec);

  test('[V-04] [CON-03] files per pack are numbered in sequence; every pack has one header', () => {
    expect([...new Set(files.map((f) => f.pack))]).toEqual(['pack1', 'pack2', 'pack3']);
    const first = files.filter((f) => f.pack === 'pack1');
    expect(first.map((f) => f.name).slice(0, 3)).toEqual([
      'PACK1_0001.csv',
      'PACK1_0002.csv',
      'PACK1_0003.csv',
    ]);
    for (const f of files) expect(f.text.split('\n')[0]).toBe(HEADER.join(','));
  });

  test('[V-04] [CON-03] a pack may run a fraction of a second behind', () => {
    const p2 = files.find((f) => f.name === 'PACK2_0001.csv')!;
    expect(p2.text.split('\n')[1]!.split(',')[0]).toBe('2026-03-02T06:00:00.400Z');
  });

  test('[V-04] output is deterministic', () => {
    expect(generateTrip(spec).files[3]!.text).toBe(files[3]!.text);
  });

  test('[V-04] [FR-05] the last pack starts late', () => {
    const p3 = files.find((f) => f.name === 'PACK3_0001.csv')!;
    const firstTime = p3.text.split('\n')[1]!.split(',')[0];
    expect(Date.parse(firstTime!) - Date.parse(spec.start)).toBe(95_000);
    expect(truth.awkward.lateStart).toEqual({ pack: 'pack3', seconds: 95 });
  });

  test('[V-04] [FR-06] awkward cases are recorded in the ground truth', () => {
    expect(truth.synthetic).toBe(true);
    expect(truth.awkward.gaps).toEqual([
      { pack: 'pack1', after_file: 'PACK1_0002.csv', seconds: 40 },
    ]);
    expect(truth.awkward.exactRepeats).toEqual([
      { pack: 'pack1', file: 'PACK1_0005.csv', rows: 3 },
    ]);
    expect(truth.awkward.quarantined).toHaveLength(3);
    const q = truth.awkward.quarantined[0]!;
    const file = files.find((f) => f.name === q.file)!;
    expect(file.text.split('\n')[q.line - 1]).toContain('abc');
  });

  test('[D-12] planted fronts show as temperature steps', () => {
    expect(truth.fronts).toHaveLength(2);
    expect(truth.fronts[0]!.deltaT).toBeLessThan(0);
  });
});
