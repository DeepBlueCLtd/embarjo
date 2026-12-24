/**
 * The mock's durable state and shared services: the equivalent of the service's
 * `user.sqlite` (catalogue, annotations, tags, registry), the dataset files, the
 * reference data and the virtual file system. Durable state is saved after each change.
 */
import type {
  AnnotationProperties,
  DatasetProperties,
  Geometry,
  JobInfo,
  MappingEntry,
  ModelFailure,
  ModelRegistryProperties,
  ParameterGroup,
  ParameterKind,
} from '@embarjo/contracts';
import { parseMapping } from '@embarjo/contracts';
import DEFAULT_MAPPING from '@embarjo/contracts/reference/mapping.csv?raw';
import type { DatasetData } from './dataset';
import type { KeyValueStore } from './kv';
import type { JsModel } from './models';
import { DEFAULT_REGISTERED, MODEL_LIBRARY } from './demo-models';
import { sha256 } from './ingest';
import { Trace } from './trace';
import { VirtualFs } from './vfs';

// 2: one row per sensor pack reading (decision 0007). 3: buckets count their values (OQ-28).
export const FORMAT_VERSION = '3';
export const CLIMATOLOGY_VERSION = 'synthetic-clim-1';

export interface ParameterInfo {
  kind: ParameterKind;
  unit: string;
  title: string;
  group: ParameterGroup;
  model?: string;
  model_version?: string;
}

export interface DatasetRecord extends Omit<DatasetProperties, 'stale' | 'job' | 'build_kind'> {
  bbox: [number, number, number, number] | null;
  parameters: Record<string, ParameterInfo>;
  /** Registry fingerprint the dataset was built with, for the stale check. */
  built_with: string;
  created: string;
}

/**
 * Stale (FR-11, OQ-15): built with another mapping, climatology or format; or with a
 * model that has since changed, been disabled or removed; or holding every input of a
 * model that has since become active. Other registry changes leave a dataset alone.
 * `builtWith` and `current` are fingerprints `models|map:…|clim:…|fmt:…`, where
 * `models` joins `name@version#code_hash` with commas.
 */
export function staleFor(
  builtWith: string,
  parameters: string[],
  active: { key: string; inputs: string[] }[],
  current: string,
): boolean {
  if (builtWith === '') return false;
  const cut = (f: string) => {
    const i = f.indexOf('|');
    return i < 0 ? [f, ''] : [f.slice(0, i), f.slice(i)];
  };
  const [builtModels, builtRest] = cut(builtWith);
  if (builtRest !== cut(current)[1]) return true;
  const built = new Set(builtModels!.split(',').filter(Boolean));
  const activeKeys = new Set(active.map((m) => m.key));
  if ([...built].some((k) => !activeKeys.has(k))) return true;
  const have = new Set(parameters);
  return active.some((m) => !built.has(m.key) && m.inputs.every((i) => have.has(i)));
}

export interface AnnotationRecord extends Omit<AnnotationProperties, 'orphaned'> {
  geometry: Geometry | null;
}

export interface JobRecord extends JobInfo {
  inputs: Record<string, unknown>;
  cancelRequested?: boolean;
}

export interface DurableState {
  schema: 1;
  datasets: Record<string, DatasetRecord>;
  annotations: Record<string, AnnotationRecord>;
  registry: ModelRegistryProperties[];
  mapping: { version: string; text: string };
  climatology: { version: string };
  recent: string[];
  jobs: JobRecord[];
  failures: ModelFailure[];
  seq: number;
  seeded: boolean;
}

export interface MockOptions {
  store: KeyValueStore;
  /** Delay per job step, to make progress visible (ms). */
  stepDelayMs?: number;
  /** Hang limit for models (FR-25, [120 s, proposed]). */
  hangMs?: number;
  /** Import the demo trips on first start (D-12). */
  seedDemo?: boolean;
  /** Register the demo models on first start (D-12); default true, as the service. */
  seedModels?: boolean;
  /** Simulated free disk space, bytes. */
  freeDiskBytes?: number;
  /** Duration of demo trips (seconds), overriding their specs; for fast tests. */
  demoDurationSeconds?: number;
  /** Which demo trips to include, by index. */
  demoTrips?: number[];
  /** FR-58: serve the trace events and inspect routes (contract §9). Default off. */
  verification?: boolean;
}

