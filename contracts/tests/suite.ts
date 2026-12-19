/**
 * The contract-test suite (V-01, AR-09, decision record 0003): one suite, run against the
 * mock in-process and against the real service over HTTP. It finds everything through the
 * API (folders by fs-list, datasets by import), so it holds for either implementation.
 *
 * Tests are grouped by contract AREA. Against the real service, areas not yet implemented
 * are skipped and reported; the list only shrinks (SRD V-01).
 */
import { describe, expect, test, beforeAll } from 'vitest';
import { tableFromIPC } from 'apache-arrow';
import type { Transport } from '../src/transport';
import { API_VERSION, ORIGIN } from '../src/transport';

export const AREAS = [
  'core',
  'import',
  'observations',
  'jobs',
  'annotations',
  'registry',
  'reference',
] as const;
export type Area = (typeof AREAS)[number];

export interface ModelFixture {
  path: string;
  descriptor: {
    name: string;
    version: string;
    inputs: string[];
    outputs: { name: string; unit: string; kind: string }[];
    annotations: string[];
    seed: number;
  };
}

export interface Target {
  name: string;
  /** Requests exactly as given (no headers added). */
  raw: Transport;
  /** Fresh backend with no datasets imported. */
  areas: Set<Area>;
  fixtures: { goodModel: ModelFixture; crashingModel: ModelFixture };
  /** Optional: remove a source file of a trip folder, for FR-07. */
  removeSourceFile?: (folder: string, name: string) => void;
}

const url = (path: string) => `${ORIGIN}${path}`;

export function client(t: Target) {
  const send = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const init: RequestInit = {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
    };
    if (body !== undefined) init.body = JSON.stringify(body);
    return t.raw(new Request(url(path), init));
  };
  const getJson = async (path: string) => {
    const r = await send('GET', path);
    expect(r.status, `${path}: ${r.status}`).toBe(200);
    return r.json();
  };
  const exec = (process: string, inputs: unknown, headers: Record<string, string> = {}) =>
    send(
      'POST',
      `/processes/${process}/execution`,
      { inputs },
      { prefer: 'respond-async', ...headers },
    );
  const waitJob = async (
    location: string,
    until: string[] = ['successful', 'failed', 'dismissed'],
  ) => {
    for (let i = 0; i < 2000; i++) {
      const job = await getJson(location);
      if (until.includes(job.status)) return job;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`job ${location} did not finish`);
  };
  return { send, getJson, exec, waitJob };
}

/** Find trip folders by walking fs-list from the roots. */
async function findTripFolders(c: ReturnType<typeof client>): Promise<string[]> {
  const out: string[] = [];
  const walk = async (path: string | null, depth: number) => {
    const r = await c.exec('fs-list', path ? { path } : {});
    const body = await r.json();
    const entries: { path: string; kind: string; name: string }[] = body.entries;
    if (entries.some((e) => e.kind === 'file' && /\.csv$/i.test(e.name))) out.push(path!);
    if (depth < 4)
      for (const e of entries.filter((x) => x.kind === 'folder')) await walk(e.path, depth + 1);
  };
  const root = await (await c.exec('fs-list', {})).json();
  for (const r of root.roots as string[]) await walk(r, 0);
  return [...new Set(out)].sort();
}

