/** datasets, annotations, tags and models collections (contract §2.1, §2.4 to §2.6). */
import type { AnnotationInput, DatasetProperties, Feature, Geometry } from '@embarjo/contracts';
import { fromIso } from '@embarjo/contracts';
import type { AnnotationRecord, DatasetRecord, MockCore } from '../core';
import { nowIso } from '../core';
import { evaluate, validateFilter, type Envelope } from '../cql2eval';
import type { Router } from '../http';
import { HttpError, json, readJson } from '../http';
import type { JobEngine } from '../jobs';
import { BUILD_PROCESSES } from '../jobs';

export function datasetFeature(
  core: MockCore,
  jobs: JobEngine,
  d: DatasetRecord,
): Feature<DatasetProperties> {
  const job = jobs.jobFor(d.id);
  const { bbox, parameters: _p, built_with: _b, created: _c, ...props } = d;
  const geometry: Geometry | null = bbox
    ? {
        type: 'Polygon',
        coordinates: [
          [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[1]],
            [bbox[2], bbox[3]],
            [bbox[0], bbox[3]],
            [bbox[0], bbox[1]],
          ],
        ],
      }
    : null;
  return {
    type: 'Feature',
    id: d.id,
    geometry,
    properties: {
      ...props,
      stale: core.isStale(d),
      job: job?.jobID ?? null,
      build_kind: job ? BUILD_PROCESSES[job.processID]! : null,
    },
  };
}

function collection<T>(features: Feature<T>[], url: URL) {
  const limit = Number(url.searchParams.get('limit') ?? 1000);
  const offset = Number(url.searchParams.get('offset') ?? 0);
  const page = features.slice(offset, offset + limit);
  return {
    type: 'FeatureCollection',
    features: page,
    numberMatched: features.length,
    numberReturned: page.length,
    links: [],
  };
}

export function annotationFeature(core: MockCore, a: AnnotationRecord) {
  const { geometry, ...props } = a;
  return {
    type: 'Feature' as const,
    id: a.id,
    geometry,
    properties: { ...props, orphaned: core.isOrphaned(a) },
  };
}

function annotationLookup(core: MockCore, a: AnnotationRecord) {
  return (name: string): Envelope | undefined => {
    const t = (iso: string | null): Envelope =>
      iso ? { type: 'time', lo: fromIso(iso), hi: fromIso(iso) } : { type: 'null' };
    switch (name) {
      case 'time_start':
        return t(a.time_start);
      case 'time_end':
        return t(a.time_end);
      case 'note':
        return { type: 'set', values: new Set([a.note]) };
      case 'tags':
        return a.tags.length
          ? { type: 'set', values: new Set(a.tags.map((x) => x.toLowerCase())) }
          : { type: 'null' };
      case 'source':
        return { type: 'set', values: new Set([a.source]) };
      case 'model':
        return a.model ? { type: 'set', values: new Set([a.model]) } : { type: 'null' };
      case 'geometry': {
        const c = centroid(a.geometry);
        return c ? { type: 'set', values: new Set([`${c[0]},${c[1]}`]) } : { type: 'null' };
      }
    }
    void core;
    return undefined;
  };
}

