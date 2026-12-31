/**
 * Typed calls to the API contract over the transport. The data layer and the panels use
 * only these functions; they never build requests themselves.
 */
import type {
  AnnotationInput,
  AnnotationProperties,
  Cql2Expression,
  DatasetProperties,
  Feature,
  FeatureCollection,
  FsListResult,
  Geometry,
  JobInfo,
  ModelRegistryProperties,
  Queryables,
  SystemStatus,
  TagProperties,
  Transport,
  TripPreviewResult,
} from '@embarjo/contracts';
import { ORIGIN } from '@embarjo/contracts';
import { tableFromIPC } from 'apache-arrow';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    description: string,
  ) {
    super(description);
  }
}

let transport: Transport | null = null;
export function setTransport(t: Transport): void {
  transport = t;
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, string | number | undefined | null>,
): Promise<Response> {
  if (!transport) throw new Error('transport not set');
  const url = new URL(path, ORIGIN);
  for (const [k, v] of Object.entries(query ?? {}))
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await transport(new Request(url, init));
  if (!res.ok) {
    let code = 'HttpError';
    let description = `${method} ${url.pathname} failed with ${res.status}`;
    try {
      const err = (await res.json()) as { code?: string; description?: string };
      code = err.code ?? code;
      description = err.description ?? description;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, code, description);
  }
  return res;
}

const getJson = async <T>(
  path: string,
  query?: Record<string, string | number | undefined | null>,
) => (await send('GET', path, undefined, query)).json() as Promise<T>;

export type JobOrResult<T> = { job: JobInfo } | { result: T };

export async function execute<T = unknown>(
  process: string,
  inputs: Record<string, unknown>,
): Promise<JobOrResult<T>> {
  const res = await send('POST', `/processes/${process}/execution`, { inputs });
  const body = await res.json();
  if (res.status !== 201) return { result: body as T };
  startedJobs.add((body as JobInfo).jobID);
  return { job: body as JobInfo };
}

/**
 * Jobs this client started and has not yet seen end. The sync loop follows each to its
 * end, so that a job that fails without changing its dataset is still reported (FR-19).
 */
export const startedJobs = new Set<string>();

export async function executeSync<T>(
  process: string,
  inputs: Record<string, unknown> = {},
): Promise<T> {
  const r = await execute<T>(process, inputs);
  if ('job' in r) throw new Error(`${process} unexpectedly ran asynchronously`);
  return r.result;
}

export const getJob = (id: string) => getJson<JobInfo>(`/jobs/${id}`);
export const cancelJob = async (id: string) =>
  (await send('DELETE', `/jobs/${id}`)).json() as Promise<JobInfo>;

export const listDatasets = async () =>
  (await getJson<FeatureCollection<DatasetProperties>>('/collections/datasets/items')).features;
export const getDataset = (id: string) =>
  getJson<Feature<DatasetProperties>>(`/collections/datasets/items/${id}`);
export const getQueryables = (dataset: string) =>
  getJson<Queryables>('/collections/observations/queryables', { dataset });
export const getConformance = () => getJson<{ conformsTo: string[] }>('/conformance');
export const systemStatus = () => executeSync<SystemStatus>('system-status');
export const fsList = (path?: string) => executeSync<FsListResult>('fs-list', path ? { path } : {});
export const tripPreview = (folder: string) =>
  executeSync<TripPreviewResult>('trip-preview', { folder });
export const listModels = async () =>
  (
    await getJson<FeatureCollection<ModelRegistryProperties>>('/collections/models/items')
  ).features.map((f) => f.properties);
export const listTags = async () =>
  (await getJson<FeatureCollection<TagProperties>>('/collections/tags/items')).features.map(
    (f) => f.properties,
  );

export type AnnotationFeature = Feature<AnnotationProperties>;
export async function listAnnotations(
  dataset: string,
  variant: string | null,
): Promise<AnnotationFeature[]> {
  return (
    await getJson<FeatureCollection<AnnotationProperties>>('/collections/annotations/items', {
      dataset,
      variant,
      limit: 100000,
    })
  ).features;
}
export async function createAnnotation(body: AnnotationInput): Promise<AnnotationFeature> {
  return (await send('POST', '/collections/annotations/items', body)).json();
}
export async function replaceAnnotation(
  id: string,
  body: AnnotationInput,
): Promise<AnnotationFeature> {
  return (await send('PUT', `/collections/annotations/items/${id}`, body)).json();
}
export async function deleteAnnotation(id: string): Promise<void> {
  await send('DELETE', `/collections/annotations/items/${id}`);
}
export async function exportAnnotations(dataset: string, format: 'csv' | 'json'): Promise<string> {
  return (
    await send('GET', '/collections/annotations/items', undefined, {
      dataset,
      f: format,
      limit: 100000,
    })
  ).text();
}

