/**
 * The contract-test suite (V-01, AR-09, decision record 0003): one suite, run against the
 * mock in-process and against the real service over HTTP. It finds everything through the
 * API (folders by fs-list, datasets by import), so it holds for either implementation.
 *
 * Tests are grouped by contract AREA. Against the real service, areas not yet implemented
 * are skipped and reported; the list only shrinks (SRD V-01).
 */
import { createHash } from 'node:crypto';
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
  'verification',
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
  removeSourceFile?: (folder: string, name: string) => void | Promise<void>;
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
    packs: { rows: number; time_start: string; time_end: string }[];
    source_folder: string;
  };
  /** The preview of the suite's trip, taken before it was imported. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let previewBefore: any;

  beforeAll(async () => {
    if (!target.areas.has('import')) return;
    folders = await findTripFolders(c);
    const folder = folders.find((f) => /north-atlantic-short/.test(f)) ?? folders[0]!;
    previewBefore = await (await c.exec('trip-preview', { folder })).json();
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
    test('[FR-51] system-status reports server, jobs, failures, disk and missing paths', async () => {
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
    test('[FR-02] trip preview is a quick look: files, spans, estimated rows and boundaries', async () => {
      const body = previewBefore;
      expect(body.folder).toBe(dataset.source_folder);
      expect(body.packs.map((p: { id: string }) => p.id)).toEqual(['pack1', 'pack2', 'pack3']);
      expect(body.packs[0].files[0]).toMatch(/_0001\.csv$/);
      expect(body.packs[2].time_start).not.toBe(body.packs[0].time_start); // pack3 starts late
      expect(body.boundaries.some((b: { kind: string }) => b.kind === 'gap')).toBe(true);
      // Only the ends of each file are read: rows are estimated, and what the import
      // finds by reading every row is not reported here.
      expect(body.boundaries[0]).toEqual({
        pack: expect.any(String),
        after_file: expect.any(String),
        before_file: expect.any(String),
        kind: expect.stringMatching(/^(gap|overlap)$/),
        seconds: expect.any(Number),
      });
      expect(body).not.toHaveProperty('quarantined');
      expect(body).not.toHaveProperty('dropped_repeats');
      for (const [i, p] of dataset.packs.entries()) {
        expect(body.packs[i].time_start).toBe(p.time_start);
        expect(body.packs[i].time_end).toBe(p.time_end);
        expect(Math.abs(body.packs[i].estimated_rows - p.rows)).toBeLessThan(p.rows * 0.05);
      }
      expect(body.existing_dataset).toBeNull();
      expect(body.free_disk_bytes).toBeGreaterThan(0);
    });
    test('[FR-03] [FR-06] the preview of an imported file set is only the folder and the existing dataset', async () => {
      const r = await c.exec('trip-preview', { folder: dataset.source_folder });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({
        folder: dataset.source_folder,
        existing_dataset: { id: dataset.id, status: 'ready' },
      });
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
      // A deleted dataset can be imported again, so its folder gets the whole preview.
      const preview = await (await c.exec('trip-preview', { folder })).json();
      expect(preview.existing_dataset).toEqual({ id, status: 'deleted_annotations_retained' });
      expect(preview.packs.length).toBeGreaterThan(0);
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
    test('[FR-05] a window includes its last instant: the whole trip returns every stored row', async () => {
      // The window is closed at both ends, so the trip's own span matches all its rows.
      const stored = dataset.packs.reduce((n, p) => n + p.rows, 0);
      const body = await c.getJson(`/collections/observations/items?${q()}&limit=1`);
      expect(body.numberMatched).toBe(stored);
      // Narrowed to the last instant alone, the rows recorded at it are still returned.
      const last = await c.getJson(
        `/collections/observations/items?dataset=${dataset.id}&datetime=${dataset.time_end}/${dataset.time_end}&limit=10`,
      );
      expect(last.numberMatched).toBeGreaterThan(0);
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
    test('[AR-01] f=arrow returns columnar Arrow IPC', async () => {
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
    test('[FR-62] [AR-05] a level window in the last second of a bucket returns that bucket', async () => {
      // No bucket starts inside the window and it is not on whole seconds.
      const bucket = Math.floor(Date.parse(dataset.time_start) / 600_000) * 600_000;
      const start = bucket + 599_250;
      const inside = `${new Date(start).toISOString()}/${new Date(start + 500).toISOString()}`;
      const body = await c.getJson(
        `/collections/observations-10m/items?dataset=${dataset.id}&datetime=${inside}`,
      );
      expect(body.numberMatched).toBeGreaterThan(0);
      expect(body.numberMatched).toBeLessThanOrEqual(dataset.packs.length);
    });
    test('[FR-74] [FR-34] exact filtering with no window, or an open one, covers the whole trip', async () => {
      const filter = { op: '>', args: [{ property: 'temperature' }, -100] };
      for (const window of ['', '&datetime=../..', `&datetime=${dataset.time_start}/..`]) {
        const res = await c.send(
          'POST',
          `/collections/observations-10m/items?dataset=${dataset.id}${window}&filter-lang=cql2-json&raw-filter=true`,
          filter,
        );
        expect(res.status).toBe(200);
        expect(res.headers.get('x-uuv-filter-mode')).toBe('exact');
      }
    });
    test('[FR-66] [FR-32] a level filtered by "value is missing" keeps every bucket holding such a row', async () => {
      const queryables = await c.getJson(
        `/collections/observations/queryables?dataset=${dataset.id}`,
      );
      let checked = 0;
      for (const name of Object.keys(queryables.properties)) {
        const filter = { op: 'isNull', args: [{ property: name }] };
        const ids = async (extra: string) => {
          const res = await c.send(
            'POST',
            `/collections/observations-10m/items?${q()}&filter-lang=cql2-json${extra}`,
            filter,
          );
          expect(res.status).toBe(200);
          return ((await res.json()).features as { id: string }[]).map((f) => f.id);
        };
        // Exact filtering names the buckets that really hold a row with no value.
        const exact = await ids('&raw-filter=true');
        if (exact.length === 0) continue;
        const kept = new Set(await ids(''));
        expect(exact.filter((id) => !kept.has(id))).toEqual([]);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
      // The climatology columns have missing values too (a reading below the deepest
      // level, or under the shelf), so more parameters are checked: slow in a browser.
    }, 60_000);
    test('[FR-66] [FR-32] an area filter keeps the rows inside it, leaves out a hole, and loses no bucket', async () => {
      const raw = await c.getJson(
        `/collections/observations/items?${q()}&limit=200000&properties=pack`,
      );
      const at = (raw.features as { geometry: { coordinates: [number, number] } }[]).map(
        (f) => f.geometry.coordinates,
      );
      // A small box round the first 40 positions: a corner of the first buckets only.
      const lons = at.slice(0, 40).map((p) => p[0]);
      const lats = at.slice(0, 40).map((p) => p[1]);
      const [w, e] = [Math.min(...lons), Math.max(...lons)];
      const [s, n] = [Math.min(...lats), Math.max(...lats)];
      const inBox = at.filter((p) => p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n).length;
      expect(inBox).toBeGreaterThanOrEqual(40);
      expect(inBox).toBeLessThan(at.length);
      const area = (shape: object) => ({
        op: 's_intersects',
        args: [{ property: 'geometry' }, shape],
      });
      const post = (path: string, filter: object) =>
        c.send('POST', `/collections/${path}&filter-lang=cql2-json`, filter);
      const matched = async (shape: object) =>
        Number(
          (await post(`observations/items?${q()}&limit=1`, area(shape))).headers.get(
            'x-uuv-number-matched',
          ),
        );
      // The edge of a box is inside it, and the same box as a polygon keeps the same rows.
      const ring = [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ];
      expect(await matched({ bbox: [w, s, e, n] })).toBe(inBox);
      expect(await matched({ type: 'Polygon', coordinates: [ring] })).toBe(inBox);
      // The whole world with that box cut out of it keeps the rest; the hole's edge is in.
      const world = [
        [-180, -90],
        [180, -90],
        [180, 90],
        [-180, 90],
        [-180, -90],
      ];
      const onEdge = at.filter(
        (p) =>
          p[0] >= w &&
          p[0] <= e &&
          p[1] >= s &&
          p[1] <= n &&
          (p[0] === w || p[0] === e || p[1] === s || p[1] === n),
      ).length;
      expect(await matched({ type: 'Polygon', coordinates: [world, ring] })).toBe(
        at.length - inBox + onEdge,
      );
      // On a level every bucket holding a row inside the box is returned.
      const ids = async (extra: string) => {
        const res = await post(
          `observations-10m/items?${q()}${extra}`,
          area({ bbox: [w, s, e, n] }),
        );
        expect(res.status).toBe(200);
        return ((await res.json()).features as { id: string }[]).map((f) => f.id);
      };
      const exact = await ids('&raw-filter=true');
      expect(exact.length).toBeGreaterThan(0);
      const kept = new Set(await ids(''));
      expect(exact.filter((id) => !kept.has(id))).toEqual([]);
    }, 60_000);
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
      await target.removeSourceFile(folder, 'PACK2_0002.csv');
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
    test('[FR-56] [FR-77] annotations export as CSV with pack, bounding box and area', async () => {
      const made = await c.send('POST', '/collections/annotations/items', {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-17, 48],
              [-16, 48],
              [-16.5, 49.5],
              [-17, 48],
            ],
          ],
        },
        properties: { dataset_key: key(), time_start: null, time_end: null, note: '', tags: [] },
      });
      expect(made.status).toBe(201);
      const id = (await made.json()).id as string;
      const r = await c.send('GET', `/collections/annotations/items?dataset=${dataset.id}&f=csv`);
      expect(r.headers.get('content-type')).toContain('text/csv');
      const lines = (await r.text()).split('\n');
      expect(lines[0]).toBe(
        'id,source,model,model_version,pack,time_start,time_end,bbox_west,bbox_south,' +
          'bbox_east,bbox_north,geometry_wkt,tags,note,dataset_key,created,modified',
      );
      // Whole numbers carry no decimal point; the area keeps every point, not only its box.
      expect(lines.find((l) => l.startsWith(id + ','))).toContain(
        ',manual,,,,,,-17,48,-16,49.5,"POLYGON ((-17 48, -16 48, -16.5 49.5, -17 48))",',
      );
      // A per-pack model's annotations name their pack.
      const all = await c.getJson(
        `/collections/annotations/items?dataset=${dataset.id}&limit=1000`,
      );
      const packed = all.features.find(
        (f: { properties: { pack: string | null } }) => f.properties.pack,
      );
      if (packed)
        expect(lines.find((l) => l.startsWith(packed.id + ','))).toContain(
          `,model,${packed.properties.model},${packed.properties.model_version},${packed.properties.pack},`,
        );
      await c.send('DELETE', `/collections/annotations/items/${id}`);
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
    test('[FR-12] [FR-67] climatology EDR depth levels: z chooses the nearest levels, and a depth with no level is refused', async () => {
      const at = '/collections/climatology';
      const levels = [0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500];
      const meta = await c.getJson(at);
      expect(meta.extent.vertical).toEqual({
        interval: [[0, 500]],
        values: levels,
        vrs: expect.stringContaining('positive down'),
      });
      // Worked by hand from the synthetic field's formula, in March: the surface values
      // are 10.981 °C and 34.34; 100 m gives 4 + 6.981 e^-0.5, 150 m 4 + 6.981 e^-0.75,
      // 300 m 34.34 + 0.3 (1 - e^-1).
      const point = `${at}/position?coords=POINT(-16.2 48.5)&datetime=2026-03-09T00:00:00Z`;
      const top = await c.getJson(point);
      expect(top.domain.axes.z).toEqual({ values: [0] });
      expect(top.ranges.temperature.values).toEqual([10.981]);
      const down = await c.getJson(`${point}&z=110`);
      expect(down.domain.axes.z).toEqual({ values: [100] });
      expect(down.ranges.temperature.values).toEqual([8.234]);
      // A depth exactly between two levels takes the deeper.
      const tie = await c.getJson(`${point}&z=125`);
      expect(tie.domain.axes.z).toEqual({ values: [150] });
      expect(tie.ranges.temperature.values).toEqual([7.298]);
      expect((await c.getJson(`${point}&z=300`)).ranges.salinity.values).toEqual([34.53]);
      // Above the surface takes the shallowest level.
      expect((await c.getJson(`${point}&z=-3`)).domain.axes.z).toEqual({ values: [0] });
      // A box: every level without z, values by month, level, south to north, west to east.
      const box = `${at}/cube?bbox=-17,47,-15,49&datetime=2026-03-09T00:00:00Z`;
      const every = await c.getJson(`${box}&parameter-name=temperature`);
      expect(every.domain.axes.z).toEqual({ values: levels });
      expect(every.ranges.temperature).toMatchObject({
        axisNames: ['t', 'z', 'y', 'x'],
        shape: [1, 12, 3, 3],
      });
      // The cell at -16.5, 48.5 is the fourth of each level.
      expect(every.ranges.temperature.values[3]).toBe(10.981);
      expect(every.ranges.temperature.values[7 * 9 + 3]).toBe(8.234);
      expect((await c.getJson(`${box}&z=0/20`)).domain.axes.z.values).toEqual([0, 5, 10, 20]);
      const some = await c.getJson(`${box}&z=400,7.5,7&parameter-name=temperature`);
      expect(some.domain.axes.z.values).toEqual([5, 10, 500]);
      expect(some.ranges.temperature.shape).toEqual([1, 3, 3, 3]);
      const area = await c.getJson(
        `${at}/area?coords=POLYGON((-17 47,-15 47,-15 49,-17 49,-17 47))&z=100&datetime=2026-03-09T00:00:00Z&parameter-name=temperature`,
      );
      expect(area.ranges.temperature.values[3]).toBe(8.234);
      // North of 60° there is nothing below 100 m: no value, not the level above.
      const north = `${at}/position?coords=POINT(5.5 70.5)&datetime=2026-03-09T00:00:00Z`;
      expect((await c.getJson(`${north}&z=150`)).ranges.temperature.values).toEqual([null]);
      expect((await c.getJson(`${north}&z=100`)).ranges.temperature.values[0]).toBeGreaterThan(0);
      for (const q of [
        'position?coords=POINT(-16 48)&z=0/100',
        'position?coords=POINT(-16 48)&z=600',
        'radius?coords=POINT(-16 48)&within=100&within-units=km&z=10,200',
        'area?coords=POLYGON((-17 47,-15 47,-15 49,-17 49,-17 47))&z=100/50',
        'cube?bbox=-17,47,-15,49&z=',
        'cube?bbox=-17,47,-15,49&z=deep',
        'cube?bbox=-17,47,-15,49&z=501/600',
        'cube?bbox=-17,47,-15,49&z=0/10/20',
        'cube?bbox=-17,47,0,-15,49,100',
        'trajectory?coords=LINESTRING(-17 47,-15 49)&datetime=2000-01-15T00:00:00Z&z=10,20',
      ]) {
        const res = await c.send('GET', `${at}/${q}`);
        expect(res.status, q).toBe(400);
        expect((await res.json()).code, q).toBe('InvalidParameter');
      }
      const deep = await (await c.send('GET', `${at}/cube?bbox=-17,47,-15,49&z=600`)).json();
      expect(deep.description).toContain('0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500');
      // Every level of a wide box passes the size limit; one level of it does not.
      const wide = `${at}/cube?bbox=-180,-60,180,60&datetime=2026-03-09T00:00:00Z`;
      expect((await (await c.send('GET', wide)).json()).code).toBe('TooLarge');
      expect((await c.send('GET', `${wide}&z=50`)).status).toBe(200);
    });
    test('[FR-67] [FR-12] a build compares each reading with the level nearest its own depth', async () => {
      const start = Date.parse(dataset.time_start);
      const span = Date.parse(dataset.time_end) - start;
      const levels = new Set<number>();
      for (let i = 0; i < 12; i++) {
        const from = new Date(start + Math.floor((span * i) / 12 / 1000) * 1000);
        const window = `${from.toISOString()}/${dataset.time_end}`;
        const row = (
          await c.getJson(
            `/collections/observations/items?dataset=${dataset.id}&datetime=${window}&limit=1`,
          )
        ).features[0];
        const { depth, time, climatology__temperature: compared } = row.properties;
        expect(typeof depth, 'the demo trip records a depth').toBe('number');
        const [lon, lat] = row.geometry.coordinates;
        const cov = await c.getJson(
          `/collections/climatology/position?coords=POINT(${lon} ${lat})&datetime=${time}&z=${Math.max(0, depth)}&parameter-name=temperature`,
        );
        expect(Math.abs(cov.ranges.temperature.values[0] - compared)).toBeLessThan(1e-6);
        levels.add(cov.domain.axes.z.values[0]);
      }
      expect(levels.size, 'the trip reaches more than one level').toBeGreaterThan(1);
    });
    test('[FR-12] climatology EDR radius: the cells whose centre is within the distance, south to north then west to east', async () => {
      const meta = await c.getJson('/collections/climatology');
      expect(Object.keys(meta.data_queries)).toEqual([
        'position',
        'radius',
        'area',
        'cube',
        'trajectory',
      ]);
      const at = '/collections/climatology/radius?coords=POINT(0.5 0.5)';
      const cov = await c.getJson(
        `${at}&within=120&within-units=km&datetime=2026-08-01T00:00:00Z/2026-09-01T00:00:00Z`,
      );
      expect(cov.domain.domainType).toBe('MultiPointSeries');
      expect(cov.domain.axes.t.values).toEqual(['2000-08-15T00:00:00Z', '2000-09-15T00:00:00Z']);
      expect(cov.domain.axes.composite).toEqual({
        dataType: 'tuple',
        coordinates: ['x', 'y', 'z'],
        values: [
          [0.5, -0.5, 0],
          [-0.5, 0.5, 0],
          [0.5, 0.5, 0],
          [1.5, 0.5, 0],
          [0.5, 1.5, 0],
        ],
      });
      // Worked by hand from the synthetic field's formula: months outermost.
      expect(cov.ranges.salinity).toMatchObject({
        axisNames: ['t', 'composite'],
        shape: [2, 5],
        values: [35.0, 35.2, 35.2, 35.2, 35.199, 35.013, 35.187, 35.187, 35.187, 35.186],
      });
      expect(cov.ranges.temperature.values.slice(0, 5)).toEqual([
        25.36, 30.34, 30.36, 30.381, 30.06,
      ]);
      // One degree of latitude is 111.195 km: 60 nautical miles (111.12 km) falls short.
      const near = await c.getJson(`${at}&within=60&within-units=nmi`);
      expect(near.domain.axes.composite.values).toEqual([[0.5, 0.5, 0]]);
      // One level only, the one asked for: 35.2 + 0.3 (1 - e^-0.1) at 30 m in August.
      const below = await c.getJson(
        `${at}&within=60&within-units=nmi&z=28&datetime=2026-08-01T00:00:00Z`,
      );
      expect(below.domain.axes.composite.values).toEqual([[0.5, 0.5, 30]]);
      expect(below.ranges.salinity.values).toEqual([35.229]);
      // Across the 180° meridian, and over a pole.
      const far = await c.getJson(
        '/collections/climatology/radius?coords=POINT(179.9 0.5)&within=120000&within-units=m',
      );
      expect(far.domain.axes.composite.values).toEqual([
        [179.5, -0.5, 0],
        [-179.5, 0.5, 0],
        [179.5, 0.5, 0],
        [179.5, 1.5, 0],
      ]);
      const pole = await c.getJson(
        '/collections/climatology/radius?coords=POINT(0 90)&within=120&within-units=km',
      );
      expect(pole.ranges.salinity.shape).toEqual([12, 360]);
      for (const bad of ['&within=0&within-units=km', '&within=10', '&within=10&within-units=mi'])
        expect((await c.send('GET', at + bad)).status).toBe(400);
      const huge = await c.send('GET', `${at}&within=20000&within-units=km`);
      expect(huge.status).toBe(400);
      expect((await huge.json()).code).toBe('TooLarge');
    });
    test('[FR-12] climatology EDR trajectory: the value at each point of a path, for its own month or for one month', async () => {
      const base = '/collections/climatology/trajectory?coords=';
      // 1 Aug 2026, 10 Feb 2027 12:00 and the last second of 2026, in epoch seconds.
      const timed = await c.getJson(
        `${base}LINESTRINGM(-16.2 48.5 1785542400,-15.1 49.2 1802260800,3.7 -10.4 1798761599)&parameter-name=temperature`,
      );
      expect(timed.domain.domainType).toBe('Trajectory');
      expect(timed.domain.axes.composite).toEqual({
        dataType: 'tuple',
        coordinates: ['t', 'x', 'y', 'z'],
        values: [
          ['2026-08-01T00:00:00Z', -16.2, 48.5, 0],
          ['2027-02-10T12:00:00Z', -15.1, 49.2, 0],
          ['2026-12-31T23:59:59Z', 3.7, -10.4, 0],
        ],
      });
      // Worked by hand from the synthetic field's formula: August, February, December.
      expect(timed.ranges).toEqual({
        temperature: {
          type: 'NdArray',
          dataType: 'float',
          axisNames: ['composite'],
          shape: [3],
          values: [15.646, 10.36, 26.173],
        },
      });
      const plain = await c.getJson(
        `${base}LINESTRING(-16.2 48.5,-15.1 49.2,3.7 -10.4)&datetime=2026-03-09T00:00:00Z`,
      );
      expect(plain.domain.axes.composite.values.map((v: unknown[]) => v[0])).toEqual(
        Array(3).fill('2000-03-15T00:00:00Z'),
      );
      expect(plain.ranges.temperature.values).toEqual([10.981, 10.695, 27.088]);
      expect(plain.ranges.salinity.values).toEqual([34.34, 34.32, 35.147]);
      // The whole path at one level: 4 + (surface - 4) e^-0.5 at 100 m.
      const under = await c.getJson(
        `${base}LINESTRING(-16.2 48.5,-15.1 49.2,3.7 -10.4)&datetime=2026-03-09T00:00:00Z&z=100`,
      );
      expect(under.domain.axes.composite.values.map((v: unknown[]) => v[3])).toEqual([
        100, 100, 100,
      ]);
      expect(under.ranges.temperature.values).toEqual([8.234, 8.061, 18.004]);
      // Each point agrees with the position query for the same place and month.
      const point = await c.getJson(
        '/collections/climatology/position?coords=POINT(3.7 -10.4)&datetime=2026-03-09T00:00:00Z',
      );
      expect(point.ranges.temperature.values).toEqual([27.088]);
      for (const bad of [
        'LINESTRING(0 0,1 1)',
        'LINESTRING(0 0,1 1)&datetime=2026-01-01T00:00:00Z/2026-03-01T00:00:00Z',
        'LINESTRINGM(0 0 1785542400,1 1 1785542401)&datetime=2026-01-01T00:00:00Z',
        'LINESTRING(0 0)&datetime=2026-01-01T00:00:00Z',
        'LINESTRING(0 0,1 x)&datetime=2026-01-01T00:00:00Z',
        'LINESTRINGM(0 0 1785542400,1 1 4102444801)',
        'LINESTRING(0 0,1 1)&datetime=2026-01-01T00:00:00Z&parameter-name=oxygen',
      ]) {
        const res = await c.send('GET', base + bad);
        expect(res.status, bad).toBe(400);
        expect((await res.json()).code).toBe('InvalidParameter');
      }
    });
  });
  // The verification extension (contract §9). The target is started with it enabled; that
  // it is off by default is tested per implementation.
  area('verification', () => {
    interface TraceEvent {
      seq: number;
      time: string;
      source: string;
      kind: string;
      [key: string]: unknown;
    }
    const readAll = async (since = 0): Promise<TraceEvent[]> => {
      const out: TraceEvent[] = [];
      for (;;) {
        const page = await c.getJson(`/_trace?since=${since}`);
        if (!page.events.length) return out;
        out.push(...page.events);
        since = page.next;
      }
    };
    const head = async () => (await readAll()).at(-1)?.seq ?? 0;
    const code = async (r: Response, status: number) => {
      expect(r.status).toBe(status);
      return (await r.json()).code as string;
    };

    test('[FR-58] the landing page says the verification extension is on', async () => {
      expect((await c.getJson('/'))['x-uuv-verification']).toBe(true);
    });

    test('[FR-58] each request and response is one http event, in order, refusals included', async () => {
      const start = await head();
      await c.getJson('/conformance');
      await c.send('GET', '/collections/nothing-here/items?limit=1');
      await target.raw(new Request('http://localhost:8743/'));
      await c.exec('fs-list', {}, { origin: 'http://evil.example' });
      await c.getJson('/_inspect/files');
      const events = (await readAll(start)).filter((e) => e.kind === 'http');
      expect(events.map((e) => e.seq)).toEqual(events.map((e) => e.seq).sort((a, b) => a - b));
      expect(
        events.map((e) => [e.method, e.path, (e.response as { status: number }).status]),
      ).toEqual([
        ['GET', '/conformance', 200],
        ['GET', '/collections/nothing-here/items', 404],
        ['GET', '/', 421],
        ['POST', '/processes/fs-list/execution', 403],
      ]);
      const [ok, missing, , refused] = events as unknown as {
        source: string;
        time: string;
        query: string;
        ms: number;
        request: { headers: Record<string, string>; bytes: number; body: string | null };
        response: { headers: Record<string, string>; bytes: number; body: string | null };
      }[];
      expect(ok!.source).toBe('service');
      expect(ok!.time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
      expect(ok!.ms).toBeGreaterThanOrEqual(0);
      expect(ok!.request.headers.host).toBe('127.0.0.1:8743');
      expect(JSON.parse(ok!.response.body!).conformsTo.length).toBeGreaterThan(0);
      expect(ok!.response.bytes).toBe(new TextEncoder().encode(ok!.response.body!).length);
      expect(ok!.response.headers['content-type']).toContain('application/json');
      expect(missing!.query).toBe('limit=1');
      expect(refused!.request.headers.origin).toBe('http://evil.example');
      expect(JSON.parse(refused!.request.body!)).toEqual({ inputs: {} });
      expect(refused!.request.bytes).toBe(refused!.request.body!.length);
    });

    test('[FR-58] a large or binary body is reported by size only', async () => {
      const start = await head();
      const r = await c.send(
        'GET',
        `/collections/observations/items?dataset=${dataset.id}&f=arrow&datetime=${dataset.time_start}/${dataset.time_end}&limit=20000`,
      );
      const size = (await r.arrayBuffer()).byteLength;
      const event = (await readAll(start)).find((e) => e.kind === 'http')!;
      expect(event.response).toMatchObject({ status: 200, bytes: size, body: null });
    });

    test('[FR-58] trace reads page with since, next and limit, and report nothing dropped', async () => {
      const first = await c.getJson('/_trace?limit=2');
      expect(first.events.map((e: TraceEvent) => e.seq)).toEqual([1, 2]);
      expect(first).toMatchObject({ next: 2, dropped: 0 });
      const second = await c.getJson('/_trace?since=2&limit=1');
      expect(second.events.map((e: TraceEvent) => e.seq)).toEqual([3]);
      const top = await head();
      expect(await c.getJson(`/_trace?since=${top}`)).toEqual({
        events: [],
        next: top,
        dropped: 0,
      });
      // A reader from an earlier run of the backend (its number is beyond the newest event).
      expect((await c.getJson(`/_trace?since=${top + 1000}&limit=1`)).events[0].seq).toBe(1);
      for (const q of ['since=x', 'since=-1', 'limit=0', 'limit=1001', 'wait=26', 'wait=soon'])
        expect(await code(await c.send('GET', `/_trace?${q}`), 400), q).toBe('InvalidParameter');
    });

    test('[FR-58] a trace read waits for the next event when asked to', async () => {
      const top = await head();
      const started = Date.now();
      expect((await c.getJson(`/_trace?since=${top}&wait=0.3`)).events).toEqual([]);
      expect(Date.now() - started).toBeGreaterThanOrEqual(250);
      const waiting = c.getJson(`/_trace?since=${top}&wait=20`);
      await new Promise((r) => setTimeout(r, 100));
      await c.getJson('/conformance');
      const woken = await waiting;
      expect(woken.events[0]).toMatchObject({ kind: 'http', path: '/conformance' });
      expect(Date.now() - started).toBeLessThan(10_000);
    });

    test('[FR-58] a build shows its job states and the lines on the worker pipe', async () => {
      const events = await readAll();
      const jobs = events.filter((e) => e.kind === 'job');
      const mine = jobs.filter((e) => e.job === jobs[0]!.job);
      expect(mine[0]).toMatchObject({
        source: 'service',
        process: 'trip-import',
        dataset: dataset.id,
        status: 'accepted',
        progress: 0,
        queue_position: 1,
      });
      const states = mine.map((e) => e.status);
      expect(states[1]).toBe('running');
      expect(states.at(-1)).toBe('successful');
      expect(mine.at(-1)).toMatchObject({ progress: 100, queue_position: 0 });
      const progress = mine.map((e) => e.progress as number);
      expect(progress).toEqual([...progress].sort((a, b) => a - b));

      const pipe = events.filter((e) => e.kind === 'pipe');
      expect(pipe[0]).toMatchObject({
        source: 'service',
        direction: 'to-worker',
        line: { kind: 'build', folder: dataset.source_folder },
      });
      expect((pipe[0]!.line as { models: string[] }).models.length).toBeGreaterThan(0);
      const stages = pipe
        .filter((e) => e.direction === 'from-worker')
        .map((e) => (e.line as { stage?: string }).stage)
        .filter((s): s is string => typeof s === 'string');
      expect([...new Set(stages)]).toEqual([
        'read',
        'packs',
        'models',
        'climatology',
        'levels',
        'store',
      ]);
      expect(pipe[0]!.seq).toBeLessThan(pipe.find((e) => e.direction === 'from-worker')!.seq);
    });

    test('[FR-58] inspect lists the roots and folders, and never leaves a root', async () => {
      const roots: { id: string; label: string; path: string }[] = (
        await c.getJson('/_inspect/files')
      ).roots;
      const ids = roots.map((r) => r.id);
      expect(ids.slice(0, 2)).toEqual(['user', 'trips-1']);
      expect(ids).toContain(`dataset-${dataset.id}`);
      expect(roots.find((r) => r.id === `dataset-${dataset.id}`)!.path).toBe(dataset.source_folder);

      const user = await c.getJson('/_inspect/files?root=user');
      expect(user).toMatchObject({ root: 'user', path: '' });
      const mapping = user.entries.find((e: { name: string }) => e.name === 'mapping.csv');
      expect(mapping).toMatchObject({ path: 'mapping.csv', kind: 'file' });
      expect(mapping.size).toBeGreaterThan(0);
      const kinds: string[] = user.entries.map((e: { kind: string }) => e.kind);
      expect(kinds).toEqual(
        [...kinds].sort((a, b) => Number(a !== 'folder') - Number(b !== 'folder')),
      );

      const source = await c.getJson(`/_inspect/files?root=dataset-${dataset.id}`);
      const names: string[] = source.entries.map((e: { name: string }) => e.name);
      for (const f of dataset.files.flatMap((p) => p.files)) expect(names).toContain(f.name);
      expect(names).toEqual([...names].sort());

      const get = (q: string) => c.send('GET', `/_inspect/files?${q}`);
      expect(await code(await get('root=nowhere'), 404)).toBe('NoSuchRoot');
      expect(await code(await get('root=user&path=../x'), 400)).toBe('OutsideRoot');
      expect(await code(await get('root=user&path=/etc'), 400)).toBe('OutsideRoot');
      expect(await code(await get('root=user&path=no-such-folder'), 404)).toBe('NoSuchFile');
      expect(await code(await get('root=user&path=mapping.csv'), 400)).toBe('NotAFolder');
    });

    test('[FR-58] inspect reads a text file in whole characters, with its SHA-256', async () => {
      const file = dataset.files[0]!.files[0]!;
      const at = `root=dataset-${dataset.id}&path=${file.name}`;
      const whole = await c.getJson(`/_inspect/file?${at}&limit=1048576`);
      const bytes = new TextEncoder().encode(whole.text);
      expect(whole).toMatchObject({
        root: `dataset-${dataset.id}`,
        path: file.name,
        offset: 0,
        length: bytes.length,
      });
      expect(whole.eof).toBe(whole.size === bytes.length);
      expect(whole.text.split('\n')[0]).toContain('Time');
      if (whole.eof) {
        expect(whole.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
        expect(file.hash).toContain(whole.sha256);
      }
      const part = await c.getJson(`/_inspect/file?${at}&offset=5&limit=10`);
      expect(part).toMatchObject({
        text: whole.text.slice(5, 15),
        offset: 5,
        length: 10,
        eof: false,
        size: whole.size,
        sha256: whole.sha256,
      });
      // The default read is the first 65 536 bytes.
      const first = await c.getJson(`/_inspect/file?${at}`);
      expect(first.length).toBe(Math.min(whole.size, 65_536));

      // mapping.csv holds "°C": a read that would cut the two-byte character gives whole ones.
      const mapping = await c.getJson('/_inspect/file?root=user&path=mapping.csv&limit=1048576');
      const raw = new TextEncoder().encode(mapping.text);
      const cut = raw.indexOf(0xc2);
      expect(cut).toBeGreaterThan(0);
      const before = await c.getJson(`/_inspect/file?root=user&path=mapping.csv&limit=${cut + 1}`);
      expect(before).toMatchObject({
        length: cut,
        text: mapping.text.slice(0, before.text.length),
      });
      const after = await c.getJson(
        `/_inspect/file?root=user&path=mapping.csv&offset=${cut + 1}&limit=3`,
      );
      expect(after.offset).toBe(cut + 2);
      expect(new TextDecoder().decode(raw.subarray(cut + 2, cut + 2 + after.length))).toBe(
        after.text,
      );

      const get = (q: string) => c.send('GET', `/_inspect/file?${q}`);
      expect(await code(await get('root=user&path=missing.txt'), 404)).toBe('NoSuchFile');
      expect(await code(await get('root=user'), 400)).toBe('NotAFile');
      expect(await code(await get(`${at}&limit=0`), 400)).toBe('InvalidParameter');
      expect(await code(await get(`${at}&limit=1048577`), 400)).toBe('InvalidParameter');
      expect(await code(await get(`${at}&offset=-1`), 400)).toBe('InvalidParameter');
    });

    test('[FR-58] inspect SQL is read-only, and SQL and NetCDF refuse other files', async () => {
      const sql = (body: unknown, headers: Record<string, string> = {}) =>
        c.send('POST', '/_inspect/sql', body, headers);
      const csv = { root: `dataset-${dataset.id}`, path: dataset.files[0]!.files[0]!.name };
      expect(await code(await sql({ ...csv, sql: 'SELECT 1' }), 400)).toBe('NotSqlite');
      expect(
        await code(await sql({ root: 'user', path: 'none.sqlite', sql: 'SELECT 1' }), 404),
      ).toBe('NoSuchFile');
      expect(await code(await sql({ root: 'nowhere', path: 'x', sql: 'SELECT 1' }), 404)).toBe(
        'NoSuchRoot',
      );
      expect(await code(await sql({ ...csv }), 400)).toBe('InvalidParameter');
      expect(await code(await sql({ ...csv, sql: 'SELECT 1', limit: 1001 }), 400)).toBe(
        'InvalidParameter',
      );
      expect(
        await code(await sql({ ...csv, sql: 'SELECT 1' }, { origin: 'http://evil.example' }), 403),
      ).toBe('ForbiddenOrigin');
      const netcdf = (q: string) => c.send('GET', `/_inspect/netcdf?${q}`);
      expect(await code(await netcdf(`root=${csv.root}&path=${csv.path}`), 400)).toBe('NotNetcdf');
      expect(await code(await netcdf('root=user&path=none.nc'), 404)).toBe('NoSuchFile');

      // Where the backend holds a NetCDF file (the browser build ships a synthetic one).
      const user = await c.getJson('/_inspect/files?root=user');
      const nc = user.entries.find((e: { name: string }) => e.name.endsWith('.nc'));
      if (nc) {
        const meta = await c.getJson(`/_inspect/netcdf?root=user&path=${nc.name}`);
        expect(meta.dimensions).toMatchObject({ time: 12 });
        const temp = meta.variables.find((v: { name: string }) => v.name === 'temperature');
        expect(temp.dimensions).toEqual(['time', 'lat', 'lon']);
        const cut = (
          await c.getJson(
            `/_inspect/netcdf?root=user&path=${nc.name}&variable=temperature&index=time:0`,
          )
        ).slice;
        expect(cut.shape).toEqual([meta.dimensions.lat, meta.dimensions.lon]);
        expect(cut.values.length).toBe(meta.dimensions.lat);
        expect(cut.coordinates.lat.length).toBe(meta.dimensions.lat);
        expect(
          await code(await netcdf(`root=user&path=${nc.name}&variable=temperature`), 400),
        ).toBe('SliceTooLarge');
      }

      // Where the backend keeps SQLite files (the service), query one and try to change it.
      const db = user.entries.find((e: { name: string }) => e.name === 'user.sqlite');
      if (!db) return;
      const at = { root: 'user', path: 'user.sqlite' };
      const one = await (
        await sql({ ...at, sql: "SELECT 1 AS a, x'0102' AS b, NULL AS c, 'é' AS d" })
      ).json();
      expect(one).toEqual({
        columns: ['a', 'b', 'c', 'd'],
        rows: [[1, { bytes: 2 }, null, 'é']],
        truncated: false,
      });
      const many = await (
        await sql({
          ...at,
          sql: 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50) SELECT i FROM n',
          limit: 7,
        })
      ).json();
      expect(many.rows.length).toBe(7);
      expect(many.truncated).toBe(true);
      for (const bad of ['CREATE TABLE x(a)', 'DELETE FROM meta', 'SELECT 1; SELECT 2', 'not sql'])
        expect(await code(await sql({ ...at, sql: bad }), 400), bad).toBe('InvalidSql');
      const data = await (
        await sql({
          root: 'user',
          path: `datasets/${dataset.id}.sqlite`,
          sql: "SELECT count(*) FROM sqlite_master WHERE type = 'table'",
        })
      ).json();
      expect(data.rows[0][0]).toBeGreaterThan(0);
    });
  });
}
