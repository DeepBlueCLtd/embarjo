import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { chooseCollection, circularStats, modeWithCounts, normaliseName } from './rules';
import { firstUnsupportedOperator } from './cql2';

const vec = (name: string) =>
  JSON.parse(readFileSync(new URL(`../vectors/${name}.json`, import.meta.url), 'utf8'));

describe('contract rules', () => {
  test('[AR-05] raw-or-level choice follows contract §6.3', () => {
    for (const [seconds, expected] of vec('resolution').cases) {
      expect(chooseCollection(seconds).collection, String(seconds)).toBe(expected);
    }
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
});
