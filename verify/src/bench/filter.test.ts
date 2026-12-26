/**
 * The filter bench's second method (VV-14), held to the specification's rules for
 * filters (SRD FR-32, FR-34, FR-66): three-valued
 * logic, missing values, arithmetic, areas with edges and holes, and buckets.
 */
import { describe, expect, test } from 'vitest';
import { caseRow, CASES_START, casesTrip, LEG_SECONDS, LEGS } from './casesTrip';
import {
  areaExpression,
  bucketOf,
  compareBuckets,
  compareReadings,
  conditionExpression,
  evaluate,
  filterOf,
  inArea,
  inRing,
  NotChecked,
  readBuckets,
  readReadings,
  type Bucket,
  type Condition,
  type Reading,
} from './filter';
import { CASES } from './filterCases';

const start = Date.parse(CASES_START) / 1000;
/** The bench's trip as the service would return it, built from the generator. */
const all: Reading[] = ([1, 2] as const).flatMap((pack) =>
  Array.from({ length: LEGS * LEG_SECONDS }, (_, second) => {
    const r = caseRow(pack, second);
    return {
      id: `d:pack${pack}:${start + second}`,
      pack: `pack${pack}`,
      time: start + second,
      lon: r.lon,
      lat: r.lat,
      values: { temperature: r.temperature, depth: r.depth, speed: r.speed, mode: r.mode },
    };
  }),
);
const numeric = (name: string) => name !== 'mode';
const filterFor = (id: string) => {
  const c = CASES.find((x) => x.id === id)!;
  return filterOf({ conditions: c.conditions, area: c.area, join: c.join ?? 'and' }, numeric);
};
const kept = (filter: unknown) => all.filter((r) => evaluate(filter, r) === true);
const reading = (values: Reading['values'], lon = 0, lat = 0): Reading => ({
  id: 'x',
  pack: 'pack1',
  time: 0,
  lon,
  lat,
  values,
});
const p = (name: string) => ({ property: name });

describe('the synthetic trip made for the bench', () => {
  test('[VV-14] two files of 1800 readings on the lattice, with the awkward values', () => {
    const files = casesTrip();
    expect(files.map((f) => f.name)).toEqual(['PACK1_0001.csv', 'PACK2_0001.csv']);
    for (const f of files) expect(f.text.trim().split('\n')).toHaveLength(1801);
    expect(files[0]!.text.split('\n')[1]).toBe(
      '2026-05-04T09:00:00Z,48.5000,-16.2000,11.000,43.000,40.40,90.00,0.000,40.00,hold',
    );
    // An empty field is a missing value.
    expect(files[0]!.text.split('\n')[401]).toMatch(/^2026-05-04T09:06:40Z,48\.5100,-16\.1000,,/);
    expect(all.filter((r) => r.values.temperature === null)).toHaveLength(78);
    expect(all.filter((r) => r.values.speed === 0)).toHaveLength(60);
  });
});

describe('the filter the choices make', () => {
  const c: Condition = {
    parameter: 'depth',
    over: 'speed',
    operator: '>',
    value: '30',
    value2: '',
    not: true,
  };
  test('[VV-14] a condition, its division, its opposite, and what is left incomplete', () => {
    expect(conditionExpression(c, true)).toEqual({
      op: 'not',
      args: [{ op: '>', args: [{ op: '/', args: [p('depth'), p('speed')] }, 30] }],
    });
    expect(conditionExpression({ ...c, value: '' }, true)).toBeNull();
    expect(
      conditionExpression({ ...c, operator: 'between', value2: '40', not: false, over: '' }, true),
    ).toEqual({
      op: 'between',
      args: [p('depth'), 30, 40],
    });
    expect(
      conditionExpression(
        { ...c, parameter: 'mode', operator: '=', value: 'hold', not: false },
        false,
      ),
    ).toEqual({
      op: '=',
      args: [p('mode'), 'hold'],
    });
    expect(conditionExpression({ ...c, operator: 'missing', not: false, over: '' }, true)).toEqual({
      op: 'isNull',
      args: [p('depth')],
    });
  });
  test('[VV-14] a box in west, south, east, north order; a shape closed, with its hole', () => {
    expect(areaExpression(CASES.find((x) => x.id === 'edge')!.area)).toEqual({
      op: 's_intersects',
      args: [p('geometry'), { bbox: [-16.15, 48.51, -16.1, 48.53] }],
    });
    const shape = areaExpression(CASES.find((x) => x.id === 'hole')!.area)!;
    const rings = (shape.args[1] as { coordinates: number[][][] }).coordinates;
    expect(rings).toHaveLength(2);
    expect(rings[0]![0]).toEqual(rings[0]![4]);
    expect(
      areaExpression({
        kind: 'shape',
        box: [],
        outer: [
          [0, 0],
          [1, 1],
        ],
        hole: [],
      }),
    ).toBeNull();
    expect(
      filterOf(
        { conditions: [], area: { kind: 'none', box: [], outer: [], hole: [] }, join: 'and' },
        numeric,
      ),
    ).toBeNull();
    expect(
      filterOf(
        {
          conditions: [c, { ...c, not: false }],
          area: { kind: 'none', box: [], outer: [], hole: [] },
          join: 'or',
        },
        numeric,
      )!.op,
    ).toBe('or');
  });
});