export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export class MockCore {
  state!: DurableState;
  readonly vfs: VirtualFs;
  readonly models = new Map<string, JsModel>(MODEL_LIBRARY.map((m) => [m.path, m]));
  private cache = new Map<string, DatasetData>();
  freeDiskBytes: number;
  /** Mock-only instrumentation (D-13): awaited between build stages. Not in the contract. */
  stageHook: ((stage: string, job: JobRecord) => Promise<void>) | null = null;
  readonly listeners = new Set<
    (event: { type: string; job?: JobRecord; stage?: string }) => void
  >();

  readonly trace: Trace;

  constructor(readonly opts: MockOptions) {
    this.trace = new Trace(opts.verification === true);
    this.vfs = new VirtualFs(opts.demoDurationSeconds, opts.demoTrips);
    this.freeDiskBytes = opts.freeDiskBytes ?? 250e9;
  }

  async load(): Promise<void> {
    const saved = await this.opts.store.get<DurableState>('state');
    if (saved) {
      this.state = saved;
      return;
    }
    this.state = {
      schema: 1,
      datasets: {},
      annotations: {},
      registry: [],
      mapping: { version: await mappingVersion(DEFAULT_MAPPING), text: DEFAULT_MAPPING },
      climatology: { version: CLIMATOLOGY_VERSION },
      recent: [],
      jobs: [],
      failures: [],
      seq: 0,
      seeded: false,
    };
    for (const name of this.opts.seedModels === false ? [] : DEFAULT_REGISTERED) {
      const m = MODEL_LIBRARY.find((x) => x.descriptor.name === name)!;
      this.state.registry.push(await this.registryEntry(m));
    }
    await this.save();
  }

  async save(): Promise<void> {
    await this.opts.store.set('state', this.state);
  }

  emit(event: { type: string; job?: JobRecord; stage?: string }): void {
    for (const l of this.listeners) l(event);
  }

  nextId(prefix: string): string {
    this.state.seq++;
    return `${prefix}-${this.state.seq.toString(36).padStart(4, '0')}`;
  }

  // Reference data ----------------------------------------------------------------------

  mapping(): Map<string, MappingEntry> {
    return new Map(parseMapping(this.state.mapping.text).entries.map((e) => [e.parameter, e]));
  }

  // Models ------------------------------------------------------------------------------

  async codeHash(m: JsModel): Promise<string> {
    return sha256(`${m.source}\n${JSON.stringify(m.descriptor)}\nhelper-js-1`);
  }

  async registryEntry(m: JsModel): Promise<ModelRegistryProperties> {
    return {
      name: m.descriptor.name,
      version: m.descriptor.version,
      path: m.path,
      code_hash: await this.codeHash(m),
      hash_matches: true,
      inputs: m.descriptor.inputs,
      outputs: m.descriptor.outputs,
      annotations: m.descriptor.annotations,
      seed: m.descriptor.seed,
      scope: m.descriptor.scope ?? 'pack',
      state: 'active',
      registered: nowIso(),
    };
  }

  activeModels(): { entry: ModelRegistryProperties; model: JsModel }[] {
    return this.state.registry
      .filter((e) => e.state === 'active')
      .map((entry) => ({ entry, model: this.models.get(entry.path)! }))
      .filter((x) => x.model);
  }

  /** Fingerprint of everything a build depends on besides the trip files. */
  buildFingerprint(): string {
    const models = this.activeModels()
      .map(({ entry }) => `${entry.name}@${entry.version}#${entry.code_hash}`)
      .sort()
      .join(',');
    return `${models}|map:${this.state.mapping.version}|clim:${this.state.climatology.version}|fmt:${FORMAT_VERSION}`;
  }

  /**
   * Stale (FR-11, OQ-15): built with another mapping, climatology or format; or with a
   * model that has since changed, been disabled or removed; or holding every input of a
   * model that has since become active. Other registry changes leave it alone.
   */
  isStale(d: DatasetRecord): boolean {
    if (d.status === 'building' || d.status === 'deleted_annotations_retained') return false;
    return staleFor(
      d.built_with,
      Object.keys(d.parameters),
      this.activeModels().map(({ entry }) => ({
        key: `${entry.name}@${entry.version}#${entry.code_hash}`,
        inputs: entry.inputs,
      })),
      this.buildFingerprint(),
    );
  }

  // Dataset data ------------------------------------------------------------------------

  async data(id: string, variant?: string | null): Promise<DatasetData | undefined> {
    const key = variant ? `variant:${id}:${variant}` : `data:${id}`;
    if (!this.cache.has(key)) {
      const d = await this.opts.store.get<DatasetData>(key);
      if (!d) return undefined;
      this.cache.set(key, d);
    }
    return this.cache.get(key);
  }

  async putData(key: string, data: DatasetData): Promise<void> {
    this.cache.set(key, data);
    await this.opts.store.set(key, data);
  }

  async dropData(key: string): Promise<void> {
    this.cache.delete(key);
    await this.opts.store.delete(key);
  }

  async moveData(from: string, to: string): Promise<void> {
    const d = this.cache.get(from) ?? (await this.opts.store.get<DatasetData>(from));
    if (!d) return;
    await this.putData(to, d);
    await this.dropData(from);
  }

  // Annotations -------------------------------------------------------------------------

  /** FR-03: orphaned when no live dataset holds every hash in the annotation's key. */
  isOrphaned(a: AnnotationRecord): boolean {
    return !Object.values(this.state.datasets).some(
      (d) =>
        d.status !== 'deleted_annotations_retained' &&
        d.status !== 'building' &&
        a.dataset_key.every((h) => datasetHashes(d).has(h)),
    );
  }

  datasetForKey(key: string[]): DatasetRecord | undefined {
    return Object.values(this.state.datasets).find(
      (d) =>
        d.status !== 'deleted_annotations_retained' && key.every((h) => datasetHashes(d).has(h)),
    );
  }
}

export function datasetHashes(d: Pick<DatasetRecord, 'files'>): Set<string> {
  return new Set(d.files.flatMap((s) => s.files.map((f) => f.hash)));
}

export async function mappingVersion(text: string): Promise<string> {
  return `map-${(await sha256(text)).slice(0, 12)}`;
}

/** FR-03: the dataset id is derived from the sorted set of its source file hashes. */
export async function datasetId(hashes: string[]): Promise<string> {
  return `ds-${(await sha256([...hashes].sort().join('\n'))).slice(0, 16)}`;
}
