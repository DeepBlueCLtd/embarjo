/** Processes and jobs (contract §4). */
import type {
  ModelDescriptor,
  ProcessId,
  RegistrationCheck,
  SystemStatus,
  ExistingTripPreview,
  TripPreviewResult,
} from '@embarjo/contracts';
import {
  ANALYST_PROCESSES,
  ASYNC_PROCESSES,
  COMMAND_LINE_PROCESSES,
  derivedName,
  fromIso,
  parseMapping,
} from '@embarjo/contracts';
import { estimateSize, MIN_FREE_DISK } from '../build';
import { CLIMATOLOGY_VARIABLES, mappingProblems } from '../climatology';
import type { DatasetRecord, JobRecord, MockCore } from '../core';
import { datasetId, mappingVersion, nowIso } from '../core';
import type { Router } from '../http';
import { HttpError, json, readJson } from '../http';
import { combinePacks, parseTrip, sha256, tripShapeProblem, type TripFile } from '../ingest';
import type { JobEngine } from '../jobs';
import { runModels, orderModels } from '../models';
import { ROOT } from '../vfs';

type Inputs = Record<string, unknown>;

const str = (inputs: Inputs, key: string): string => {
  const v = inputs[key];
  if (typeof v !== 'string' || v.trim() === '')
    throw new HttpError(400, 'InvalidInput', `input "${key}" is required`);
  return v;
};

function dataset(core: MockCore, inputs: Inputs): DatasetRecord {
  const id = str(inputs, 'dataset');
  const d = core.state.datasets[id];
  if (!d) throw new HttpError(404, 'NotFound', `dataset ${id} not found`);
  return d;
}

function jobDoc(job: JobRecord) {
  const { inputs: _i, cancelRequested: _c, ...info } = job;
  return {
    ...info,
    type: 'process',
    links: [
      { href: `/jobs/${job.jobID}`, rel: 'self' },
      { href: `/jobs/${job.jobID}/results`, rel: 'results' },
    ],
  };
}

export function registerProcesses(router: Router, core: MockCore, jobs: JobEngine): void {
  const all = [...ANALYST_PROCESSES, ...COMMAND_LINE_PROCESSES];
  router.add('GET', '/processes', () =>
    json({
      processes: all.map((id) => ({
        id,
        version: '1.0.0',
        jobControlOptions: (ASYNC_PROCESSES as readonly string[]).includes(id)
          ? ['async-execute']
          : ['sync-execute'],
        links: [{ href: `/processes/${id}`, rel: 'self' }],
      })),
      links: [],
    }),
  );
  router.add('GET', '/processes/{id}', (_r, { id }) => {
    if (!(all as readonly string[]).includes(id!))
      throw new HttpError(404, 'NoSuchProcess', `process ${id} not found`);
    return json({
      id,
      version: '1.0.0',
      jobControlOptions: (ASYNC_PROCESSES as readonly string[]).includes(id!)
        ? ['async-execute']
        : ['sync-execute'],
    });
  });

  router.add('POST', '/processes/{id}/execution', async (req, { id }) => {
    if (!(all as readonly string[]).includes(id!))
      throw new HttpError(404, 'NoSuchProcess', `process ${id} not found`);
    const body = await readJson<{ inputs?: Inputs }>(req);
    const inputs = body.inputs ?? {};
    // FR-20: registry and reference-data processes are for the command-line tool only.
    if (
      (COMMAND_LINE_PROCESSES as readonly string[]).includes(id!) &&
      (req.headers.get('origin') ?? req.headers.get('x-mock-origin')) !== null
    ) {
      throw new HttpError(
        403,
        'CommandLineOnly',
        `${id} is called only by the helper's command-line tool`,
      );
    }
    if ((ASYNC_PROCESSES as readonly string[]).includes(id!)) {
      const job = await startAsync(core, jobs, id as ProcessId, inputs);
      if ('result' in job) return json(job.result, 200);
      return json(jobDoc(job), 201, { location: `/jobs/${job.jobID}` });
    }
    return json(await runSync(core, jobs, id as ProcessId, inputs));
  });

  router.add('GET', '/jobs', () => json({ jobs: core.state.jobs.map(jobDoc), links: [] }));
  router.add('GET', '/jobs/{id}', (_r, { id }) => {
    const job = jobs.get(id!);
    if (!job) throw new HttpError(404, 'NoSuchJob', `job ${id} not found`);
    return json(jobDoc(job));
  });
  router.add('GET', '/jobs/{id}/results', (_r, { id }) => {
    const job = jobs.get(id!);
    if (!job) throw new HttpError(404, 'NoSuchJob', `job ${id} not found`);
    if (job.status !== 'successful')
      throw new HttpError(404, 'ResultNotReady', `job ${id} is ${job.status}`);
    const variant = (job.inputs as { variant?: string }).variant;
    return json(variant ? { dataset: job.dataset, variant } : { dataset: job.dataset });
  });
  router.add('DELETE', '/jobs/{id}', async (_r, { id }) => {
    const job = await jobs.cancel(id!);
    if (!job) throw new HttpError(404, 'NoSuchJob', `job ${id} not found`);
    return json(jobDoc(job));
  });
}

