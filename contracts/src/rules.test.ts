import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LEVELS,
  RECORDER_INTERVAL_SECONDS,
  ROW_LIMIT,
  chooseCollection,
  circularStats,
  fromIso,
  modeWithCounts,
  normaliseName,
} from './rules';
import { firstUnsupportedOperator } from './cql2';

const vec = (name: string) =>
  JSON.parse(readFileSync(new URL(`../vectors/${name}.json`, import.meta.url), 'utf8'));

describe('contract rules', () => {
  test('[AR-05] raw-or-level choice follows contract §6.3', () => {
    for (const [seconds, expected] of vec('resolution').cases) {
      expect(chooseCollection(seconds).collection, String(seconds)).toBe(expected);
    }
  });

  test('[FR-31] [FR-70] the resolution chosen is the finest that fits, or 1 h as the last resort', () => {
    // No expected collection is listed: the choice is checked against what it must
    // satisfy, for windows from a second to five years and one to eight packs.
    const options = [{ collection: 'observations', seconds: RECORDER_INTERVAL_SECONDS }, ...LEVELS];
    const items = (o: { seconds: number }, w: number, packs: number) =>
      (o.seconds === RECORDER_INTERVAL_SECONDS ? w : Math.ceil(w / o.seconds)) * packs;
    let state = 20261225;
    const next = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    const windows = [1, 199_999, 200_000, 200_001, 2_000_000, 2_000_001, 720_000_000, 720_000_001];
    for (let i = 0; i < 4000; i++)
      windows.push(Math.ceil(Math.exp(next() * Math.log(5 * 366 * 86_400))));
    const lastResort = new Set<number>();
    for (const w of windows) {
      for (let packs = 1; packs <= 8; packs++) {
        const got = chooseCollection(w, packs);
        const at = options.findIndex((o) => o.collection === got.collection);
        expect(got.bucketSeconds).toBe(options[at]!.seconds);
        for (const finer of options.slice(0, at))
          expect(items(finer, w, packs), `${w} s, ${packs} packs`).toBeGreaterThan(ROW_LIMIT);
        if (items(options[at]!, w, packs) > ROW_LIMIT) {
          expect(got.collection).toBe('observations-1h');
          lastResort.add(packs);
        }
      }
    }
    expect(lastResort.size).toBeGreaterThan(0);
  });

  test('[FR-23] parameter naming rule normalises CSV columns', () => {
    for (const [raw, expected] of vec('naming').cases) expect(normaliseName(raw)).toBe(expected);
  });

  test('[AR-05] circular mean and spread', () => {
    for (const c of vec('circular').cases) {
      expect(circularStats(c.in)).toEqual({ cmean: c.cmean, cspread: c.cspread });
    }
  });

  test('[AR-05] categorical mode with counts', () => {
    expect(modeWithCounts(['a', 'b', 'b', null, 'a', 'b'])).toEqual({
      mode: 'b',
      counts: { a: 2, b: 3 },
    });
    expect(modeWithCounts(['b', 'a'])).toEqual({ mode: 'a', counts: { a: 1, b: 1 } });
  });

  test('[FR-32] unsupported CQL2 operators are named', () => {
    for (const c of vec('cql2').cases.filter((c: { error?: string }) => c.error)) {
      expect(firstUnsupportedOperator(c.filter, false)).toBe(c.error);
    }
    expect(firstUnsupportedOperator({ op: 't_before', args: [] }, false)).toBe('t_before');
    expect(firstUnsupportedOperator({ op: 't_before', args: [] }, true)).toBeNull();
  });

  test('[FR-37] a date-time without a zone is UTC, whatever the local zone (OQ-14)', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      expect(fromIso('2026-03-02T06:00:00')).toBe(1772431200);
      expect(fromIso('2026-03-02T06:00:00Z')).toBe(1772431200);
      expect(fromIso('2026-03-02T07:00:00+01:00')).toBe(1772431200);
    } finally {
      process.env.TZ = saved;
    }
  });
});