export function defineContractTests(target: Target): void {
  const c = client(target);
  const area = (a: Area, fn: () => void) =>
    target.areas.has(a)
      ? describe(`${target.name}: ${a}`, fn)
      : describe.skip(`${target.name}: ${a} (not implemented, skipped and reported)`, fn);
  let folders: string[] = [];
  let dataset: {
    id: string;
    time_start: string;
    time_end: string;
    files: { files: { hash: string; name: string }[] }[];
    source_folder: string;
  };

  beforeAll(async () => {
    if (!target.areas.has('import')) return;
    folders = await findTripFolders(c);
    const folder = folders.find((f) => /north-atlantic-short/.test(f)) ?? folders[0]!;
    const r = await c.exec('trip-import', { folder, label: 'Contract test trip (synthetic)' });
    expect(r.status).toBe(201);
    const job = await c.waitJob(r.headers.get('location')!);
    expect(job.status, job.message).toBe('successful');
    dataset = (await c.getJson(`/collections/datasets/items/${job.dataset}`)).properties;
  }, 120_000);

  area('core', () => {
    test('[NFR-11] landing page reports the API version', async () => {
      const body = await c.getJson('/');
      expect(body['x-uuv-api-version']).toBe(API_VERSION);
      expect(body.links.map((l: { rel: string }) => l.rel)).toContain('conformance');
    });
    test('[FR-32] conformance declares Features, CQL2, EDR and Processes classes', async () => {
      const body = await c.getJson('/conformance');
      const all = body.conformsTo.join(' ');
      for (const k of [
        'ogcapi-features-1',
        'ogcapi-features-3',
        'ogcapi-features-4',
        'cql2',
        'ogcapi-edr-1',
        'ogcapi-processes-1',
      ])
        expect(all).toContain(k);
    });
    test('[AR-01] every contract collection is listed', async () => {
      const ids = (await c.getJson('/collections')).collections.map((x: { id: string }) => x.id);
      for (const id of [
        'datasets',
        'observations',
        'observations-10s',
        'observations-1m',
        'observations-10m',
        'observations-1h',
        'annotations',
        'tags',
        'models',
        'ne-coastline',
        'ne-land',
        'climatology',
      ]) {
        expect(ids).toContain(id);
      }
    });
    test('[NFR-11] a wrong Host is rejected with 421', async () => {
      const r = await target.raw(new Request('http://localhost:8743/'));
      expect(r.status).toBe(421);
    });
    test('[NFR-11] a state change from a foreign Origin is rejected with 403; no Origin is accepted', async () => {
      const bad = await c.send(
        'POST',
        '/processes/system-status/execution',
        { inputs: {} },
        { origin: 'http://evil.example' },
      );
      expect(bad.status).toBe(403);
      expect(await bad.json()).toHaveProperty('code');
      const ok = await c.send('POST', '/processes/system-status/execution', { inputs: {} });
      expect(ok.status).toBe(200);
    });
    test('[AR-01] errors use the OGC exception shape', async () => {
      const r = await c.send('GET', '/collections/no-such-thing');
      expect(r.status).toBe(404);
      const body = await r.json();
      expect(typeof body.code).toBe('string');
      expect(typeof body.description).toBe('string');
    });
    test('[FR-51] [FR-15] system-status reports server, jobs, failures, disk and missing paths', async () => {
      const body = await (await c.exec('system-status', {})).json();
      for (const k of [
        'server_up',
        'running_job',
        'queued_jobs',
        'recent_model_failures',
        'free_disk_bytes',
        'missing_paths',
      ])
        expect(body).toHaveProperty(k);
    });
  });

  area('import', () => {
    test('[FR-01] fs-list browses from the configured roots', async () => {
      const body = await (await c.exec('fs-list', {})).json();
      expect(body.roots.length).toBeGreaterThan(0);
      expect(Array.isArray(body.entries)).toBe(true);
      expect(folders.length).toBeGreaterThan(0);
    });
    test('[FR-01] fs-list browses anywhere: drives, and parents up to the filesystem root', async () => {
      const body = await (await c.exec('fs-list', {})).json();
      expect(body.drives.length).toBeGreaterThan(0);
      let listing = await (await c.exec('fs-list', { path: body.roots[0] })).json();
      for (let i = 0; listing.parent && i < 64; i++)
        listing = await (await c.exec('fs-list', { path: listing.parent })).json();
      expect(listing.parent).toBeNull();
      expect(body.drives).toContain(listing.path);
    });
    test('[FR-02] [FR-06] trip preview lists files, boundaries, repeats and quarantined rows', async () => {
      const body = await (await c.exec('trip-preview', { folder: dataset.source_folder })).json();
      expect(body.packs.map((p: { id: string }) => p.id)).toEqual(['pack1', 'pack2', 'pack3']);
      expect(body.packs[0].files[0]).toMatch(/_0001\.csv$/);
      expect(body.packs[2].time_start).not.toBe(body.packs[0].time_start); // pack3 starts late
      expect(body.boundaries.some((b: { kind: string }) => b.kind === 'gap')).toBe(true);
      expect(body.dropped_repeats.length).toBeGreaterThan(0);
      expect(body.quarantined.length).toBeGreaterThan(0);
      expect(body.quarantined[0]).toEqual(
        expect.objectContaining({
          file: expect.any(String),
          line: expect.any(Number),
          reason: expect.any(String),
        }),
      );
      expect(body.existing_dataset).toEqual({ id: dataset.id, status: 'ready' });
      expect(body.free_disk_bytes).toBeGreaterThan(0);
    });
    test('[FR-03] the dataset id is stable and a duplicate import is refused without a choice', async () => {
      const r = await c.exec('trip-import', { folder: dataset.source_folder, label: 'again' });
      expect(r.status).toBe(409);
      const open = await c.exec('trip-import', {
        folder: dataset.source_folder,
        label: 'again',
        on_existing: 'open',
      });
      expect(open.status).toBe(200);
      expect((await open.json()).dataset).toBe(dataset.id);
    });
    test('[FR-13] the catalogue entry carries files, spans, models and versions', async () => {
      const d = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      expect(d.status).toBe('ready');
      expect(d.stale).toBe(false);
      expect(d.sources_present).toBe(true);
      expect(d.packs.map((p: { id: string }) => p.id)).toEqual(['pack1', 'pack2', 'pack3']);
      expect(d.packs[0].rows).toBeGreaterThan(0);
      expect(d.files.map((f: { pack: string }) => f.pack)).toEqual(['pack1', 'pack2', 'pack3']);
      for (const k of ['format_version', 'mapping_version', 'climatology_version'])
        expect(d[k]).toBeTruthy();
      expect(d.models.every((m: { outcome: string }) => m.outcome === 'ok')).toBe(true);
    });
    test('[FR-14] [FR-03] relabel, delete keeps manual annotations, and re-import reattaches them', async () => {
      const folder = folders.find((f) => f !== dataset.source_folder);
      if (!folder) return;
      const r = await c.exec('trip-import', { folder, label: 'Second trip (synthetic)' });
      const job = await c.waitJob(r.headers.get('location')!);
      expect(job.status, job.message).toBe('successful');
      const id = job.dataset;
      expect(
        (await (await c.exec('dataset-relabel', { dataset: id, label: 'Renamed' })).json()).label,
      ).toBe('Renamed');
      const d = (await c.getJson(`/collections/datasets/items/${id}`)).properties;
      const key = d.files.flatMap((s: { files: { hash: string }[] }) => s.files.map((f) => f.hash));
      const ann = await c.send('POST', '/collections/annotations/items', {
        type: 'Feature',
        geometry: null,
        properties: {
          dataset_key: key,
          time_start: d.time_start,
          time_end: d.time_start,
          note: 'kept',
          tags: ['contract-test'],
        },
      });
      expect(ann.status).toBe(201);
      const annId = (await ann.json()).id;
      const del = await (await c.exec('dataset-delete', { dataset: id })).json();
      expect(del.status).toBe('deleted_annotations_retained');
      expect((await c.getJson(`/collections/annotations/items/${annId}`)).properties.orphaned).toBe(
        true,
      );
      const again = await c.exec('trip-import', { folder, label: 'Back again' });
      expect((await c.waitJob(again.headers.get('location')!)).status).toBe('successful');
      expect((await c.getJson(`/collections/annotations/items/${annId}`)).properties.orphaned).toBe(
        false,
      );
    }, 120_000);
  });

  area('observations', () => {
    const q = () => `dataset=${dataset.id}&datetime=${dataset.time_start}/${dataset.time_end}`;
    test('[FR-23] queryables publish units, kinds and groups for measured and derived parameters', async () => {
      const body = await c.getJson(`/collections/observations/queryables?dataset=${dataset.id}`);
      const t = body.properties.temperature;
      expect(t['x-uuv-unit']).toBe('°C');
      expect(t['x-uuv-kind']).toBe('continuous');
      expect(t['x-uuv-group']).toBe('measured');
      const derived = Object.values(body.properties).filter(
        (p) => (p as Record<string, string>)['x-uuv-group'] === 'derived',
      );
      expect(derived.length).toBeGreaterThan(0);
      expect(body.properties.heading['x-uuv-kind']).toBe('circular');
    });
    test('[FR-05] [AR-05] raw rows as GeoJSON, paged with numberMatched', async () => {
      const body = await c.getJson(`/collections/observations/items?${q()}&limit=100`);
      expect(body.numberReturned).toBe(100);
      expect(body.numberMatched).toBeGreaterThan(1000);
      const f = body.features[0];
      expect(f.geometry.type).toBe('Point');
      expect(f.properties.dataset).toBe(dataset.id);
      expect(f.properties.time).toMatch(/Z$/);
      expect(body.links.some((l: { rel: string }) => l.rel === 'next')).toBe(true);
    });
    test('[NFR-02] f=arrow returns columnar Arrow IPC', async () => {
      const r = await c.send(
        'GET',
        `/collections/observations/items?${q()}&limit=5000&f=arrow&properties=temperature,mode`,
      );
      expect(r.status).toBe(200);
      const table = tableFromIPC(new Uint8Array(await r.arrayBuffer()));
      expect(table.numRows).toBe(5000);
      expect(table.schema.fields.map((f) => f.name)).toEqual([
        'time',
        'pack',
        'lon',
        'lat',
        'temperature',
        'mode',
      ]);
      expect(String(table.schema.fields[0]!.type)).toContain('Timestamp');
    });
    test('[AR-05] limit above 200 000 and a missing dataset are 400', async () => {
      expect(
        (await c.send('GET', `/collections/observations/items?${q()}&limit=200001`)).status,
      ).toBe(400);
      expect((await c.send('GET', `/collections/observations/items?limit=10`)).status).toBe(400);
    });
    test('[FR-32] CQL2-JSON filter by POST; an unsupported operator is 400 naming it', async () => {
      const filter = { op: '>', args: [{ property: 'temperature' }, 14] };
      const r = await c.send(
        'POST',
        `/collections/observations/items?${q()}&limit=200000&filter-lang=cql2-json`,
        filter,
      );
      expect(r.status).toBe(200);
      const body = await r.json();
      expect(
        body.features.every(
          (f: { properties: { temperature: number } }) => f.properties.temperature > 14,
        ),
      ).toBe(true);
      const bad = await c.send(
        'POST',
        `/collections/observations/items?${q()}&filter-lang=cql2-json`,
        { op: 'a_contains', args: [{ property: 'mode' }, ['x']] },
      );
      expect(bad.status).toBe(400);
      expect((await bad.json()).description).toContain('a_contains');
    });
    test('[AR-05] overview levels carry min/max/mean, circular and categorical summaries', async () => {
      const body = await c.getJson(`/collections/observations-1m/items?${q()}&limit=10`);
      const p = body.features[0].properties;
      expect(p.bucket_seconds).toBe(60);
      expect(p.n).toBeGreaterThan(0);
      for (const k of [
        'temperature_min',
        'temperature_max',
        'temperature_mean',
        'heading_cmean',
        'heading_cspread',
        'mode_mode',
        'mode_counts',
      ]) {
        expect(p).toHaveProperty(k);
      }
    });
    test('[FR-32] [FR-34] bucket filtering over-includes; raw-filter is exact', async () => {
      const filter = { op: '>', args: [{ property: 'temperature' }, 14] };
      const bucket = await c.send(
        'POST',
        `/collections/observations-10m/items?${q()}&filter-lang=cql2-json`,
        filter,
      );
      expect(bucket.headers.get('x-uuv-filter-mode')).toBe('bucket');
      const exact = await c.send(
        'POST',
        `/collections/observations-10m/items?${q()}&filter-lang=cql2-json&raw-filter=true`,
        filter,
      );
      expect(exact.headers.get('x-uuv-filter-mode')).toBe('exact');
      const b = (await bucket.json()).features;
      const e = (await exact.json()).features;
      expect(
        e.every(
          (f: { properties: { temperature_min: number } }) => f.properties.temperature_min > 14,
        ),
      ).toBe(true);
      expect(b.length).toBeGreaterThanOrEqual(e.length);
    });
    test('[FR-28] a run variant is selected with the variant parameter', async () => {
      const start = new Date(Date.parse(dataset.time_start) + 1800_000)
        .toISOString()
        .replace('.000Z', 'Z');
      const end = new Date(Date.parse(dataset.time_start) + 7200_000)
        .toISOString()
        .replace('.000Z', 'Z');
      const r = await c.exec('cold-start-run', {
        dataset: dataset.id,
        start_time: start,
        window: [start, end],
        label: 'contract variant',
      });
      expect(r.status).toBe(201);
      const job = await c.waitJob(r.headers.get('location')!);
      expect(job.status, job.message).toBe('successful');
      const d = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      const v = d.variants.at(-1);
      expect(v.label).toBe('contract variant');
      const rows = await c.getJson(
        `/collections/observations/items?dataset=${dataset.id}&variant=${v.id}&limit=1`,
      );
      expect(rows.features[0].properties.time).toBe(start);
      expect(
        (await (await c.exec('variant-delete', { dataset: dataset.id, variant: v.id })).json())
          .variants,
      ).not.toContainEqual(v);
      expect(
        (
          await c.send(
            'GET',
            `/collections/observations/items?dataset=${dataset.id}&variant=${v.id}`,
          )
        ).status,
      ).toBe(404);
    }, 60_000);
  });

  area('jobs', () => {
    test('[FR-09] [FR-24] one build at a time: a second build queues and a queued build can be cancelled', async () => {
      const first = await c.exec('dataset-rebuild', { dataset: dataset.id });
      const second = await c.exec('dataset-rebuild', { dataset: dataset.id });
      expect(first.status).toBe(201);
      const j2 = await second.json();
      expect(j2.status).toBe('queued');
      const cancelled = await (await c.send('DELETE', `/jobs/${j2.jobID}`)).json();
      expect(cancelled.status).toBe('dismissed');
      expect((await c.waitJob(first.headers.get('location')!)).status).toBe('successful');
    }, 60_000);
    test('[FR-09] cancelling a running build leaves the previous version', async () => {
      const before = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      const r = await c.exec('dataset-rebuild', { dataset: dataset.id });
      const loc = r.headers.get('location')!;
      await c.waitJob(loc, ['running', 'successful']);
      await c.send('DELETE', loc);
      const job = await c.waitJob(loc);
      expect(['dismissed', 'successful']).toContain(job.status);
      const after = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      expect(after.status).toBe(before.status);
      expect(
        (await c.getJson(`/collections/observations/items?dataset=${dataset.id}&limit=1`))
          .numberReturned,
      ).toBe(1);
    }, 60_000);
    test('[FR-07] a rebuild with a missing source file is refused, naming the file', async () => {
      if (!target.removeSourceFile) return;
      const folder = folders.find((f) => /far-north/.test(f));
      if (!folder) return;
      const imp = await c.exec('trip-import', { folder, label: 'FR-07 trip', on_existing: 'open' });
      const id =
        imp.status === 200
          ? (await imp.json()).dataset
          : (await c.waitJob(imp.headers.get('location')!)).dataset;
      target.removeSourceFile(folder, 'PACK2_0002.csv');
      const r = await c.exec('dataset-rebuild', { dataset: id });
      expect(r.status).toBe(409);
      expect((await r.json()).description).toContain('PACK2_0002.csv');
      expect(
        (await c.getJson(`/collections/datasets/items/${id}`)).properties.sources_present,
      ).toBe(false);
    }, 120_000);
    test('[AR-01] unknown job and process ids are 404', async () => {
      expect((await c.send('GET', '/jobs/no-such-job')).status).toBe(404);
      expect((await c.exec('no-such-process', {})).status).toBe(404);
    });
  });

  area('annotations', () => {
    const key = () => dataset.files.flatMap((s) => s.files.map((f) => f.hash));
    test('[FR-45] [FR-46] create, read, replace and delete a manual annotation', async () => {
      const body = {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-17, 48],
              [-16, 48],
              [-16, 49],
              [-17, 49],
              [-17, 48],
            ],
          ],
        },
        properties: {
          dataset_key: key(),
          time_start: dataset.time_start,
          time_end: dataset.time_end,
          note: 'eddy?',
          tags: ['Eddy', 'check'],
        },
      };
      const r = await c.send('POST', '/collections/annotations/items', body);
      expect(r.status).toBe(201);
      const created = await r.json();
      expect(created.properties.source).toBe('manual');
      const again = await c.send('POST', '/collections/annotations/items', {
        ...body,
        properties: { ...body.properties, tags: ['eddy'] },
      });
      expect((await again.json()).properties.tags).toEqual(['Eddy']);
      const put = await c.send('PUT', `/collections/annotations/items/${created.id}`, {
        ...body,
        properties: { ...body.properties, note: 'eddy, confirmed' },
      });
      expect((await put.json()).properties.note).toBe('eddy, confirmed');
      expect((await c.send('DELETE', `/collections/annotations/items/${created.id}`)).status).toBe(
        204,
      );
      expect((await c.send('GET', `/collections/annotations/items/${created.id}`)).status).toBe(
        404,
      );
    });
    test('[FR-47] model annotations carry model and version and cannot be edited or deleted', async () => {
      const all = await c.getJson(`/collections/annotations/items?dataset=${dataset.id}`);
      const model = all.features.find(
        (f: { properties: { source: string } }) => f.properties.source === 'model',
      );
      expect(model).toBeTruthy();
      expect(model.properties.model).toBeTruthy();
      expect(model.properties.model_version).toBeTruthy();
      expect((await c.send('DELETE', `/collections/annotations/items/${model.id}`)).status).toBe(
        403,
      );
      expect(
        (await c.send('PUT', `/collections/annotations/items/${model.id}`, model)).status,
      ).toBe(403);
    });
    test('[FR-56] annotations export as CSV with source and model columns', async () => {
      const r = await c.send('GET', `/collections/annotations/items?dataset=${dataset.id}&f=csv`);
      expect(r.headers.get('content-type')).toContain('text/csv');
      const header = (await r.text()).split('\n')[0]!;
      for (const col of ['source', 'model', 'model_version', 'time_start', 'bbox_west'])
        expect(header).toContain(col);
    });
    test('[FR-46] tags are listed with counts and can be renamed and merged', async () => {
      const mk = (tag: string) =>
        c.send('POST', '/collections/annotations/items', {
          type: 'Feature',
          geometry: null,
          properties: {
            dataset_key: key(),
            time_start: dataset.time_start,
            time_end: dataset.time_start,
            note: '',
            tags: [tag],
          },
        });
      await mk('alpha');
      await mk('beta');
      await c.exec('tags-merge', { from: ['alpha', 'beta'], to: 'gamma' });
      const tags = (await c.getJson('/collections/tags/items')).features.map(
        (f: { properties: { tag: string; usage_count: number } }) => f.properties,
      );
      expect(tags.find((t: { tag: string }) => t.tag === 'gamma').usage_count).toBe(2);
      await c.exec('tags-rename', { from: 'gamma', to: 'delta' });
      const after = (await c.getJson('/collections/tags/items')).features.map(
        (f: { properties: { tag: string } }) => f.properties.tag,
      );
      expect(after).toContain('delta');
      expect(after).not.toContain('gamma');
    });
    test('[FR-45] temporal CQL2 filters on annotations', async () => {
      const filter = {
        op: 't_intersects',
        args: [
          { interval: [{ property: 'time_start' }, { property: 'time_end' }] },
          { interval: [dataset.time_start, dataset.time_end] },
        ],
      };
      const r = await c.send(
        'POST',
        `/collections/annotations/items?dataset=${dataset.id}&filter-lang=cql2-json`,
        filter,
      );
      expect(r.status).toBe(200);
      expect((await r.json()).features.length).toBeGreaterThan(0);
    });
  });

  area('registry', () => {
    test('[FR-20] registry changes are refused from a browser Origin', async () => {
      const r = await c.exec('model-disable', { name: 'x' }, { origin: ORIGIN });
      expect(r.status).toBe(403);
    });
    test('[FR-20] registration reports each failed check with its reason', async () => {
      const bad = {
        ...target.fixtures.goodModel.descriptor,
        name: 'bad_inputs',
        inputs: ['no_such_parameter'],
      };
      const body = await (
        await c.exec('model-register', { path: target.fixtures.goodModel.path, descriptor: bad })
      ).json();
      expect(body.ok).toBe(false);
      const failed = body.checks.filter((x: { ok: boolean }) => !x.ok);
      expect(failed[0].reason).toContain('no_such_parameter');
    });
    test('[FR-20] [FR-11] registering a model marks datasets stale; rebuild clears it', async () => {
      const body = await (await c.exec('model-register', target.fixtures.goodModel)).json();
      expect(body.ok, JSON.stringify(body.checks)).toBe(true);
      expect((await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties.stale).toBe(
        true,
      );
      const models = (await c.getJson('/collections/models/items')).features.map(
        (f: { properties: { name: string; state: string } }) => f.properties,
      );
      expect(
        models.find((m: { name: string }) => m.name === target.fixtures.goodModel.descriptor.name)
          .state,
      ).toBe('active');
      const r = await c.exec('dataset-rebuild', { dataset: dataset.id });
      expect((await c.waitJob(r.headers.get('location')!)).status).toBe('successful');
      expect((await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties.stale).toBe(
        false,
      );
    }, 60_000);
    test('[FR-10] a failing model leaves a partial build to keep or discard', async () => {
      const reg = await (await c.exec('model-register', target.fixtures.crashingModel)).json();
      expect(reg.ok, JSON.stringify(reg.checks)).toBe(true);
      const r = await c.exec('dataset-rebuild', { dataset: dataset.id });
      const job = await c.waitJob(r.headers.get('location')!);
      expect(job.status).toBe('successful');
      let d = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      expect(d.pending_resolution).toBe(true);
      const status = await (await c.exec('system-status', {})).json();
      expect(status.recent_model_failures[0].model).toBe(
        target.fixtures.crashingModel.descriptor.name,
      );
      await c.exec('build-resolve', { dataset: dataset.id, choice: 'keep' });
      d = (await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties;
      expect(d.status).toBe('partial');
      expect(
        d.models.find(
          (m: { name: string }) => m.name === target.fixtures.crashingModel.descriptor.name,
        ).outcome,
      ).toBe('failed');
      await c.exec('model-remove', { name: target.fixtures.crashingModel.descriptor.name });
      const again = await c.exec('dataset-rebuild', { dataset: dataset.id });
      await c.waitJob(again.headers.get('location')!);
      expect((await c.getJson(`/collections/datasets/items/${dataset.id}`)).properties.status).toBe(
        'ready',
      );
    }, 60_000);
    test('[FR-17] an invalid mapping is rejected with line and reason', async () => {
      const body = await (
        await c.exec('mapping-update', {
          mapping:
            'parameter,display_name,unit,kind,climatology_variable,definition\ntemperature,T,°C,wobbly,,x\n',
        })
      ).json();
      expect(body.ok).toBe(false);
      expect(body.errors[0]).toEqual({ line: 2, reason: expect.stringContaining('wobbly') });
    });
    test('[FR-17] a mapping must name climatology variables served, in the same unit', async () => {
      const header = 'parameter,display_name,unit,kind,climatology_variable,definition\n';
      const missing = await (
        await c.exec('mapping-update', {
          mapping: `${header}temperature,T,°C,continuous,sea_temp,x\n`,
        })
      ).json();
      expect(missing.ok).toBe(false);
      expect(missing.errors[0]).toEqual({
        line: 2,
        reason: expect.stringContaining('sea_temp is not in the installed climatology'),
      });
      const unit = await (
        await c.exec('mapping-update', {
          mapping: `${header}pressure,P,dbar,continuous,,x\ntemperature,T,K,continuous,temperature,x\n`,
        })
      ).json();
      expect(unit.ok).toBe(false);
      expect(unit.errors[0]).toEqual({ line: 3, reason: expect.stringContaining('is in K') });
    });
  });

  area('reference', () => {
    test('[FR-18] basemap collections serve Natural Earth features', async () => {
      const body = await c.getJson('/collections/ne-coastline/items');
      expect(body.features.length).toBeGreaterThan(50);
    });
    test('[FR-12] [FR-16] climatology EDR lists parameters and answers a position query in CoverageJSON', async () => {
      const meta = await c.getJson('/collections/climatology');
      expect(Object.keys(meta.parameter_names)).toContain('temperature');
      const cov = await c.getJson(
        '/collections/climatology/position?coords=POINT(-16 48)&parameter-name=temperature',
      );
      expect(cov.type).toBe('Coverage');
      expect(cov.ranges.temperature.values).toHaveLength(12);
    });
  });
}