async function startAsync(
  core: MockCore,
  jobs: JobEngine,
  id: ProcessId,
  inputs: Inputs,
): Promise<JobRecord | { result: unknown }> {
  if (id === 'trip-import') {
    const folder = core.vfs.normalise(str(inputs, 'folder'));
    const label = str(inputs, 'label');
    if (!core.vfs.isTripFolder(folder))
      throw new HttpError(400, 'NotATripFolder', `${folder} holds no trip files`);
    const files = core.vfs.files(folder);
    checkShape(files);
    const hashes = await Promise.all(files.map((f) => sha256(f.text)));
    const dsid = await datasetId(hashes);
    rememberFolder(core, folder);
    const existing = core.state.datasets[dsid];
    if (existing && existing.status !== 'deleted_annotations_retained') {
      const onExisting = inputs.on_existing;
      if (onExisting === 'open') return { result: { dataset: dsid, existing: true } };
      if (onExisting !== 'rebuild') {
        throw new HttpError(
          409,
          'AlreadyImported',
          `this file set is already imported as ${dsid}; choose on_existing "open" or "rebuild"`,
        );
      }
      return jobs.submit('dataset-rebuild', dsid, { dataset: dsid });
    }
    // New import (or re-import of a deleted one: its retained annotations reattach, FR-03).
    const now = nowIso();
    core.state.datasets[dsid] = {
      id: dsid,
      label,
      source_folder: folder,
      sources_present: true,
      files: [],
      quarantined: [],
      dropped_repeats: [],
      time_start: null,
      time_end: null,
      packs: [],
      status: 'building',
      pending_resolution: false,
      models: [],
      variants: [],
      format_version: '',
      climatology_version: '',
      mapping_version: '',
      size_bytes: 0,
      bbox: null,
      parameters: {},
      built_with: '',
      created: existing?.created ?? now,
    };
    await core.save();
    return jobs.submit(id, dsid, inputs);
  }
  const d = dataset(core, inputs);
  if (
    d.status === 'deleted_annotations_retained' ||
    (d.status === 'building' && d.built_with === '')
  ) {
    throw new HttpError(409, 'NotBuilt', `dataset ${d.id} has no built version`);
  }
  if (id === 'dataset-rebuild') {
    const present = new Set(core.vfs.files(d.source_folder).map((f) => f.name));
    const missing = d.files
      .flatMap((s) => s.files)
      .filter((f) => !present.has(f.name))
      .map((f) => f.name);
    if (missing.length) {
      d.sources_present = false;
      await core.save();
      throw new HttpError(
        409,
        'SourcesMissing',
        `rebuild refused: source files missing or changed: ${missing.join(', ')}`,
      );
    }
    return jobs.submit(id, d.id, inputs);
  }
  // cold-start-run
  const start = str(inputs, 'start_time');
  const window = inputs.window;
  str(inputs, 'label');
  if (
    !Array.isArray(window) ||
    window.length !== 2 ||
    window.some((w) => typeof w !== 'string' || Number.isNaN(fromIso(w)))
  ) {
    throw new HttpError(400, 'InvalidInput', 'window must be [start, end] UTC timestamps');
  }
  if (Number.isNaN(fromIso(start)))
    throw new HttpError(400, 'InvalidInput', 'start_time must be a UTC timestamp');
  return jobs.submit(id, d.id, inputs);
}