export async function getBasemap(
  id: 'ne-coastline' | 'ne-land',
): Promise<{ type: 'Feature'; geometry: Geometry }[]> {
  return (
    await getJson<{ features: { type: 'Feature'; geometry: Geometry }[] }>(
      `/collections/${id}/items`,
    )
  ).features;
}

export interface Coverage {
  domain: {
    axes: {
      x: { values: number[] };
      y: { values: number[] };
      /** The depth levels answered, where the climatology has them. */
      z?: { values: number[] };
      t: { values: string[] };
    };
  };
  ranges: Record<string, { shape: number[]; values: (number | null)[] }>;
}
/**
 * The climatology's cells over a box for one parameter and time. `depth` asks for the
 * level nearest that depth (metres); leave it out for a climatology without depth
 * levels, which refuses one (contract §2.8).
 */
export const climatologyCube = (
  bbox: [number, number, number, number],
  parameter: string,
  datetime: string,
  depth: number | null = null,
) =>
  getJson<Coverage>('/collections/climatology/cube', {
    bbox: bbox.join(','),
    'parameter-name': parameter,
    datetime,
    ...(depth === null ? {} : { z: String(depth) }),
  });

/** The climatology's depth levels in metres, shallowest first; none when it is surface only. */
export const climatologyLevels = async (): Promise<number[]> =>
  (await getJson<{ extent?: { vertical?: { values?: number[] } } }>('/collections/climatology'))
    .extent?.vertical?.values ?? [];

/** Columns decoded from Arrow: times in epoch seconds; numbers with NaN for missing. */
export interface Columns {
  length: number;
  time: Float64Array;
  lon: Float64Array;
  lat: Float64Array;
  numeric: Record<string, Float64Array>;
  text: Record<string, (string | null)[]>;
}

export interface ObservationQuery {
  collection: string;
  dataset: string;
  variant: string | null;
  start: number;
  end: number;
  properties: string[];
  filter: Cql2Expression | null;
  rawFilter: boolean;
}

export interface ObservationResult {
  columns: Columns;
  filterMode: 'bucket' | 'exact' | null;
  matched: number;
}

const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');

export async function queryObservations(q: ObservationQuery): Promise<ObservationResult> {
  const query = {
    dataset: q.dataset,
    variant: q.variant,
    datetime: `${iso(q.start)}/${iso(q.end)}`,
    properties: q.properties.join(','),
    limit: 200000,
    f: 'arrow',
    'filter-lang': q.filter ? 'cql2-json' : undefined,
    'raw-filter': q.filter && q.rawFilter ? 'true' : undefined,
  };
  const res = q.filter
    ? await send('POST', `/collections/${q.collection}/items`, q.filter, query)
    : await send('GET', `/collections/${q.collection}/items`, undefined, query);
  const table = tableFromIPC(new Uint8Array(await res.arrayBuffer()));
  const n = table.numRows;
  const columns: Columns = {
    length: n,
    time: new Float64Array(n),
    lon: new Float64Array(n),
    lat: new Float64Array(n),
    numeric: {},
    text: {},
  };
  for (const field of table.schema.fields) {
    const vec = table.getChild(field.name)!;
    const type = String(field.type);
    if (field.name === 'time' || field.name === 'bucket_start') {
      for (let i = 0; i < n; i++) columns.time[i] = Number(vec.get(i)) / 1000;
    } else if (field.name === 'lon' || field.name === 'lat') {
      columns[field.name].set(vec.toArray() as Float64Array);
    } else if (type.startsWith('Float') || type.startsWith('Int')) {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const v = vec.get(i);
        out[i] = v === null ? NaN : Number(v);
      }
      columns.numeric[field.name] = out;
    } else {
      const out: (string | null)[] = new Array(n);
      for (let i = 0; i < n; i++) out[i] = vec.get(i) as string | null;
      columns.text[field.name] = out;
    }
  }
  const mode = res.headers.get('x-uuv-filter-mode');
  return {
    columns,
    filterMode: mode === 'bucket' || mode === 'exact' ? mode : null,
    matched: Number(res.headers.get('x-uuv-number-matched') ?? n),
  };
}
