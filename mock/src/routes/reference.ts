/** Basemap collections (contract §2.7) and the climatology EDR collection (§2.8). */
import COASTLINE from '@embarjo/contracts/reference/ne-coastline.geojson?raw';
import LAND from '@embarjo/contracts/reference/ne-land.geojson?raw';
import { toIso } from '@embarjo/contracts';
import type { MockCore } from '../core';
import {
  CLIMATOLOGY_LEVELS,
  CLIMATOLOGY_VARIABLES,
  climatologyValue,
  nearestLevel,
} from '../climatology';
import type { Router } from '../http';
import { HttpError, json } from '../http';

const BASEMAPS: Record<string, string> = { 'ne-coastline': COASTLINE, 'ne-land': LAND };
const parsed = new Map<string, { features: unknown[] }>();

function basemap(id: string) {
  if (!parsed.has(id)) parsed.set(id, JSON.parse(BASEMAPS[id]!));
  return parsed.get(id)!;
}

const NUMBER = /^-?\d+(\.\d+)?$/;

function months(datetime: string | null): number[] {
  if (!datetime) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const parts = datetime.split('/').map((d) => (d === '..' ? NaN : new Date(d).getUTCMonth() + 1));
  if (parts.some((m) => Number.isNaN(m) && parts.length === 1))
    throw new HttpError(400, 'InvalidParameter', 'datetime must be an ISO time or interval');
  if (parts.length === 1) return [parts[0]!];
  const [a = 1, b = 12] = parts.map((m, i) => (Number.isNaN(m) ? (i === 0 ? 1 : 12) : m));
  const out: number[] = [];
  for (let m = a; ; m = (m % 12) + 1) {
    out.push(m);
    if (m === b || out.length === 12) break;
  }
  return out;
}

/** The vertical reference of the depth levels: metres below the sea surface, positive down. */
const VERTICAL = 'Depth below the sea surface in metres, positive down';

/**
 * The depth levels a query asks for with `z`, ascending (REF-22): one depth, a list
 * `a,b,c` (each takes the nearest level, as a lookup does) or a range `min/max` (the
 * levels within it, ends included). Without `z`: every level, or for a query that takes
 * `one` level, the shallowest.
 */
function depths(url: URL, one = false): number[] {
  const z = url.searchParams.get('z');
  const levels = CLIMATOLOGY_LEVELS;
  if (z === null) return one ? [levels[0]!] : [...levels];
  const listed = levels.join(', ');
  const parts = z.split('/');
  if (parts.length > 2 || !parts.every((p) => p.split(',').every((w) => NUMBER.test(w))))
    throw new HttpError(
      400,
      'InvalidParameter',
      'z must be one depth in metres, a list (a,b,c) or a range (min/max)',
    );
  let found: number[];
  if (parts.length === 2) {
    const [lo, hi] = parts.map(Number) as [number, number];
    if (z.includes(',') || lo > hi)
      throw new HttpError(400, 'InvalidParameter', 'a z range must be min/max');
    found = levels.filter((v) => v >= lo && v <= hi);
    if (!found.length)
      throw new HttpError(
        400,
        'InvalidParameter',
        `no depth level lies in ${z}; the levels are ${listed}`,
      );
  } else {
    const chosen = new Set<number>();
    for (const asked of z.split(',').map(Number)) {
      const level = nearestLevel(levels, asked);
      if (level === null)
        throw new HttpError(
          400,
          'InvalidParameter',
          `z ${asked} is below the deepest level; the levels are ${listed}`,
        );
      chosen.add(level);
    }
    found = levels.filter((v) => chosen.has(v));
  }
  if (one && found.length !== 1)
    throw new HttpError(400, 'InvalidParameter', 'this query type takes one depth level');
  return found;
}