function rememberFolder(core: MockCore, folder: string): void {
  core.state.recent = [folder, ...core.state.recent.filter((f) => f !== folder)].slice(0, 10);
}

async function runSync(
  core: MockCore,
  jobs: JobEngine,
  id: ProcessId,
  inputs: Inputs,
): Promise<unknown> {
  switch (id) {
    case 'fs-list': {
      const raw =
        typeof inputs.path === 'string' && inputs.path.trim()
          ? core.vfs.normalise(inputs.path)
          : null;
      if (raw !== null && !core.vfs.exists(raw))
        throw new HttpError(404, 'NotFound', `${raw} does not exist`);
      const parent = raw && raw !== '/' ? raw.split('/').slice(0, -1).join('/') || '/' : null;
      return {
        path: raw,
        parent,
        entries: raw ? core.vfs.list(raw) : core.vfs.list(ROOT),
        roots: [ROOT],
        drives: ['/'],
        recent: core.state.recent,
      };
    }
    case 'trip-preview':
      return preview(core, core.vfs.normalise(str(inputs, 'folder')));
    case 'build-resolve': {
      const d = dataset(core, inputs);
      const choice = inputs.choice;
      if (choice !== 'keep' && choice !== 'discard')
        throw new HttpError(400, 'InvalidInput', 'choice must be keep or discard');
      if (!d.pending_resolution)
        throw new HttpError(
          409,
          'NothingPending',
          `dataset ${d.id} has no build awaiting a choice`,
        );
      await jobs.resolve(d, choice);
      const after = core.state.datasets[d.id];
      return { dataset: d.id, status: after ? after.status : 'discarded' };
    }
    case 'dataset-delete': {
      const d = dataset(core, inputs);
      if (jobs.jobFor(d.id))
        throw new HttpError(409, 'Busy', `dataset ${d.id} has a running or queued job`);
      await core.dropData(`data:${d.id}`);
      for (const v of d.variants) await core.dropData(`variant:${d.id}:${v.id}`);
      d.variants = [];
      d.status = 'deleted_annotations_retained';
      d.pending_resolution = false;
      // Model annotations go with the dataset; manual ones are kept (FR-14).
      for (const [aid, a] of Object.entries(core.state.annotations)) {
        if (
          a.source === 'model' &&
          a.dataset_key.every((h) => d.files.some((s) => s.files.some((f) => f.hash === h)))
        ) {
          delete core.state.annotations[aid];
        }
      }
      await core.save();
      return { dataset: d.id, status: d.status };
    }
    case 'dataset-relabel': {
      const d = dataset(core, inputs);
      d.label = str(inputs, 'label');
      await core.save();
      return { dataset: d.id, label: d.label };
    }
    case 'variant-delete': {
      const d = dataset(core, inputs);
      const v = str(inputs, 'variant');
      if (!d.variants.some((x) => x.id === v))
        throw new HttpError(404, 'NotFound', `variant ${v} not found`);
      d.variants = d.variants.filter((x) => x.id !== v);
      await core.dropData(`variant:${d.id}:${v}`);
      for (const [aid, a] of Object.entries(core.state.annotations))
        if (a.variant === v) delete core.state.annotations[aid];
      await core.save();
      return { dataset: d.id, variants: d.variants };
    }
    case 'tags-rename':
    case 'tags-merge': {
      const given = str(inputs, 'to').trim();
      const from = id === 'tags-rename' ? [str(inputs, 'from')] : (inputs.from as unknown);
      if (!Array.isArray(from) || from.length === 0)
        throw new HttpError(400, 'InvalidInput', 'from must list tags');
      const lower = new Set(from.map((f) => String(f).toLowerCase()));
      const to = existingSpelling(Object.values(core.state.annotations), given, lower);
      for (const a of Object.values(core.state.annotations)) {
        if (!a.tags.some((t) => lower.has(t.toLowerCase()))) continue;
        const kept = a.tags.filter(
          (t) => !lower.has(t.toLowerCase()) && t.toLowerCase() !== to.toLowerCase(),
        );
        a.tags = [...kept, to];
        a.modified = nowIso();
      }
      await core.save();
      const counts: Record<string, number> = {};
      for (const a of Object.values(core.state.annotations))
        for (const t of a.tags) counts[t] = (counts[t] ?? 0) + 1;
      return { counts };
    }
    case 'system-status': {
      const status: SystemStatus = {
        server_up: true,
        running_job: jobs.runningJob() ? jobDoc(jobs.runningJob()!) : null,
        queued_jobs: jobs
          .active()
          .filter((j) => j.status !== 'running')
          .map(jobDoc),
        recent_model_failures: core.state.failures.slice(0, 10),
        free_disk_bytes: core.freeDiskBytes,
        missing_paths: Object.values(core.state.datasets)
          .filter(
            (d) => d.status !== 'deleted_annotations_retained' && !core.vfs.exists(d.source_folder),
          )
          .map((d) => ({ kind: 'trip_folder' as const, path: d.source_folder, owner: d.id })),
      };
      return status;
    }
    case 'model-register':
      return registerModel(core, inputs);
    case 'model-disable':
    case 'model-enable':
    case 'model-remove':
    case 'model-revert':
      return changeModel(core, id, inputs);
    case 'climatology-install': {
      const path = str(inputs, 'path');
      if (!/\.nc$/i.test(path)) return { ok: false, reasons: [`${path} is not a NetCDF file`] };
      core.state.climatology.version = `synthetic-clim-${(await sha256(path)).slice(0, 8)}`;
      await core.save();
      return {
        ok: true,
        version: core.state.climatology.version,
        variables: Object.keys(CLIMATOLOGY_VARIABLES),
      };
    }
    case 'mapping-update': {
      const text = str(inputs, 'mapping');
      const { entries, errors } = parseMapping(text);
      if (errors.length) return { ok: false, errors };
      const problems = mappingProblems(entries, text, core.state.climatology.version);
      if (problems.length) return { ok: false, errors: problems };
      core.state.mapping = { version: await mappingVersion(text), text };
      await core.save();
      return { ok: true, version: core.state.mapping.version };
    }
  }
  throw new HttpError(400, 'NotSync', `${id} runs asynchronously`);
}

