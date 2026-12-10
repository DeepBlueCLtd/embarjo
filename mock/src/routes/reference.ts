/** Basemap collections (contract §2.7) and the climatology EDR collection (§2.8). */
import COASTLINE from '@embarjo/contracts/reference/ne-coastline.geojson?raw';
import LAND from '@embarjo/contracts/reference/ne-land.geojson?raw';
import type { MockCore } from '../core';
import { CLIMATOLOGY_VARIABLES, climatologyValue } from '../climatology';
import type { Router } from '../http';
import { HttpError, json } from '../http';

const BASEMAPS: Record<string, string> = { 'ne-coastline': COASTLINE, 'ne-land': LAND };
const parsed = new Map<string, { features: unknown[] }>();

function basemap(id: string) {
  if (!parsed.has(id)) parsed.set(id, JSON.parse(BASEMAPS[id]!));
  return parsed.get(id)!;
}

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

function grid(bbox: [number, number, number, number], names: string[], ms: number[]) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = Math.floor(bbox[0]) + 0.5; x <= bbox[2] + 0.5; x++) xs.push(x);
  for (let y = Math.floor(bbox[1]) + 0.5; y <= bbox[3] + 0.5; y++) ys.push(y);
  if (xs.length * ys.length * ms.length > 500_000)
    throw new HttpError(400, 'TooLarge', 'request covers too many cells');
  const ranges = Object.fromEntries(
    names.map((n) => {
      const values: number[] = [];
      for (const m of ms)
        for (const y of ys) for (const x of xs) values.push(climatologyValue(n, y, x, m));
      return [
        n,
        {
          type: 'NdArray',
          dataType: 'float',
          axisNames: ['t', 'y', 'x'],
          shape: [ms.length, ys.length, xs.length],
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
      axes: { x: { values: xs }, y: { values: ys }, t: { values: ms.map(monthTime) } },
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
        temporal: {
          interval: [['2000-01-15T00:00:00Z', '2000-12-15T00:00:00Z']],
          values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(monthTime),
        },
      },
      'x-uuv-climatology-version': core.state.climatology.version,
      data_queries: { position: {}, area: {}, cube: {} },
      parameter_names: parameterDefs(Object.keys(CLIMATOLOGY_VARIABLES)),
      output_formats: ['CoverageJSON'],
      links: [{ href: '/collections/climatology', rel: 'self' }],
    }),
  );
  router.add('GET', '/collections/climatology/position', (_r, _p, url) => {
    const [x, y] = parsePoint(url.searchParams.get('coords'));
    const names = params(url);
    const ms = months(url.searchParams.get('datetime'));
    return json({
      type: 'Coverage',
      domain: {
        type: 'Domain',
        domainType: 'PointSeries',
        axes: { x: { values: [x] }, y: { values: [y] }, t: { values: ms.map(monthTime) } },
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
            values: ms.map((m) => climatologyValue(n, y, x, m)),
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
      ),
    ),
  );
  router.add('GET', '/collections/climatology/cube', (_r, _p, url) => {
    const bbox = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
    if (bbox.length !== 4 || bbox.some(Number.isNaN))
      throw new HttpError(400, 'InvalidParameter', 'bbox must be west,south,east,north');
    return json(
      grid(
        bbox as [number, number, number, number],
        params(url),
        months(url.searchParams.get('datetime')),
      ),
    );
  });
}