/** The parameters a query asks for. */
function params(url: URL): string[] {
  const p = url.searchParams.get('parameter-name');
  const names = p ? p.split(',') : Object.keys(CLIMATOLOGY_VARIABLES);
  for (const n of names)
    if (!CLIMATOLOGY_VARIABLES[n])
      throw new HttpError(400, 'InvalidParameter', `unknown parameter ${n}`);
  return names;
}

function parameterDefs(names: string[]) {
  return Object.fromEntries(
    names.map((n) => [
      n,
      {
        type: 'Parameter',
        description: { en: CLIMATOLOGY_VARIABLES[n]!.title },
        unit: { symbol: CLIMATOLOGY_VARIABLES[n]!.unit },
        observedProperty: { label: { en: n } },
      },
    ]),
  );
}

const monthTime = (m: number) => `2000-${String(m).padStart(2, '0')}-15T00:00:00Z`;

function parsePoint(coords: string | null): [number, number] {
  const m = /^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$/i.exec(coords ?? '');
  if (!m) throw new HttpError(400, 'InvalidParameter', 'coords must be POINT(lon lat)');
  return [Number(m[1]), Number(m[2])];
}

function parsePolygonBbox(coords: string | null): [number, number, number, number] {
  const m = /^POLYGON\s*\(\((.+)\)\)$/i.exec(coords ?? '');
  if (!m) throw new HttpError(400, 'InvalidParameter', 'coords must be POLYGON((lon lat, ...))');
  const pts = m[1]!.split(',').map((p) => p.trim().split(/\s+/).map(Number) as [number, number]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Mean radius of the Earth, in metres: distances are great circles on this sphere. */
const EARTH_RADIUS_M = 6_371_008.8;
const UNITS: Record<string, number> = { km: 1000, m: 1, nmi: 1852 };
/** Latest time a path's point may carry (2100-01-01), in epoch seconds. */
const MAX_PATH_TIME = 4_102_444_800;
const MAX_CELLS = 500_000;

/** The distance of a radius query, in metres. */
function parseWithin(within: string | null, units: string | null): number {
  if (!within || !NUMBER.test(within) || Number(within) <= 0)
    throw new HttpError(400, 'InvalidParameter', 'within must be a number above zero');
  const metres = UNITS[units ?? ''];
  if (metres === undefined)
    throw new HttpError(400, 'InvalidParameter', 'within-units must be km, m or nmi');
  return Number(within) * metres;
}

/** A path's points, and whether each carries a time. */
function parseLine(coords: string | null): { timed: boolean; points: number[][] } {
  const m = /^LINESTRING\s*(M?)\s*\((.+)\)$/i.exec(coords ?? '');
  const bad = new HttpError(
    400,
    'InvalidParameter',
    'coords must be LINESTRING(lon lat, ...) or LINESTRINGM(lon lat seconds, ...), two points or more',
  );
  if (!m) throw bad;
  const timed = m[1] !== '';
  const points = m[2]!.split(',').map((part) => {
    const words = part.trim().split(/\s+/);
    if (words.length !== (timed ? 3 : 2) || !words.every((w) => NUMBER.test(w))) throw bad;
    return words.map(Number);
  });
  if (points.length < 2) throw bad;
  if (timed && points.some((p) => !(p[2]! >= 0 && p[2]! <= MAX_PATH_TIME)))
    throw new HttpError(400, 'InvalidParameter', "a point's time must lie between 1970 and 2100");
  return { timed, points };
}

/**
 * Centres (south to north, then west to east) of the 1° cells whose centre is at most
 * `metres` from the place, along a great circle.
 */
function cellsWithin(x: number, y: number, metres: number): [number, number][] {
  const rad = (d: number) => (d * Math.PI) / 180;
  const reach = (metres / EARTH_RADIUS_M) * (180 / Math.PI);
  const out: [number, number][] = [];
  const lat1 = rad(y);
  for (
    let cy = Math.max(-89.5, Math.floor(y - reach) + 0.5);
    cy <= 90 && cy <= y + reach + 0.5;
    cy++
  )
    for (let cx = -179.5; cx < 180; cx++) {
      const lat2 = rad(cy);
      const a =
        Math.sin((lat2 - lat1) / 2) ** 2 +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(rad(cx - x) / 2) ** 2;
      if (2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, a))) <= metres) out.push([cx, cy]);
    }
  return out;
}