/**
 * The spelling a rename or merge writes (OQ-20): if another tag already has `to`'s
 * letters in another case, its spelling (the most used, ties in code point order);
 * otherwise `to` as given.
 */
function existingSpelling(
  annotations: { tags: string[] }[],
  to: string,
  from: Set<string>,
): string {
  if (from.has(to.toLowerCase())) return to;
  const uses = new Map<string, number>();
  for (const a of annotations)
    for (const t of a.tags)
      if (t.toLowerCase() === to.toLowerCase()) uses.set(t, (uses.get(t) ?? 0) + 1);
  const best = [...uses].sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0))[0];
  return best ? best[0] : to;
}

function checkShape(files: TripFile[]): void {
  const problem = tripShapeProblem(files);
  if (problem) throw new HttpError(400, problem.code, problem.message);
}

/**
 * The dataset a file set is already imported as, found from the file hashes alone
 * (FR-03); none for a new file set or a deleted dataset.
 */
async function importedAs(
  core: MockCore,
  files: TripFile[],
): Promise<ExistingTripPreview['existing_dataset'] | null> {
  const hashes = await Promise.all(files.map((f) => sha256(f.text)));
  const existing = core.state.datasets[await datasetId(hashes)];
  if (!existing || existing.status === 'deleted_annotations_retained') return null;
  return { id: existing.id, status: existing.status };
}

