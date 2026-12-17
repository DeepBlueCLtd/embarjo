/**
 * The mock's model runner (FR-19 to FR-25, AR-09). JavaScript models with the same
 * descriptor and chunk interface as the Python helper library: the runner feeds
 * time-ordered chunks of the paired data; each model keeps its own state, never sees the
 * future, may consume earlier models' outputs, and returns outputs and annotations.
 */
import type { Geometry, ModelDescriptor } from '@embarjo/contracts';
import { derivedName } from '@embarjo/contracts';
import type { ColumnSet } from './dataset';

export const CHUNK_ROWS = 10_000;

export interface Chunk {
  /** Epoch seconds, UTC. */
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  /** Requested inputs by parameter name. Missing values are NaN (numeric) or null. */
  columns: Record<string, Float64Array | (string | null)[]>;
}

export interface EmittedAnnotation {
  time_start: number;
  time_end: number;
  geometry: Geometry | null;
  note: string;
  /** One of the descriptor's annotation types. */
  type: string;
}

export interface ChunkResult {
  outputs: Record<string, Float64Array | (string | null)[]>;
  annotations?: EmittedAnnotation[];
}

export interface ModelContext {
  seed: number;
  units: Record<string, string>;
}

export interface JsModel {
  descriptor: ModelDescriptor;
  /** Path relative to the user data folder, e.g. models/front_detector.js. */
  path: string;
  /** The model's source, hashed for provenance (FR-19). */
  source: string;
  process(
    chunk: Chunk,
    state: Record<string, unknown>,
    ctx: ModelContext,
  ): ChunkResult | Promise<ChunkResult>;
  /** Called once after the last chunk, to close open annotations. */
  finish?(state: Record<string, unknown>, ctx: ModelContext): EmittedAnnotation[];
}

export interface ModelRunOutcome {
  name: string;
  version: string;
  outcome: 'ok' | 'failed' | 'skipped';
  message: string | null;
}

export interface RunResult {
  derived: ColumnSet['numeric'];
  derivedText: ColumnSet['text'];
  annotations: (EmittedAnnotation & { model: string; model_version: string })[];
  outcomes: ModelRunOutcome[];
}

/** Topological order by inputs on other models' outputs. Throws on a cycle. */
export function orderModels(models: JsModel[]): JsModel[] {
  const byOutput = new Map<string, JsModel>();
  for (const m of models)
    for (const o of m.descriptor.outputs) byOutput.set(derivedName(m.descriptor.name, o.name), m);
  const order: JsModel[] = [];
  const state = new Map<JsModel, 'visiting' | 'done'>();
  const visit = (m: JsModel, path: string[]) => {
    if (state.get(m) === 'done') return;
    if (state.get(m) === 'visiting')
      throw new Error(`dependency cycle: ${[...path, m.descriptor.name].join(' -> ')}`);
    state.set(m, 'visiting');
    for (const input of m.descriptor.inputs) {
      const dep = byOutput.get(input);
      // Reading its own output is a cycle too (OQ-18).
      if (dep) visit(dep, [...path, m.descriptor.name]);
    }
    state.set(m, 'done');
    order.push(m);
  };
  // Independent models run in code point order of name (OQ-17), not locale order.
  const byName = (a: JsModel, b: JsModel) =>
    a.descriptor.name < b.descriptor.name ? -1 : a.descriptor.name > b.descriptor.name ? 1 : 0;
  for (const m of [...models].sort(byName)) visit(m, []);
  return order;
}

export class ModelHungError extends Error {}

/** A model that emits an annotation of a type its descriptor does not declare fails (OQ-16). */
function checkTypes(m: JsModel, list: EmittedAnnotation[]): EmittedAnnotation[] {
  for (const a of list)
    if (!m.descriptor.annotations.includes(a.type))
      throw new Error(`annotation type '${a.type}' is not in the descriptor`);
  return list;
}

/**
 * Run all models over the rows, chunk by chunk (FR-22, FR-23). A model that throws or
 * makes no progress within the hang limit fails; models depending on it are skipped;
 * the others continue (FR-10, FR-25).
 */
