/**
 * One build (import, rebuild or cold start) in the mock, mirroring the service's build
 * worker (architecture §3.2): read and quarantine, one row per pack reading, run models,
 * climatology comparison, overview levels, then a new dataset version.
 */
import type { ModelRegistryProperties, ParameterKind } from '@embarjo/contracts';
import { derivedName, toIso } from '@embarjo/contracts';
import { climatologyValue } from './climatology';
import type { DatasetRecord, JobRecord, MockCore, ParameterInfo } from './core';
import { FORMAT_VERSION } from './core';
import type { ColumnSet, DatasetData } from './dataset';
import { buildLevels, lowerBound } from './dataset';
import { combinePacks, parseTrip, tripShapeProblem } from './ingest';
import type { RunResult } from './models';
import { runModels } from './models';

export class Cancelled extends Error {}
export class BuildFailed extends Error {}

export interface StepFn {
  (progress: number, message: string, stage: string): Promise<void>;
}

export interface BuildOutput {
  data: DatasetData;
  record: Partial<DatasetRecord>;
  run: RunResult;
}

/** FR-02 low-disk warning (2 GB left after import, OQ-11) and FR-09 job floor [proposed]. */
export const MIN_FREE_DISK = 2e9;

export function estimateSize(rows: number, params: number): number {
  return Math.round(rows * (params + 3) * 8 * 1.4);
}

/** Read, quarantine, pair, model, compare, summarise. Pure with respect to the catalogue. */
export async function buildDataset(
  core: MockCore,
  folder: string,
  step: StepFn,
  job: JobRecord,
): Promise<BuildOutput> {
  await step(2, 'Reading and checking trip files', 'read');
  const files = core.vfs.files(folder);
  if (files.length === 0) throw new BuildFailed(`no trip files found in ${folder}`);
  const problem = tripShapeProblem(files);
  if (problem) throw new BuildFailed(problem.message);
  const mapping = core.mapping();
  // Quarantined rows never fail the import (OQ-10): they are set aside and listed.
  const parsed = await parseTrip(files, mapping);
  await step(15, 'Storing one row per pack reading', 'packs');
  const readings = combinePacks(parsed.packs);
  const rows: ColumnSet = {
    time: readings.time,
    pack: readings.pack,
    lat: readings.lat,
    lon: readings.lon,
    numeric: readings.numeric,
    text: readings.text,
  };
  checkDisk(core, estimateSize(rows.time.length, Object.keys(rows.numeric).length + 4));

  await step(25, 'Running models', 'models');
  const active = core.activeModels();
  for (const { entry, model } of active) {
    if ((await core.codeHash(model)) !== entry.code_hash || !entry.hash_matches) {
      throw new BuildFailed(
        `model ${entry.name} changed since registration; re-register or revert`,
      );
    }
  }
  const run = await runModels(
    rows,
    active.map((a) => a.model),
    unitsFrom(mapping),
    {
      hangMs: core.opts.hangMs ?? 120_000,
      onChunk: (done, total) =>
        step(
          25 + Math.round((45 * done) / Math.max(total, 1)),
          `Models: ${done} of ${total} rows`,
          'models',
        ),
    },
  );
  Object.assign(rows.numeric, run.derived);
  Object.assign(rows.text, run.derivedText);

  await step(72, 'Comparing with climatology', 'climatology');
  const parameters = describeParameters(
    core,
    rows,
    active.map((a) => a.entry),
    run,
  );
  addClimatology(core, rows, parameters);

  await step(80, 'Building overview levels', 'levels');
  const kinds: Record<string, ParameterKind> = Object.fromEntries(
    Object.entries(parameters).map(([k, v]) => [k, v.kind]),
  );
  const levels = buildLevels(rows, kinds);
  await step(95, 'Writing dataset', 'store');
  checkDisk(core, 0);

  const bbox = boundingBox(rows);
  const record: Partial<DatasetRecord> = {
    files: parsed.packs.map((p) => ({ pack: p.pack, files: p.files })),
    quarantined: parsed.quarantined,
    dropped_repeats: parsed.dropped,
    time_start: rows.time.length ? toIso(rows.time[0]!) : null,
    time_end: rows.time.length ? toIso(rows.time[rows.time.length - 1]!) : null,
    packs: readings.spans,
    models: run.outcomes.map((o) => ({
      name: o.name,
      version: o.version,
      code_hash: active.find((a) => a.entry.name === o.name)!.entry.code_hash,
      outcome: o.outcome,
    })),
    format_version: FORMAT_VERSION,
    climatology_version: core.state.climatology.version,
    mapping_version: core.state.mapping.version,
    size_bytes: estimateSize(rows.time.length, Object.keys(parameters).length),
    bbox,
    parameters,
  };
  void job;
  return { data: { rows, levels }, record, run };
}

function checkDisk(core: MockCore, need: number): void {
  if (core.freeDiskBytes - need < MIN_FREE_DISK) {
    throw new BuildFailed(
      `free disk space fell below ${MIN_FREE_DISK / 1e9} GB; the job was stopped and its partial files removed`,
    );
  }
}

function unitsFrom(mapping: Map<string, { unit: string }>): Record<string, string> {
  return Object.fromEntries([...mapping.entries()].map(([k, v]) => [k, v.unit]));
}