async function preview(core: MockCore, folder: string): Promise<TripPreviewResult> {
  if (!core.vfs.isTripFolder(folder))
    throw new HttpError(400, 'NotATripFolder', `${folder} holds no trip files`);
  const files = core.vfs.files(folder);
  checkShape(files);
  // An imported file set is answered from its hashes: no row is read (contract §4).
  const imported = await importedAs(core, files);
  if (imported) return { folder, existing_dataset: imported };
  const parsed = await parseTrip(files, core.mapping());
  const readings = combinePacks(parsed.packs);
  const hashes = parsed.packs.flatMap((p) => p.files.map((f) => f.hash));
  const existing = core.state.datasets[await datasetId(hashes)];
  const estimated = estimateSize(readings.time.length, Object.keys(readings.numeric).length + 8);
  return {
    folder,
    packs: readings.spans.map((s) => ({
      id: s.id,
      files: parsed.packs.find((p) => p.pack === s.id)!.files.map((f) => f.name),
      time_start: s.time_start,
      time_end: s.time_end,
      rows: s.rows,
    })),
    boundaries: parsed.boundaries,
    dropped_repeats: parsed.dropped,
    quarantined: parsed.quarantined,
    estimated_size_bytes: estimated,
    free_disk_bytes: core.freeDiskBytes,
    // Warn when the import would leave less than the minimum free (FR-09, OQ-11).
    low_disk_warning: core.freeDiskBytes - estimated < MIN_FREE_DISK,
    existing_dataset: existing ? { id: existing.id, status: existing.status } : null,
  };
}

const REQUIRED: (keyof ModelDescriptor)[] = [
  'name',
  'version',
  'inputs',
  'outputs',
  'annotations',
  'seed',
];

