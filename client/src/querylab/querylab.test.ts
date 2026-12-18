import { describe, expect, it } from 'vitest';
import type { Group } from './model';
import {
  SAMPLES,
  evaluate,
  fits,
  group,
  insertBeside,
  rule,
  toCql2Json,
  toCql2Text,
  toSql,
  toggleNot,
} from './model';
import { ParseError, complete, parse } from './parse';
import { ROWS } from './data';

// Ids differ between trees; compare structure only.
const shape = (g: Group) => JSON.parse(JSON.stringify(g, (k, v) => (k === 'id' ? undefined : v)));

describe('query lab: one query tree, five editors [FR-32]', () => {
  it('round-trips every example through CQL2 text', () => {
    for (const s of SAMPLES) {
      const g = s.make();
      expect(shape(parse(toCql2Text(g)))).toEqual(shape(g));
    }
  });

  it('renders CQL2 text, CQL2-JSON and SQL that agree', () => {
    const g = SAMPLES[2]!.make();
    expect(toCql2Text(g)).toBe(
      "(sensor = 'Sonar' AND depth > 150) OR (temperature < 6 AND quality <> 'bad')",
    );
    expect(toSql(g)).toContain(`WHERE ("sensor" = 'Sonar' AND "depth" > 150) OR`);
    expect(toCql2Json(g)).toEqual({
      op: 'or',
      args: [
        {
          op: 'and',
          args: [
            { op: '=', args: [{ property: 'sensor' }, 'Sonar'] },
            { op: '>', args: [{ property: 'depth' }, 150] },
          ],
        },
        {
          op: 'and',
          args: [
            { op: '<', args: [{ property: 'temperature' }, 6] },
            { op: '<>', args: [{ property: 'quality' }, 'bad'] },
          ],
        },
      ],
    });
  });

  it('parses NOT, IS NOT NULL, NOT IN and precedence', () => {
    const g = parse("depth > 10 OR NOT sensor IN ('CTD') AND salinity IS NOT NULL");
    expect(toCql2Text(g)).toBe(
      "depth > 10 OR (NOT (sensor IN ('CTD')) AND NOT (salinity IS NULL))",
    );
  });

  it('points at errors', () => {
    const at = (src: string) => {
      try {
        parse(src);
      } catch (e) {
        return e instanceof ParseError ? [e.message, e.start] : e;
      }
      return null;
    };
    expect(at('dept > 3')).toEqual(['Unknown field “dept”', 0]);
    expect(at("depth > 'x'")).toEqual(['Depth needs a number', 8]);
    expect(at('depth > 3 sensor')).toEqual(['Expected AND or OR', 10]);
  });

  it('suggests fields, then operators, then values', () => {
    expect(complete('', 0).items.map((c) => c.label)).toContain('depth');
    expect(complete('sensor ', 7).items.map((c) => c.label)).toContain('IN');
    expect(complete("sensor = 'C", 11).items.map((c) => c.label)).toEqual(["'CTD'"]);
    expect(complete('depth > 3 ', 10).items.map((c) => c.label)).toEqual(['AND', 'OR', ')']);
  });

  it('uses SQL three-valued logic for missing values', () => {
    const row = { salinity: null, depth: 5 };
    expect(evaluate(rule('salinity', '>', '34'), row)).toBe(null);
    expect(evaluate(group('and', [rule('salinity', '>', '34')], true), row)).toBe(null);
    expect(evaluate(group('or', [rule('salinity', '>', '34'), rule('depth', '<', '9')]), row)).toBe(
      true,
    );
  });

  it('says which editors can show a query', () => {
    expect(fits('facets', SAMPLES[1]!.make()).ok).toBe(true);
    expect(fits('facets', SAMPLES[2]!.make()).ok).toBe(false);
    expect(fits('chips', SAMPLES[4]!.make()).note).toMatch(/one level/);
  });

  it('adds beside a rule and negates it', () => {
    const r = rule('depth', '>', '5');
    let g = group('and', [r]);
    g = insertBeside(g, r.id, 'or', rule('speed', '<', '1'));
    expect(toCql2Text(g)).toBe('depth > 5 OR speed < 1');
    g = toggleNot(g, g.children[0]!.id);
    expect(toCql2Text(g)).toBe('NOT (depth > 5 OR speed < 1)');
  });

  it('has the same synthetic rows on every load', () => {
    const n = ROWS.filter((r) => evaluate(SAMPLES[2]!.make(), r) === true).length;
    expect(ROWS).toHaveLength(2400);
    expect(n).toBeGreaterThan(50);
    expect(n).toBeLessThan(1500);
  });
});