describe('the second method, by the specification\u2019s rules', () => {
  test('[VV-14] [FR-32] a comparison with a missing value is unknown, under not as well', () => {
    const r = reading({ depth: null, temperature: 12 });
    expect(evaluate({ op: '>', args: [p('depth'), 20] }, r)).toBeNull();
    expect(evaluate({ op: 'not', args: [{ op: '>', args: [p('depth'), 20] }] }, r)).toBeNull();
    expect(evaluate({ op: 'isNull', args: [p('depth')] }, r)).toBe(true);
    expect(
      evaluate(
        {
          op: 'and',
          args: [
            { op: '>', args: [p('depth'), 20] },
            { op: '<', args: [p('temperature'), 0] },
          ],
        },
        r,
      ),
    ).toBe(false);
    expect(
      evaluate(
        {
          op: 'or',
          args: [
            { op: '>', args: [p('depth'), 20] },
            { op: '>', args: [p('temperature'), 0] },
          ],
        },
        r,
      ),
    ).toBe(true);
    expect(
      evaluate(
        {
          op: 'or',
          args: [
            { op: '>', args: [p('depth'), 20] },
            { op: '<', args: [p('temperature'), 0] },
          ],
        },
        r,
      ),
    ).toBeNull();
    expect(evaluate({ op: 'between', args: [p('temperature'), 12, 12] }, r)).toBe(true);
    expect(evaluate({ op: 'in', args: [p('temperature'), [11, 12]] }, r)).toBe(true);
    expect(evaluate({ op: '=', args: [p('temperature'), '12'] }, r)).toBe(false);
  });
  test('[VV-14] [FR-32] dividing by zero gives no value', () => {
    const r = reading({ depth: 40, speed: 0 });
    const ratio = { op: '/', args: [p('depth'), p('speed')] };
    expect(evaluate({ op: '>', args: [ratio, 30] }, r)).toBeNull();
    expect(evaluate({ op: '<=', args: [ratio, 30] }, r)).toBeNull();
    expect(evaluate({ op: '>', args: [{ op: '*', args: [p('depth'), 2] }, 79] }, r)).toBe(true);
  });
  test('[VV-14] [FR-32] an edge is inside an area; inside a hole is out, its edge is in', () => {
    const square: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ];
    const hole: [number, number][] = [
      [1, 1],
      [3, 1],
      [3, 3],
      [1, 3],
    ];
    expect(inRing(square, [4, 2])).toBe('edge');
    expect(inRing(square, [2, 2])).toBe('inside');
    expect(inRing(square, [5, 2])).toBe('outside');
    const area = { type: 'Polygon', coordinates: [square, hole] };
    expect(inArea(area, [0.5, 0.5])).toBe(true);
    expect(inArea(area, [0, 2])).toBe(true);
    expect(inArea(area, [2, 2])).toBe(false);
    expect(inArea(area, [1, 2])).toBe(true);
    expect(inArea({ bbox: [0, 0, 4, 4] }, [4, 4])).toBe(true);
    expect(inArea({ bbox: [0, 0, 4, 4] }, [4.0001, 4])).toBe(false);
    expect(inArea({ type: 'Point', coordinates: [0, 0] }, [0, 0])).toBe(false);
  });
  test('[VV-14] what it does not work out, it says', () => {
    expect(() =>
      evaluate({ op: 'like', args: [p('mode'), 's%'] }, reading({ mode: 'survey' })),
    ).toThrow(NotChecked);
    expect(() => evaluate({ op: '>', args: [p('oxygen'), 1] }, reading({}))).toThrow(NotChecked);
    expect(compareReadings({ op: 'like', args: [p('mode'), 's%'] }, all, []).agrees).toBeNull();
  });
});