/** FR-20: registration checks, then a trial run on a synthetic chunk. */
async function registerModel(core: MockCore, inputs: Inputs) {
  const path = str(inputs, 'path');
  const descriptor = inputs.descriptor as ModelDescriptor | undefined;
  const checks: RegistrationCheck[] = [];
  const check = (name: string, ok: boolean, reason: string) =>
    checks.push({ check: name, ok, reason: ok ? null : reason });
  const model = core.models.get(path.replace(/^\.?\//, ''));
  check('script exists', !!model, `no model script at ${path}`);
  const missing = REQUIRED.filter((k) => descriptor?.[k] === undefined);
  check('required fields', missing.length === 0, `descriptor lacks ${missing.join(', ')}`);
  const warnings = path.startsWith('models/')
    ? []
    : [`${path} is outside models/: not covered by backup or upgrade`];
  if (!model || missing.length || !descriptor) return { ok: false, checks, warnings };
  const candidate = { ...model, descriptor };
  const others = core.activeModels().filter((m) => m.entry.name !== descriptor.name);
  const mapping = core.mapping();
  const available = new Set<string>([...mapping.keys()]);
  for (const o of others)
    for (const out of o.entry.outputs) available.add(derivedName(o.entry.name, out.name));
  const absent = descriptor.inputs.filter((i) => !available.has(i));
  check('inputs exist', absent.length === 0, `unknown inputs: ${absent.join(', ')}`);
  const knownUnits = new Set([
    '',
    '1',
    '°C',
    '°C/min',
    '°',
    '°/s',
    'm',
    'm/s',
    'dbar',
    'mS/cm',
    'kg/m3',
    's',
    'count',
    ...[...mapping.values()].map((m) => m.unit),
  ]);
  const badUnits = descriptor.outputs
    .filter((o) => !knownUnits.has(o.unit))
    .map((o) => `${o.name} (${o.unit})`);
  check(
    'units known',
    badUnits.length === 0,
    `units not known to the mapping: ${badUnits.join(', ')}`,
  );
  const outNames = descriptor.outputs.map((o) => derivedName(descriptor.name, o.name));
  const taken = new Set(
    others.flatMap((o) => o.entry.outputs.map((x) => derivedName(o.entry.name, x.name))),
  );
  const dup = outNames.filter((n, i) => outNames.indexOf(n) !== i || taken.has(n));
  check('no duplicate outputs', dup.length === 0, `duplicate outputs: ${dup.join(', ')}`);
  let cycle: string | null = null;
  try {
    orderModels([...others.map((o) => o.model), candidate]);
  } catch (e) {
    cycle = (e as Error).message;
  }
  check('no dependency cycles', cycle === null, cycle ?? '');
  if (checks.some((c) => !c.ok)) return { ok: false, checks, warnings };
  // Trial run on a synthetic chunk of 10 000 rows [proposed] within 60 s [proposed] (FR-20, FR-21).
  const n = 10_000;
  const rows = {
    time: Float64Array.from({ length: n }, (_v, i) => 1.7e9 + i),
    pack: new Array<string>(n).fill('pack1'),
    lat: new Float64Array(n).fill(50),
    lon: new Float64Array(n).fill(-10),
    numeric: Object.fromEntries(
      [...mapping.values()]
        .filter((m) => m.kind !== 'categorical' && m.kind !== 'text')
        .map((m) => [
          m.parameter,
          Float64Array.from({ length: n }, (_v, i) => 10 + Math.sin(i / 100)),
        ]),
    ),
    text: Object.fromEntries(
      [...mapping.values()]
        .filter((m) => m.kind === 'categorical' || m.kind === 'text')
        .map((m) => [m.parameter, new Array(n).fill('survey')]),
    ),
  };
  const trial = await runModels(
    rows,
    [...others.map((o) => o.model), candidate],
    {},
    { hangMs: Math.min(core.opts.hangMs ?? 60_000, 60_000) },
  );
  const outcome = trial.outcomes.find((o) => o.name === descriptor.name)!;
  check('trial run', outcome.outcome === 'ok', outcome.message ?? 'trial run failed');
  if (outcome.outcome !== 'ok') return { ok: false, checks, warnings };
  const entry = await core.registryEntry(candidate);
  entry.path = path;
  for (const e of core.state.registry)
    if (e.name === entry.name && e.state !== 'superseded') e.state = 'superseded';
  core.state.registry = core.state.registry.filter(
    (e) => !(e.name === entry.name && e.version === entry.version),
  );
  core.state.registry.push(entry);
  await core.save();
  return { ok: true, checks, warnings, entry, stale: staleIds(core) };
}

function staleIds(core: MockCore): string[] {
  return Object.values(core.state.datasets)
    .filter((d) => core.isStale(d))
    .map((d) => d.id);
}

async function changeModel(core: MockCore, id: ProcessId, inputs: Inputs) {
  const name = str(inputs, 'name');
  const versions = core.state.registry.filter((e) => e.name === name);
  if (!versions.length) throw new HttpError(404, 'NotFound', `model ${name} is not registered`);
  const current = versions.find((e) => e.state !== 'superseded');
  if (id === 'model-disable' || id === 'model-enable') {
    if (!current)
      throw new HttpError(409, 'NoCurrentVersion', `model ${name} has no current version`);
    current.state = id === 'model-disable' ? 'disabled' : 'active';
  } else if (id === 'model-remove') {
    core.state.registry = core.state.registry.filter((e) => e.name !== name);
  } else {
    const version = str(inputs, 'version');
    const target = versions.find((e) => e.version === version);
    if (!target)
      throw new HttpError(404, 'NotFound', `model ${name} has no registered version ${version}`);
    for (const e of versions) e.state = 'superseded';
    target.state = 'active';
  }
  await core.save();
  return {
    name,
    registry: core.state.registry.filter((e) => e.name === name),
    stale: staleIds(core),
  };
}