function grid(bbox: [number, number, number, number], names: string[], ms: number[], zs: number[]) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = Math.floor(bbox[0]) + 0.5; x <= bbox[2] + 0.5; x++) xs.push(x);
  for (let y = Math.floor(bbox[1]) + 0.5; y <= bbox[3] + 0.5; y++) ys.push(y);
  if (xs.length * ys.length * ms.length * zs.length > MAX_CELLS)
    throw new HttpError(400, 'TooLarge', 'request covers too many cells');
  const ranges = Object.fromEntries(
    names.map((n) => {
      const values: number[] = [];
      for (const m of ms)
        for (const z of zs)
          for (const y of ys) for (const x of xs) values.push(climatologyValue(n, y, x, m, z));
      return [
        n,
        {
          type: 'NdArray',
          dataType: 'float',
          axisNames: ['t', 'z', 'y', 'x'],
          shape: [ms.length, zs.length, ys.length, xs.length],
          values,
        },
      ];
    }),
  );
  return {
    type: 'Coverage',
    domain: {
      type: 'Domain',
      domainType: 'Grid',
      axes: {
        x: { values: xs },
        y: { values: ys },
        z: { values: zs },
        t: { values: ms.map(monthTime) },
      },
      referencing: [],
    },
    parameters: parameterDefs(names),
    ranges,
  };
}

