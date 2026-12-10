import { describe, expect, it } from 'vitest';
import { histogram, sliderExpr } from './histogram';

describe('slider panel [FR-33]', () => {
  it('bins values and counts missing ones [FR-33]', () => {
    const h = histogram([0, 1, 2, 3, NaN], 4)!;
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(h.missing).toBe(1);
    expect(histogram([NaN])).toBeNull();
  });

  it('builds the chip expression for open and closed ranges [FR-33]', () => {
    expect(sliderExpr('t', 1, 2)).toEqual({ op: 'between', args: [{ property: 't' }, 1, 2] });
    expect(sliderExpr('t', 1, null)).toEqual({ op: '>=', args: [{ property: 't' }, 1] });
    expect(sliderExpr('t', null, null)).toBeNull();
  });
});