describe('the ready-made cases on the bench\u2019s trip, counted from how the trip is made', () => {
  test('[VV-14] [FR-32] the box keeps three legs of pack 1 and two of pack 2, edges included', () => {
    // 101 readings from 16.15 W to 16.10 W on each leg that lies in or on the box.
    const k = kept(filterFor('edge'));
    expect(k.filter((r) => r.pack === 'pack1')).toHaveLength(303);
    expect(k.filter((r) => r.pack === 'pack2')).toHaveLength(202);
  });
  test('[VV-14] [FR-32] missing values and zero divisors are dropped by a filter and its opposite', () => {
    const above = { op: '>', args: [p('temperature'), 11.5] };
    expect(kept(above).length + kept(filterFor('missing')).length).toBe(3600 - 78);
    const ratio = filterFor('zero')!;
    expect(kept(ratio).length + kept({ op: 'not', args: [ratio] }).length).toBe(3600 - 60);
  });
  test('[VV-14] the hole drops what is strictly inside it', () => {
    const k = new Set(kept(filterFor('hole')).map((r) => r.id));
    const at = (lon: number, lat: number) => all.find((r) => r.lon === lon && r.lat === lat)!;
    expect(k.has(at(-16.12, 48.52).id)).toBe(false);
    expect(k.has(at(-16.15, 48.52).id)).toBe(true);
    expect(k.has(at(-16.16, 48.52).id)).toBe(true);
  });
});

describe('comparing the service\u2019s answer with the second method', () => {
  const filter = { op: 'isNull', args: [p('temperature')] };
  const mine = kept(filter);
  const buckets = (seconds: number, rows: Reading[]): Bucket[] => {
    const counts = new Map<string, number>();
    for (const r of rows)
      counts.set(bucketOf(r, seconds), (counts.get(bucketOf(r, seconds)) ?? 0) + 1);
    return [...counts].map(([key, n]) => ({
      pack: key.split(' ')[0]!,
      start: Number(key.split(' ')[1]),
      n,
      lon: 0,
      lat: 0,
    }));
  };
  test('[VV-14] readings: the same set agrees; one more or one fewer is named', () => {
    const ids = mine.map((r) => r.id);
    expect(compareReadings(filter, all, ids).agrees).toBe(true);
    const extra = compareReadings(filter, all, [...ids, all[0]!.id]);
    expect(extra.agrees).toBe(false);
    expect(extra.onlyService).toEqual([all[0]!.id]);
    expect(compareReadings(filter, all, ids.slice(1)).onlyPage).toEqual([ids[0]]);
  });
  test('[VV-14] [FR-34] [FR-66] buckets: exact must be the matching buckets with their counts; by bucket may keep more, never fewer', () => {
    const exact = buckets(60, mine);
    expect(exact).toHaveLength(20);
    expect(compareBuckets(filter, all, exact, 60, 'exact').agrees).toBe(true);
    const miscounted = exact.map((b, i) => (i ? b : { ...b, n: b.n + 1 }));
    expect(compareBuckets(filter, all, miscounted, 60, 'exact').agrees).toBe(false);
    const every = buckets(60, all);
    const over = compareBuckets(filter, all, every, 60, 'bucket');
    expect(over.agrees).toBe(true);
    expect(over.onlyService).toHaveLength(40);
    const under = compareBuckets(filter, all, exact.slice(1), 60, 'bucket');
    expect(under.agrees).toBe(false);
    expect(under.onlyPage).toHaveLength(1);
  });
});

describe('reading replies', () => {
  test('[VV-14] readings and buckets are read from GeoJSON features', () => {
    const [r] = readReadings({
      features: [
        {
          id: 'd:pack1:10',
          geometry: { coordinates: [-16.2, 48.5] },
          properties: {
            dataset: 'd',
            pack: 'pack1',
            time: '1970-01-01T00:00:10Z',
            depth: 4,
            mode: null,
          },
        },
      ],
    });
    expect(r).toEqual({
      id: 'd:pack1:10',
      pack: 'pack1',
      time: 10,
      lon: -16.2,
      lat: 48.5,
      values: { depth: 4, mode: null },
    });
    expect(
      readBuckets({
        features: [
          {
            geometry: { coordinates: [1, 2] },
            properties: { pack: 'pack2', bucket_start: '1970-01-01T00:01:00Z', n: 7 },
          },
        ],
      }),
    ).toEqual([{ pack: 'pack2', start: 60, n: 7, lon: 1, lat: 2 }]);
  });
});
