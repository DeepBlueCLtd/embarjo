/**
 * observations and the overview-level collections (contract §2.2, §2.3).
 */
import type { Cql2Expression } from '@embarjo/contracts';
import { fromIso, LEVELS, RAW_FILTER_MAX_SECONDS, ROW_LIMIT, toIso } from '@embarjo/contracts';
import type { MockCore } from '../core';
import type { Envelope } from '../cql2eval';
import { evaluate, validateFilter } from '../cql2eval';
import type { DatasetData, Level } from '../dataset';
import { buildLevel, lowerBound, upperBound } from '../dataset';
import type { Router } from '../http';
import { HttpError, json, readJson } from '../http';
import { arrowResponse, type ArrowColumn } from '../arrow';

export const OBSERVATION_COLLECTIONS = [
  'observations',
  ...LEVELS.map((l) => l.collection),
] as const;

export function parseDatetime(value: string | null): [number, number] {
  if (!value) return [-Infinity, Infinity];
  const parts = value.split('/');
  const t = (s: string | undefined, open: number) => {
    if (s === undefined || s === '' || s === '..') return open;
    const v = fromIso(s);
    if (Number.isNaN(v))
      throw new HttpError(
        400,
        'InvalidParameter',
        `datetime "${value}" is not an ISO 8601 instant or interval`,
      );
    return v;
  };
  if (parts.length === 1) {
    const x = t(parts[0], NaN);
    return [x, x];
  }
  return [t(parts[0], -Infinity), t(parts[1], Infinity)];
}

interface Query {
  dataset: string;
  variant: string | null;
  datetime: [number, number];
  properties: string[] | null;
  limit: number;
  offset: number;
  format: 'json' | 'arrow';
  rawFilter: boolean;
  filter: Cql2Expression | null;
}

async function parseQuery(
  core: MockCore,
  collection: string,
  req: Request,
  url: URL,
): Promise<Query> {
  const p = url.searchParams;
  const dataset = p.get('dataset');
  if (!dataset) throw new HttpError(400, 'MissingParameter', 'dataset is required');
  const limitRaw = p.get('limit');
  const limit = limitRaw === null ? 10_000 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > ROW_LIMIT) {
    throw new HttpError(400, 'InvalidParameter', `limit must be an integer from 1 to ${ROW_LIMIT}`);
  }
  const offset = Number(p.get('offset') ?? 0);
  const f = p.get('f') ?? 'json';
  if (f !== 'json' && f !== 'arrow')
    throw new HttpError(400, 'InvalidParameter', `f=${f} is not supported; use json or arrow`);
  const sortby = p.get('sortby');
  if (sortby && !['time', '+time', 'time,pack', '+time,+pack'].includes(sortby))
    throw new HttpError(400, 'InvalidParameter', 'only sortby=time (then pack) is supported');
  let filter: unknown = null;
  if (req.method === 'POST') {
    const lang = p.get('filter-lang');
    if (lang && lang !== 'cql2-json')
      throw new HttpError(400, 'InvalidParameter', 'POST bodies must be CQL2-JSON');
    filter = await readJson(req);
  } else if (p.get('filter')) {
    throw new HttpError(
      400,
      'UnsupportedFilterLanguage',
      'CQL2-text filters are for debugging on the real service; the mock accepts CQL2-JSON by POST',
    );
  }
  const rawFilter = p.get('raw-filter') === 'true';
  if (rawFilter && collection === 'observations')
    throw new HttpError(400, 'InvalidParameter', 'raw-filter applies to overview levels only');
  const record = core.state.datasets[dataset];
  if (!record || record.status === 'deleted_annotations_retained')
    throw new HttpError(404, 'NotFound', `dataset ${dataset} not found`);
  const known = new Set(['time', 'geometry', 'pack', ...Object.keys(record.parameters)]);
  const properties = p.get('properties')?.split(',').filter(Boolean) ?? null;
  for (const prop of properties ?? []) {
    if (!known.has(prop))
      throw new HttpError(
        400,
        'UnknownProperty',
        `property "${prop}" is not in dataset ${dataset}`,
      );
  }
  return {
    dataset,
    variant: p.get('variant'),
    datetime: parseDatetime(p.get('datetime')),
    properties,
    limit,
    offset,
    format: f,
    rawFilter,
    filter:
      filter === null
        ? null
        : validateFilter(filter, {
            temporal: false,
            known,
            text: new Set([
              'pack',
              ...Object.entries(record.parameters)
                .filter(([, v]) => v.kind === 'categorical' || v.kind === 'text')
                .map(([k]) => k),
            ]),
          }),
  };
}