function centroid(g: Geometry | null): [number, number] | null {
  if (!g) return null;
  if (g.type === 'Point') return g.coordinates;
  const pts = g.type === 'Polygon' ? g.coordinates[0]! : g.coordinates;
  const n = pts.length;
  return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function bbox(g: Geometry | null): [number, number, number, number] | [null, null, null, null] {
  if (!g) return [null, null, null, null];
  const pts =
    g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates[0]! : g.coordinates;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** A number as the contract writes it in CSV: shortest form, no exponent, no "-0". */
export function csvNumber(v: number | null): string {
  if (v === null) return '';
  if (v === 0) return '0';
  const s = String(v);
  if (!/e/i.test(s)) return s;
  // Small magnitudes print with an exponent in JavaScript; write the digits out.
  const [mantissa, exp] = s.split('e') as [string, string];
  const digits = mantissa.replace('-', '').replace('.', '');
  const zeros = -Number(exp) - 1;
  return Number(exp) < 0 ? `${v < 0 ? '-' : ''}0.${'0'.repeat(zeros)}${digits}` : s;
}

/** The geometry as well-known text (contract §2.4), every ring and point kept. */
export function wkt(g: Geometry | null): string {
  if (!g) return '';
  const point = (p: number[]) => `${csvNumber(p[0]!)} ${csvNumber(p[1]!)}`;
  const line = (pts: number[][]) => `(${pts.map(point).join(', ')})`;
  if (g.type === 'Point') return `POINT (${point(g.coordinates)})`;
  if (g.type === 'LineString') return `LINESTRING ${line(g.coordinates)}`;
  return `POLYGON (${g.coordinates.map(line).join(', ')})`;
}

export function annotationsCsv(rows: AnnotationRecord[]): string {
  const header = [
    'id',
    'source',
    'model',
    'model_version',
    'pack',
    'time_start',
    'time_end',
    'bbox_west',
    'bbox_south',
    'bbox_east',
    'bbox_north',
    'geometry_wkt',
    'tags',
    'note',
    'dataset_key',
    'created',
    'modified',
  ];
  const lines = rows.map((a) =>
    [
      a.id,
      a.source,
      a.model,
      a.model_version,
      a.pack,
      a.time_start,
      a.time_end,
      ...bbox(a.geometry).map(csvNumber),
      wkt(a.geometry),
      a.tags.join(';'),
      a.note,
      a.dataset_key.join(';'),
      a.created,
      a.modified,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header.join(','), ...lines].join('\n') + '\n';
}

function validateAnnotation(core: MockCore, body: AnnotationInput): void {
  const p = body?.properties;
  if (!p || !Array.isArray(p.dataset_key) || p.dataset_key.length === 0) {
    throw new HttpError(
      400,
      'InvalidAnnotation',
      'properties.dataset_key must list the source file hashes',
    );
  }
  if (!p.time_start && !body.geometry)
    throw new HttpError(
      400,
      'InvalidAnnotation',
      'an annotation needs a time range, an area, or both',
    );
  if ((p.time_start == null) !== (p.time_end == null))
    throw new HttpError(400, 'InvalidAnnotation', 'time_start and time_end go together');
  if (p.time_start && p.time_end && fromIso(p.time_end) < fromIso(p.time_start)) {
    throw new HttpError(400, 'InvalidAnnotation', 'time_end is before time_start');
  }
  if (!Array.isArray(p.tags) || p.tags.some((t) => typeof t !== 'string' || t.trim() === '')) {
    throw new HttpError(400, 'InvalidAnnotation', 'tags must be non-empty strings');
  }
  if (!core.datasetForKey(p.dataset_key))
    throw new HttpError(400, 'InvalidAnnotation', 'no dataset holds the given dataset_key');
}

/** Tag matching is case-insensitive (FR-46): reuse the existing spelling when there is one. */
export function canonicalTags(core: MockCore, tags: string[]): string[] {
  const existing = new Map<string, string>();
  for (const a of Object.values(core.state.annotations))
    for (const t of a.tags) existing.set(t.toLowerCase(), t);
  const out: string[] = [];
  for (const t of tags.map((x) => x.trim())) {
    const c = existing.get(t.toLowerCase()) ?? t;
    if (!out.some((o) => o.toLowerCase() === c.toLowerCase())) out.push(c);
  }
  return out;
}

export function registerCatalogue(router: Router, core: MockCore, jobs: JobEngine): void {
  router.add('GET', '/collections/datasets/items', (_r, _p, url) => {
    const all = Object.values(core.state.datasets)
      .sort((a, b) => a.created.localeCompare(b.created))
      .map((d) => datasetFeature(core, jobs, d));
    return json(collection(all, url));
  });
  router.add('GET', '/collections/datasets/items/{id}', (_r, { id }) => {
    const d = core.state.datasets[id!];
    if (!d) throw new HttpError(404, 'NotFound', `dataset ${id} not found`);
    return json(datasetFeature(core, jobs, d));
  });

  // Annotations (Part 4 transactions on manual annotations only).
  const listAnnotations = async (req: Request, url: URL) => {
    let rows = Object.values(core.state.annotations);
    const dataset = url.searchParams.get('dataset');
    if (dataset) {
      const d = core.state.datasets[dataset];
      if (!d) throw new HttpError(404, 'NotFound', `dataset ${dataset} not found`);
      const hashes = new Set(d.files.flatMap((s) => s.files.map((f) => f.hash)));
      rows = rows.filter((a) => a.dataset_key.every((h) => hashes.has(h)));
    }
    const variant = url.searchParams.get('variant');
    rows = rows.filter(
      (a) => a.variant === (variant || null) || (a.source === 'manual' && a.variant === null),
    );
    if (url.searchParams.get('orphaned') === 'true') rows = rows.filter((a) => core.isOrphaned(a));
    if (req.method === 'POST') {
      const known = new Set([
        'time_start',
        'time_end',
        'note',
        'tags',
        'source',
        'model',
        'geometry',
      ]);
      const filter = validateFilter(await readJson(req), {
        temporal: true,
        known,
        text: new Set(['note', 'tags', 'source', 'model']),
      });
      rows = rows.filter((a) => evaluate(filter, annotationLookup(core, a)).could);
    }
    rows.sort(
      (a, b) => (a.time_start ?? '').localeCompare(b.time_start ?? '') || a.id.localeCompare(b.id),
    );
    const f = url.searchParams.get('f') ?? 'json';
    if (f === 'csv')
      return new Response(annotationsCsv(rows), {
        headers: { 'content-type': 'text/csv; charset=utf-8' },
      });
    if (f !== 'json')
      throw new HttpError(400, 'InvalidParameter', `f=${f} is not supported; use json or csv`);
    return json(
      collection(
        rows.map((a) => annotationFeature(core, a)),
        url,
      ),
    );
  };
  router.add('GET', '/collections/annotations/items', (req, _p, url) => listAnnotations(req, url));
  router.add('POST', '/collections/annotations/items', async (req, _p, url) => {
    if (url.searchParams.get('filter-lang') === 'cql2-json') return listAnnotations(req, url);
    const body = await readJson<AnnotationInput>(req);
    validateAnnotation(core, body);
    const now = nowIso();
    const id = core.nextId('ann');
    const p = body.properties;
    const rec: AnnotationRecord = {
      id,
      dataset_key: [...p.dataset_key].sort(),
      variant: null,
      time_start: p.time_start ?? null,
      time_end: p.time_end ?? null,
      geometry: body.geometry,
      note: p.note ?? '',
      tags: canonicalTags(core, p.tags),
      source: 'manual',
      model: null,
      model_version: null,
      pack: null,
      created: now,
      modified: now,
    };
    core.state.annotations[id] = rec;
    await core.save();
    return json(annotationFeature(core, rec), 201, {
      location: `/collections/annotations/items/${id}`,
    });
  });
  const getAnnotation = (id: string) => {
    const a = core.state.annotations[id];
    if (!a) throw new HttpError(404, 'NotFound', `annotation ${id} not found`);
    return a;
  };
  router.add('GET', '/collections/annotations/items/{id}', (_r, { id }) =>
    json(annotationFeature(core, getAnnotation(id!))),
  );
  router.add('PUT', '/collections/annotations/items/{id}', async (req, { id }) => {
    const a = getAnnotation(id!);
    if (a.source === 'model')
      throw new HttpError(403, 'ModelAnnotation', 'model annotations cannot be edited (FR-47)');
    const body = await readJson<AnnotationInput>(req);
    validateAnnotation(core, body);
    const p = body.properties;
    Object.assign(a, {
      dataset_key: [...p.dataset_key].sort(),
      time_start: p.time_start ?? null,
      time_end: p.time_end ?? null,
      geometry: body.geometry,
      note: p.note ?? '',
      tags: canonicalTags(core, p.tags),
      modified: nowIso(),
    });
    await core.save();
    return json(annotationFeature(core, a));
  });
  router.add('DELETE', '/collections/annotations/items/{id}', async (_r, { id }) => {
    const a = getAnnotation(id!);
    if (a.source === 'model')
      throw new HttpError(403, 'ModelAnnotation', 'model annotations cannot be deleted (FR-47)');
    delete core.state.annotations[id!];
    await core.save();
    return new Response(null, { status: 204 });
  });

  router.add('GET', '/collections/tags/items', (_r, _p, url) => {
    const counts = new Map<string, number>();
    for (const a of Object.values(core.state.annotations))
      for (const t of a.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const features = [...counts.entries()]
      .sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
      .map(([tag, usage_count]) => ({
        type: 'Feature' as const,
        id: tag,
        geometry: null,
        properties: { tag, usage_count },
      }));
    return json(collection(features, url));
  });

  router.add('GET', '/collections/models/items', (_r, _p, url) => {
    const features = core.state.registry.map((m) => ({
      type: 'Feature' as const,
      id: `${m.name}@${m.version}`,
      geometry: null,
      properties: m,
    }));
    return json(collection(features, url));
  });
}