export async function runModels(
  rows: ColumnSet,
  models: JsModel[],
  units: Record<string, string>,
  opts: {
    hangMs: number;
    chunkRows?: number;
    onChunk?: (done: number, total: number) => Promise<void>;
  },
): Promise<RunResult> {
  const ordered = orderModels(models);
  const n = rows.time.length;
  const chunkRows = opts.chunkRows ?? CHUNK_ROWS;
  const derived: RunResult['derived'] = {};
  const derivedText: RunResult['derivedText'] = {};
  const annotations: RunResult['annotations'] = [];
  const states = new Map<JsModel, Record<string, unknown>>(ordered.map((m) => [m, {}]));
  const failed = new Map<JsModel, string>();
  const skipped = new Map<JsModel, string>();
  const outputOwner = new Map<string, JsModel>();
  for (const m of ordered)
    for (const o of m.descriptor.outputs)
      outputOwner.set(derivedName(m.descriptor.name, o.name), m);
  for (const m of ordered) {
    for (const o of m.descriptor.outputs) {
      const name = derivedName(m.descriptor.name, o.name);
      if (o.kind === 'categorical' || o.kind === 'text')
        derivedText[name] = new Array(n).fill(null);
      else derived[name] = new Float64Array(n).fill(NaN);
    }
  }
  const column = (name: string): Float64Array | (string | null)[] | undefined =>
    rows.numeric[name] ?? rows.text[name] ?? derived[name] ?? derivedText[name];

  for (let start = 0; start < Math.max(n, 1); start += chunkRows) {
    const end = Math.min(n, start + chunkRows);
    for (const m of ordered) {
      if (failed.has(m) || skipped.has(m)) continue;
      const dead = m.descriptor.inputs
        .map((i) => outputOwner.get(i))
        .find((d) => d && (failed.has(d) || skipped.has(d)));
      if (dead) {
        skipped.set(m, `skipped: depends on ${dead.descriptor.name}, which failed`);
        continue;
      }
      const columns: Chunk['columns'] = {};
      for (const input of m.descriptor.inputs) {
        const col = column(input);
        if (!col) {
          failed.set(m, `input ${input} does not exist`);
          break;
        }
        columns[input] =
          col instanceof Float64Array ? col.subarray(start, end) : col.slice(start, end);
      }
      if (failed.has(m)) continue;
      const chunk: Chunk = {
        time: rows.time.subarray(start, end),
        lat: rows.lat.subarray(start, end),
        lon: rows.lon.subarray(start, end),
        columns,
      };
      try {
        const result = await withTimeout(
          Promise.resolve().then(() =>
            m.process(chunk, states.get(m)!, { seed: m.descriptor.seed, units }),
          ),
          opts.hangMs,
          m.descriptor.name,
        );
        for (const o of m.descriptor.outputs) {
          const out = result.outputs[o.name];
          if (!out || out.length !== end - start) {
            throw new Error(
              `output ${o.name} has ${out?.length ?? 0} values for a chunk of ${end - start} rows`,
            );
          }
          const name = derivedName(m.descriptor.name, o.name);
          if (derived[name]) derived[name].set(out as Float64Array, start);
          else
            for (let k = 0; k < out.length; k++)
              derivedText[name]![start + k] = (out as (string | null)[])[k] ?? null;
        }
        for (const a of checkTypes(m, result.annotations ?? [])) {
          annotations.push({ ...a, model: m.descriptor.name, model_version: m.descriptor.version });
        }
      } catch (e) {
        failed.set(m, e instanceof Error ? e.message : String(e));
      }
    }
    await opts.onChunk?.(end, n);
  }
  for (const m of ordered) {
    if (failed.has(m) || skipped.has(m) || !m.finish) continue;
    try {
      for (const a of checkTypes(m, m.finish(states.get(m)!, { seed: m.descriptor.seed, units }))) {
        annotations.push({ ...a, model: m.descriptor.name, model_version: m.descriptor.version });
      }
    } catch (e) {
      failed.set(m, e instanceof Error ? e.message : String(e));
    }
  }
  // Outputs of failed or skipped models are not kept.
  for (const m of [...failed.keys(), ...skipped.keys()]) {
    for (const o of m.descriptor.outputs) {
      const name = derivedName(m.descriptor.name, o.name);
      delete derived[name];
      delete derivedText[name];
    }
  }
  const lost = new Set([...failed.keys(), ...skipped.keys()].map((m) => m.descriptor.name));
  return {
    derived,
    derivedText,
    annotations: annotations.filter((a) => !lost.has(a.model)),
    outcomes: ordered.map((m) => ({
      name: m.descriptor.name,
      version: m.descriptor.version,
      outcome: failed.has(m) ? 'failed' : skipped.has(m) ? 'skipped' : 'ok',
      message: failed.get(m) ?? skipped.get(m) ?? null,
    })),
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, name: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new ModelHungError(`model ${name} made no progress for ${ms / 1000} s (hung)`)),
      ms,
    );
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