async function loadData(core: MockCore, q: Query): Promise<DatasetData> {
  const record = core.state.datasets[q.dataset]!;
  if (q.variant && !record.variants.some((v) => v.id === q.variant)) {
    throw new HttpError(404, 'NotFound', `variant ${q.variant} not found in dataset ${q.dataset}`);
  }
  const data = await core.data(q.dataset, q.variant);
  if (!data) throw new HttpError(409, 'NotBuilt', `dataset ${q.dataset} has no built version yet`);
  return data;
}

const pos = (lon: number, lat: number): Envelope => ({
  type: 'set',
  values: new Set([`${lon},${lat}`]),
});

function rowLookup(data: DatasetData, i: number) {
  const r = data.rows;
  return (name: string): Envelope | undefined => {
    if (name === 'time') return { type: 'time', lo: r.time[i]!, hi: r.time[i]! };
    if (name === 'pack') return { type: 'set', values: new Set([r.pack[i]!]) };
    if (name === 'geometry') return pos(r.lon[i]!, r.lat[i]!);
    const n = r.numeric[name];
    if (n) return Number.isNaN(n[i]!) ? { type: 'null' } : { type: 'num', lo: n[i]!, hi: n[i]! };
    const t = r.text[name];
    if (t)
      return t[i] === null || t[i] === undefined
        ? { type: 'null' }
        : { type: 'set', values: new Set([t[i]!]) };
    return undefined;
  };
}

function bucketLookup(level: Level, g: number) {
  return (name: string): Envelope | undefined => {
    if (name === 'time')
      return { type: 'time', lo: level.start[g]!, hi: level.start[g]! + level.seconds - 1 };
    if (name === 'pack') return { type: 'set', values: new Set([level.pack[g]!]) };
    // Only the mean position is stored: the bucket's rows may lie anywhere.
    if (name === 'geometry') return { type: 'num', lo: -Infinity, hi: Infinity };
    const c = level.columns[name];
    if (!c) return undefined;
    const n = level.n[g]!;
    if (c.kind === 'continuous')
      return Number.isNaN(c.min[g]!)
        ? { type: 'null' }
        : { type: 'num', lo: c.min[g]!, hi: c.max[g]!, gaps: c.values[g]! < n };
    if (c.kind === 'circular')
      return Number.isNaN(c.cmean[g]!)
        ? { type: 'null' }
        : { type: 'num', lo: 0, hi: 360, gaps: c.values[g]! < n };
    const counted = Object.values(c.counts[g]!).reduce((a, b) => a + b, 0);
    const keys = Object.keys(c.counts[g]!);
    return keys.length
      ? { type: 'set', values: new Set(keys), gaps: counted < n }
      : { type: 'null' };
  };
}

export function registerObservations(router: Router, core: MockCore): void {
  for (const collection of OBSERVATION_COLLECTIONS) {
    const handler = async (req: Request, _p: unknown, url: URL) => {
      const q = await parseQuery(core, collection, req, url);
      const data = await loadData(core, q);
      return collection === 'observations'
        ? rawResponse(core, q, data, url)
        : levelResponse(q, data, collection, url);
    };
    router.add('GET', `/collections/${collection}/items`, handler);
    router.add('POST', `/collections/${collection}/items`, handler);
  }
}

function paramNames(core: MockCore, q: Query): string[] {
  const all = Object.keys(core.state.datasets[q.dataset]!.parameters);
  return (q.properties ?? all).filter((p) => p !== 'time' && p !== 'geometry' && p !== 'pack');
}

function nextLink(url: URL, q: Query, matched: number): { href: string; rel: string }[] {
  if (q.offset + q.limit >= matched) return [];
  const next = new URL(url);
  next.searchParams.set('offset', String(q.offset + q.limit));
  return [{ href: next.pathname + next.search, rel: 'next' }];
}

