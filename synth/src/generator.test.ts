import { describe, expect, test } from 'vitest';
import { DEMO_TRIPS, HEADERS, generateTrip } from './index';

const spec = DEMO_TRIPS[0]!;

describe('synthetic trip generator', () => {
  const { files, truth } = generateTrip(spec);

  test('[V-04] [CON-03] files per sensor are numbered in sequence and repeat the header', () => {
    const ctd = files.filter((f) => f.sensor === 'ctd');
    expect(ctd.map((f) => f.name).slice(0, 3)).toEqual([
      'CTD_0001.csv',
      'CTD_0002.csv',
      'CTD_0003.csv',
    ]);
    for (const f of files) expect(f.text.split('\n')[0]).toBe(HEADERS[f.sensor].join(','));
  });

  test('[V-04] output is deterministic', () => {
    expect(generateTrip(spec).files[3]!.text).toBe(files[3]!.text);
  });

  test('[V-04] [FR-05] the nav sensor starts late', () => {
    const nav1 = files.find((f) => f.name === 'NAV_0001.csv')!;
    const firstTime = nav1.text.split('\n')[1]!.split(',')[0];
    expect(Date.parse(firstTime!) - Date.parse(spec.start)).toBe(95_000);
  });

  test('[V-04] [FR-06] awkward cases are recorded in the ground truth', () => {
    expect(truth.synthetic).toBe(true);
    expect(truth.awkward.gaps).toEqual([
      { sensor: 'ctd', after_file: 'CTD_0002.csv', seconds: 40 },
    ]);
    expect(truth.awkward.exactRepeats).toEqual([{ sensor: 'ctd', file: 'CTD_0005.csv', rows: 3 }]);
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