function describeParameters(
  core: MockCore,
  rows: ColumnSet,
  registry: ModelRegistryProperties[],
  run: RunResult,
): Record<string, ParameterInfo> {
  const mapping = core.mapping();
  const params: Record<string, ParameterInfo> = {};
  for (const name of [...Object.keys(rows.numeric), ...Object.keys(rows.text)]) {
    const m = mapping.get(name);
    if (m) {
      params[name] = {
        kind: m.kind,
        unit: m.unit,
        title: m.display_name,
        group: 'measured',
      };
    } else if (!name.includes('__')) {
      params[name] = {
        kind: rows.text[name] ? 'categorical' : 'continuous',
        unit: '',
        title: name,
        group: 'measured',
      };
    }
  }
  for (const entry of registry) {
    const outcome = run.outcomes.find((o) => o.name === entry.name);
    if (outcome?.outcome !== 'ok') continue;
    for (const o of entry.outputs) {
      params[derivedName(entry.name, o.name)] = {
        kind: o.kind,
        unit: o.unit,
        title: `${o.name} (${entry.name} ${entry.version})`,
        group: 'derived',
        model: entry.name,
        model_version: entry.version,
      };
    }
  }
  return params;
}

/** The parameter that holds a reading's depth, in metres below the surface. */
const DEPTH_PARAMETER = 'depth';

/** FR-12: climatology value and anomaly along the track for parameters with a counterpart. */
function addClimatology(
  core: MockCore,
  rows: ColumnSet,
  params: Record<string, ParameterInfo>,
): void {
  for (const entry of core.mapping().values()) {
    const variable = entry.climatology_variable;
    const values = rows.numeric[entry.parameter];
    if (!variable || !values) continue;
    // FR-67: each reading is compared with the level nearest its own depth; a reading
    // with no depth has no climatology value.
    const depth = rows.numeric[DEPTH_PARAMETER];
    const clim = new Float64Array(values.length);
    const anomaly = new Float64Array(values.length);
    for (let i = 0; i < values.length; i++) {
      const month = new Date(rows.time[i]! * 1000).getUTCMonth() + 1;
      clim[i] = climatologyValue(
        variable,
        rows.lat[i]!,
        rows.lon[i]!,
        month,
        depth ? depth[i]! : null,
      );
      anomaly[i] = values[i]! - clim[i]!;
    }
    const v = core.state.climatology.version;
    const base = {
      kind: 'continuous' as const,
      unit: entry.unit,
      group: 'derived' as const,
      model: 'climatology',
      model_version: v,
    };
    rows.numeric[derivedName('climatology', entry.parameter)] = clim;
    rows.numeric[derivedName('climatology', `${entry.parameter}_anomaly`)] = anomaly;
    params[derivedName('climatology', entry.parameter)] = {
      ...base,
      title: `${entry.display_name}: climatology`,
    };
    params[derivedName('climatology', `${entry.parameter}_anomaly`)] = {
      ...base,
      title: `${entry.display_name}: anomaly`,
    };
  }
}

function boundingBox(rows: ColumnSet): [number, number, number, number] | null {
  if (!rows.time.length) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (let i = 0; i < rows.time.length; i++) {
    const x = rows.lon[i]!;
    const y = rows.lat[i]!;
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

/** FR-28: rerun models from a chosen time with state reset, over a window. */
export async function buildVariant(
  core: MockCore,
  base: DatasetData,
  startTime: number,
  windowEnd: number,
  params: Record<string, ParameterInfo>,
  step: StepFn,
): Promise<{ data: DatasetData; run: RunResult }> {
  await step(5, 'Selecting window', 'read');
  const a = lowerBound(base.rows.time, startTime);
  const b = lowerBound(base.rows.time, windowEnd + 1e-6);
  const measured = (name: string) => !name.includes('__');
  const rows: ColumnSet = {
    time: base.rows.time.slice(a, b),
    pack: base.rows.pack.slice(a, b),
    lat: base.rows.lat.slice(a, b),
    lon: base.rows.lon.slice(a, b),
    numeric: Object.fromEntries(
      Object.entries(base.rows.numeric)
        .filter(([k]) => measured(k))
        .map(([k, v]) => [k, v.slice(a, b)]),
    ),
    text: Object.fromEntries(
      Object.entries(base.rows.text)
        .filter(([k]) => measured(k))
        .map(([k, v]) => [k, v.slice(a, b)]),
    ),
  };
  await step(20, 'Running models from a cold start', 'models');
  const active = core.activeModels();
  const run = await runModels(
    rows,
    active.map((x) => x.model),
    {},
    {
      hangMs: core.opts.hangMs ?? 120_000,
      onChunk: (done, total) =>
        step(
          20 + Math.round((60 * done) / Math.max(total, 1)),
          `Models: ${done} of ${total} rows`,
          'models',
        ),
    },
  );
  Object.assign(rows.numeric, run.derived);
  Object.assign(rows.text, run.derivedText);
  // Climatology comparison is not model output; carry it over from the full run.
  for (const [k, v] of Object.entries(base.rows.numeric))
    if (k.startsWith('climatology__')) rows.numeric[k] = v.slice(a, b);
  await step(85, 'Building overview levels', 'levels');
  const kinds: Record<string, ParameterKind> = {};
  for (const name of Object.keys(rows.text)) kinds[name] = params[name]?.kind ?? 'categorical';
  for (const name of Object.keys(rows.numeric)) kinds[name] = params[name]?.kind ?? 'continuous';
  return { data: { rows, levels: buildLevels(rows, kinds) }, run };
}