function rawResponse(core: MockCore, q: Query, data: DatasetData, url: URL): Response {
  const r = data.rows;
  const a = lowerBound(r.time, q.datetime[0]);
  const b = upperBound(r.time, q.datetime[1]);
  let idx: number[] = [];
  for (let i = a; i < b; i++)
    if (!q.filter || evaluate(q.filter, rowLookup(data, i)).could) idx.push(i);
  const matched = idx.length;
  idx = idx.slice(q.offset, q.offset + q.limit);
  const names = paramNames(core, q).filter((n) => r.numeric[n] || r.text[n]);
  const headers = { 'x-uuv-number-matched': String(matched) };
  if (q.format === 'arrow') {
    const cols: ArrowColumn[] = [
      { name: 'time', kind: 'time', values: idx.map((i) => r.time[i]!) },
      { name: 'pack', kind: 'text', values: idx.map((i) => r.pack[i]!) },
      { name: 'lon', kind: 'number', values: idx.map((i) => r.lon[i]!) },
      { name: 'lat', kind: 'number', values: idx.map((i) => r.lat[i]!) },
      ...names.map((n): ArrowColumn =>
        r.numeric[n]
          ? { name: n, kind: 'number', values: idx.map((i) => r.numeric[n]![i]!) }
          : { name: n, kind: 'text', values: idx.map((i) => r.text[n]![i] ?? null) },
      ),
    ];
    return arrowResponse(cols, headers);
  }
  const features = idx.map((i) => {
    const props: Record<string, unknown> = {
      dataset: q.dataset,
      pack: r.pack[i],
      time: toIso(r.time[i]!),
    };
    for (const n of names)
      props[n] = r.numeric[n] ? nanToNull(r.numeric[n]![i]!) : (r.text[n]![i] ?? null);
    return {
      type: 'Feature',
      id: `${q.dataset}:${r.pack[i]}:${r.time[i]}`,
      geometry: { type: 'Point', coordinates: [r.lon[i], r.lat[i]] },
      properties: props,
    };
  });
  return json(
    {
      type: 'FeatureCollection',
      features,
      numberMatched: matched,
      numberReturned: features.length,
      links: nextLink(url, q, matched),
    },
    200,
    headers,
  );
}