export function registerReference(router: Router, core: MockCore): void {
  for (const id of Object.keys(BASEMAPS)) {
    router.add('GET', `/collections/${id}/items`, () => {
      const fc = basemap(id);
      return json({
        type: 'FeatureCollection',
        features: fc.features,
        numberMatched: fc.features.length,
        numberReturned: fc.features.length,
        links: [],
      });
    });
  }
  router.add('GET', '/collections/climatology', () =>
    json({
      id: 'climatology',
      title: 'Climatology (synthetic in the mock)',
      extent: {
        spatial: { bbox: [[-180, -90, 180, 90]] },
        vertical: {
          interval: [[CLIMATOLOGY_LEVELS[0], CLIMATOLOGY_LEVELS[CLIMATOLOGY_LEVELS.length - 1]]],
          values: CLIMATOLOGY_LEVELS,
          vrs: VERTICAL,
        },
        temporal: {
          interval: [['2000-01-15T00:00:00Z', '2000-12-15T00:00:00Z']],
          values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(monthTime),
        },
      },
      'x-uuv-climatology-version': core.state.climatology.version,
      data_queries: { position: {}, radius: {}, area: {}, cube: {}, trajectory: {} },
      parameter_names: parameterDefs(Object.keys(CLIMATOLOGY_VARIABLES)),
      output_formats: ['CoverageJSON'],
      links: [{ href: '/collections/climatology', rel: 'self' }],
    }),
  );
  router.add('GET', '/collections/climatology/position', (_r, _p, url) => {
    const [x, y] = parsePoint(url.searchParams.get('coords'));
    const names = params(url);
    const zs = depths(url, true);
    const ms = months(url.searchParams.get('datetime'));
    return json({
      type: 'Coverage',
      domain: {
        type: 'Domain',
        domainType: 'PointSeries',
        axes: {
          x: { values: [x] },
          y: { values: [y] },
          z: { values: zs },
          t: { values: ms.map(monthTime) },
        },
        referencing: [],
      },
      parameters: parameterDefs(names),
      ranges: Object.fromEntries(
        names.map((n) => [
          n,
          {
            type: 'NdArray',
            dataType: 'float',
            axisNames: ['t'],
            shape: [ms.length],
            values: ms.map((m) => climatologyValue(n, y, x, m, zs[0]!)),
          },
        ]),
      ),
    });
  });
  router.add('GET', '/collections/climatology/radius', (_r, _p, url) => {
    const q = url.searchParams;
    const [x, y] = parsePoint(q.get('coords'));
    const metres = parseWithin(q.get('within'), q.get('within-units'));
    const names = params(url);
    const z = depths(url, true)[0]!;
    const ms = months(q.get('datetime'));
    const cells = cellsWithin(x, y, metres);
    if (cells.length * ms.length > MAX_CELLS)
      throw new HttpError(400, 'TooLarge', 'request covers too many cells');
    return json({
      type: 'Coverage',
      domain: {
        type: 'Domain',
        domainType: 'MultiPointSeries',
        axes: {
          t: { values: ms.map(monthTime) },
          composite: {
            dataType: 'tuple',
            coordinates: ['x', 'y', 'z'],
            values: cells.map(([cx, cy]) => [cx, cy, z]),
          },
        },
        referencing: [],
      },
      parameters: parameterDefs(names),
      ranges: Object.fromEntries(
        names.map((n) => [
          n,
          {
            type: 'NdArray',
            dataType: 'float',
            axisNames: ['t', 'composite'],
            shape: [ms.length, cells.length],
            values: ms.flatMap((m) => cells.map(([cx, cy]) => climatologyValue(n, cy, cx, m, z))),
          },
        ]),
      ),
    });
  });
  router.add('GET', '/collections/climatology/trajectory', (_r, _p, url) => {
    const q = url.searchParams;
    const { timed, points } = parseLine(q.get('coords'));
    const when = q.get('datetime');
    let ms: number[];
    let times: string[];
    if (timed) {
      if (when)
        throw new HttpError(
          400,
          'InvalidParameter',
          'datetime is not used when each point has a time',
        );
      times = points.map((p) => toIso(p[2]!));
      ms = points.map((p) => new Date(Math.floor(p[2]!) * 1000).getUTCMonth() + 1);
    } else {
      if (!when || when.includes('/'))
        throw new HttpError(
          400,
          'InvalidParameter',
          'a path without times needs datetime as one time',
        );
      const month = months(when)[0]!;
      ms = points.map(() => month);
      times = ms.map(monthTime);
    }
    const names = params(url);
    const z = depths(url, true)[0]!;
    if (points.length > MAX_CELLS)
      throw new HttpError(400, 'TooLarge', 'request covers too many cells');
    return json({
      type: 'Coverage',
      domain: {
        type: 'Domain',
        domainType: 'Trajectory',
        axes: {
          composite: {
            dataType: 'tuple',
            coordinates: ['t', 'x', 'y', 'z'],
            values: points.map((p, i) => [times[i], p[0], p[1], z]),
          },
        },
        referencing: [],
      },
      parameters: parameterDefs(names),
      ranges: Object.fromEntries(
        names.map((n) => [
          n,
          {
            type: 'NdArray',
            dataType: 'float',
            axisNames: ['composite'],
            shape: [points.length],
            values: points.map((p, i) => climatologyValue(n, p[1]!, p[0]!, ms[i]!, z)),
          },
        ]),
      ),
    });
  });
  router.add('GET', '/collections/climatology/area', (_r, _p, url) =>
    json(
      grid(
        parsePolygonBbox(url.searchParams.get('coords')),
        params(url),
        months(url.searchParams.get('datetime')),
        depths(url),
      ),
    ),
  );
  router.add('GET', '/collections/climatology/cube', (_r, _p, url) => {
    const bbox = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
    if (bbox.length !== 4 || bbox.some(Number.isNaN))
      throw new HttpError(
        400,
        'InvalidParameter',
        'bbox must be west,south,east,north: four numbers, no depths',
      );
    return json(
      grid(
        bbox as [number, number, number, number],
        params(url),
        months(url.searchParams.get('datetime')),
        depths(url),
      ),
    );
  });
}
