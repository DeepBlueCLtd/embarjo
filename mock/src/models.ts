/**
 * The mock's model runner (FR-19 to FR-25, AR-09). JavaScript models with the same
 * descriptor and chunk interface as the Python helper library. Chunks of about 10 000
 * rows per sensor pack are cut by time, so every pack's rows for a span arrive together
 * (decision record 0007). A per-pack model (scope 'pack', the default) is called once per
 * pack with separate state; a multi-pack model ('multi') sees every pack's rows for the
 * span plus rows within the alignment tolerance either side, matches them only with
 * `align`, and writes the rows of the timeline pack (the first in id order). Each model
 * keeps its own state, never sees the future, may consume earlier models' outputs, and
 * returns outputs and annotations.
 */
import type { Geometry, ModelDescriptor } from '@embarjo/contracts';
import { derivedName } from '@embarjo/contracts';
import { TOLERANCE } from './align';
import type { ColumnSet } from './dataset';
import { lowerBound, packIds } from './dataset';

export const CHUNK_ROWS = 10_000;

export interface Chunk {
  /** Epoch seconds, UTC. */
  time: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  /** Each row's sensor pack. */
  pack: string[];
  /** Rows inside the span (a multi-pack chunk also holds rows within the tolerance). */
  core: boolean[];
  /** The pack a per-pack model is seeing, or a multi-pack model's timeline pack. */
  timeline: string;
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
  annotations: (EmittedAnnotation & {
    model: string;
    model_version: string;
    /** The pack a per-pack model saw; null for a multi-pack model. */
    pack: string | null;
  })[];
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
 * Row ranges [a, b) cut at time boundaries, each holding at most `chunkRows` rows of any
 * one pack. With one pack this is plain row-count chunking.
 */
export function chunkSpans(rows: ColumnSet, chunkRows: number): [number, number][] {
  const n = rows.time.length;
  const ids = packIds(rows.pack);
  const rowsOf = ids.map((id) => rows.pack.flatMap((p, i) => (p === id ? [i] : [])));
  const spans: [number, number][] = [];
  for (let a = 0; a < n;) {
    let cut = Infinity;
    for (const list of rowsOf) {
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (list[mid]! < a) lo = mid + 1;
        else hi = mid;
      }
      const k = lo + chunkRows;
      if (k < list.length) cut = Math.min(cut, rows.time[list[k]!]!);
    }
    const b = cut === Infinity ? n : lowerBound(rows.time, cut);
    spans.push([a, b]);
    a = b;
  }
  return spans;
}

const pick = (col: Float64Array | (string | null)[], idx: number[]) =>
  col instanceof Float64Array
    ? Float64Array.from(idx, (i) => col[i]!)
    : idx.map((i) => col[i] ?? null);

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
    tolerance?: number;
    onChunk?: (done: number, total: number) => Promise<void>;
  },
): Promise<RunResult> {
  const ordered = orderModels(models);
  const n = rows.time.length;
  const chunkRows = opts.chunkRows ?? CHUNK_ROWS;
  const tolerance = opts.tolerance ?? TOLERANCE;
  const ids = packIds(rows.pack);
  const timeline = ids[0] ?? 'pack1';
  const derived: RunResult['derived'] = {};
  const derivedText: RunResult['derivedText'] = {};
  const annotations: RunResult['annotations'] = [];
  const states = new Map<string, Record<string, unknown>>();
  const stateOf = (m: JsModel, key: string | null) => {
    const k = `${m.descriptor.name}\u0000${key ?? ''}`;
    if (!states.has(k)) states.set(k, {});
    return states.get(k)!;
  };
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
  const isMulti = (m: JsModel) => m.descriptor.scope === 'multi';

  const call = async (m: JsModel, idx: number[], core: boolean[], key: string | null) => {
    const columns: Chunk['columns'] = {};
    for (const input of m.descriptor.inputs) {
      const col = column(input);
      if (!col) throw new MissingInput(`input ${input} does not exist`);
      columns[input] = pick(col, idx);
    }
    const chunk: Chunk = {
      time: Float64Array.from(idx, (i) => rows.time[i]!),
      lat: Float64Array.from(idx, (i) => rows.lat[i]!),
      lon: Float64Array.from(idx, (i) => rows.lon[i]!),
      pack: idx.map((i) => rows.pack[i]!),
      core,
      timeline: key ?? timeline,
      columns,
    };
    const result = await withTimeout(
      Promise.resolve().then(() =>
        m.process(chunk, stateOf(m, key), { seed: m.descriptor.seed, units }),
      ),
      opts.hangMs,
      m.descriptor.name,
    );
    const targets = isMulti(m) ? idx.filter((i, k) => core[k] && rows.pack[i] === timeline) : idx;
    for (const o of m.descriptor.outputs) {
      const out = result.outputs[o.name];
      if (!out || out.length !== targets.length) {
        throw new Error(
          `output ${o.name} has ${out?.length ?? 0} values for a chunk of ${targets.length} rows`,
        );
      }
      const name = derivedName(m.descriptor.name, o.name);
      targets.forEach((row, k) => {
        if (derived[name]) derived[name][row] = (out as Float64Array)[k]!;
        else derivedText[name]![row] = (out as (string | null)[])[k] ?? null;
      });
    }
    for (const a of checkTypes(m, result.annotations ?? [])) {
      annotations.push({
        ...a,
        model: m.descriptor.name,
        model_version: m.descriptor.version,
        pack: key,
      });
    }
  };

  for (const [start, end] of chunkSpans(rows, chunkRows)) {
    for (const m of ordered) {
      if (failed.has(m) || skipped.has(m)) continue;
      const dead = m.descriptor.inputs
        .map((i) => outputOwner.get(i))
        .find((d) => d && (failed.has(d) || skipped.has(d)));
      if (dead) {
        skipped.set(m, `skipped: depends on ${dead.descriptor.name}, which failed`);
        continue;
      }
      try {
        if (isMulti(m)) {
          const lo = lowerBound(rows.time, rows.time[start]! - tolerance);
          const hi = lowerBound(rows.time, rows.time[end - 1]! + tolerance + 1e-9);
          const idx = Array.from({ length: hi - lo }, (_v, k) => lo + k);
          await call(
            m,
            idx,
            idx.map((i) => i >= start && i < end),
            null,
          );
        } else {
          for (const id of ids) {
            const idx: number[] = [];
            for (let i = start; i < end; i++) if (rows.pack[i] === id) idx.push(i);
            if (idx.length) await call(m, idx, new Array<boolean>(idx.length).fill(true), id);
          }
        }
      } catch (e) {
        failed.set(m, e instanceof Error ? e.message : String(e));
      }
    }
    await opts.onChunk?.(end, n);
  }
  if (n === 0) await opts.onChunk?.(0, 0);
  for (const m of ordered) {
    if (failed.has(m) || skipped.has(m) || !m.finish) continue;
    const keys: (string | null)[] = isMulti(m)
      ? [null]
      : ids.filter((id) => states.has(`${m.descriptor.name}\u0000${id}`));
    try {
      for (const key of keys) {
        for (const a of checkTypes(
          m,
          m.finish(stateOf(m, key), { seed: m.descriptor.seed, units }),
        )) {
          annotations.push({
            ...a,
            model: m.descriptor.name,
            model_version: m.descriptor.version,
            pack: key,
          });
        }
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

class MissingInput extends Error {}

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