function levelResponse(q: Query, data: DatasetData, collection: string, url: URL): Response {
  const seconds = LEVELS.find((l) => l.collection === collection)!.seconds;
  let level = data.levels.find((l) => l.seconds === seconds)!;
  let mode: 'bucket' | 'exact' = 'bucket';
  if (q.filter && q.rawFilter) {
    // contract §2.3: filter raw rows first, then aggregate; only for short windows.
    // An open end is the trip's own end, so the window is never longer than the trip.
    const n = data.rows.time.length;
    const lo = n ? Math.max(q.datetime[0], data.rows.time[0]!) : 0;
    const hi = n ? Math.min(q.datetime[1], data.rows.time[n - 1]!) : 0;
    if (!(hi - lo <= RAW_FILTER_MAX_SECONDS)) {
      throw new HttpError(
        400,
        'WindowTooLong',
        `raw-filter is only offered for windows up to ${RAW_FILTER_MAX_SECONDS / 86400} days`,
      );
    }
    const r = data.rows;
    const a = lowerBound(r.time, q.datetime[0]);
    const b = upperBound(r.time, q.datetime[1]);
    const keep: number[] = [];
    for (let i = a; i < b; i++) if (evaluate(q.filter, rowLookup(data, i)).could) keep.push(i);
    const pick = <T>(arr: ArrayLike<T>) => keep.map((i) => arr[i]!);
    const subset = {
      time: Float64Array.from(pick(r.time)),
      pack: pick(r.pack),
      lat: Float64Array.from(pick(r.lat)),
      lon: Float64Array.from(pick(r.lon)),
      numeric: Object.fromEntries(
        Object.entries(r.numeric).map(([k, v]) => [k, Float64Array.from(pick(v))]),
      ),
      text: Object.fromEntries(Object.entries(r.text).map(([k, v]) => [k, pick(v)])),
    };
    const kinds = Object.fromEntries(Object.entries(level.columns).map(([k, c]) => [k, c.kind]));
    level = buildLevel(subset, kinds, seconds);
    mode = 'exact';
  }
  // Buckets that overlap the window: start - s < bucket start <= end, whole seconds or not.
  const a = upperBound(level.start, q.datetime[0] - seconds);
  const b = upperBound(level.start, q.datetime[1]);
  let idx: number[] = [];
  for (let g = a; g < b; g++) {
    if (mode === 'bucket' && q.filter && !evaluate(q.filter, bucketLookup(level, g)).could)
      continue;
    idx.push(g);
  }
  const matched = idx.length;
  idx = idx.slice(q.offset, q.offset + q.limit);
  const names = (q.properties ?? Object.keys(level.columns)).filter((n) => level.columns[n]);
  const headers = { 'x-uuv-filter-mode': mode, 'x-uuv-number-matched': String(matched) };
  if (q.format === 'arrow') {
    const cols: ArrowColumn[] = [
      { name: 'bucket_start', kind: 'time', values: idx.map((g) => level.start[g]!) },
      { name: 'pack', kind: 'text', values: idx.map((g) => level.pack[g]!) },
      { name: 'bucket_seconds', kind: 'int', values: idx.map(() => seconds) },
      { name: 'n', kind: 'int', values: idx.map((g) => level.n[g]!) },
      { name: 'lon', kind: 'number', values: idx.map((g) => level.lon[g]!) },
      { name: 'lat', kind: 'number', values: idx.map((g) => level.lat[g]!) },
    ];
    for (const n of names) {
      const c = level.columns[n]!;
      if (c.kind === 'continuous') {
        cols.push({ name: `${n}_min`, kind: 'number', values: idx.map((g) => c.min[g]!) });
        cols.push({ name: `${n}_max`, kind: 'number', values: idx.map((g) => c.max[g]!) });
        cols.push({ name: `${n}_mean`, kind: 'number', values: idx.map((g) => c.mean[g]!) });
      } else if (c.kind === 'circular') {
        cols.push({ name: `${n}_cmean`, kind: 'number', values: idx.map((g) => c.cmean[g]!) });
        cols.push({ name: `${n}_cspread`, kind: 'number', values: idx.map((g) => c.cspread[g]!) });
      } else {
        cols.push({ name: `${n}_mode`, kind: 'text', values: idx.map((g) => c.mode[g] ?? null) });
        cols.push({
          name: `${n}_counts`,
          kind: 'text',
          values: idx.map((g) => JSON.stringify(c.counts[g])),
        });
      }
    }
    return arrowResponse(cols, headers);
  }
  const features = idx.map((g) => {
    const props: Record<string, unknown> = {
      dataset: q.dataset,
      pack: level.pack[g],
      bucket_start: toIso(level.start[g]!),
      bucket_seconds: seconds,
      n: level.n[g],
    };
    for (const n of names) {
      const c = level.columns[n]!;
      if (c.kind === 'continuous') {
        props[`${n}_min`] = nanToNull(c.min[g]!);
        props[`${n}_max`] = nanToNull(c.max[g]!);
        props[`${n}_mean`] = nanToNull(c.mean[g]!);
      } else if (c.kind === 'circular') {
        props[`${n}_cmean`] = nanToNull(c.cmean[g]!);
        props[`${n}_cspread`] = nanToNull(c.cspread[g]!);
      } else {
        props[`${n}_mode`] = c.mode[g] ?? null;
        props[`${n}_counts`] = c.counts[g];
      }
    }
    return {
      type: 'Feature',
      id: `${q.dataset}:${level.pack[g]}:${seconds}:${level.start[g]}`,
      geometry: { type: 'Point', coordinates: [level.lon[g], level.lat[g]] },
      properties: props,
    };
  });
  return json(
    {
      type: 'FeatureCollection',
      features,
      numberMatched: matched,
      numberReturned: features.length,
      links: nextLink(url, q, matched),
    },
    200,
    headers,
  );
}

export const nanToNull = (x: number) => (Number.isNaN(x) ? null : x);
