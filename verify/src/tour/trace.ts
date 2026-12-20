/**
 * Trace events as the tour reads them (contract §9): which of the five taps an event
 * belongs to, which tour step it belongs to, and one line of text for the message log.
 */
import { at, STEPS, type ProcessId } from './steps';

export interface TraceEvent {
  seq: number;
  time: string;
  source: string;
  kind: string;
  [key: string]: unknown;
}

/** The five places messages are tapped, in the order they sit in the system. */
export const TAPS = [
  { id: 'client', label: 'Inside the client' },
  { id: 'storage', label: 'Client ⇄ browser storage' },
  { id: 'http', label: 'Client ⇄ service' },
  { id: 'pipe', label: 'Service ⇄ worker' },
  { id: 'worker', label: 'Inside the worker' },
] as const;
export type Tap = (typeof TAPS)[number]['id'];

export function tapOf(e: TraceEvent): Tap {
  if (e.source === 'client') return 'client';
  if (e.source === 'storage') return 'storage';
  if (e.source === 'worker') return 'worker';
  return e.kind === 'http' ? 'http' : 'pipe';
}

/** The steps of a process that shows a build: where each stage of the build belongs. */
interface BuildSteps {
  accepted: number;
  start: number;
  read: number;
  packs: number;
  models: number;
  climatology: number;
  levels: number;
  store: number;
}
const BUILDS: Partial<Record<ProcessId, BuildSteps>> = {
  import: {
    accepted: 3,
    start: 4,
    read: 5,
    packs: 6,
    models: 7,
    climatology: 8,
    levels: 9,
    store: 10,
  },
  model: {
    accepted: at('model-rebuild'),
    start: at('model-read'),
    read: at('model-read'),
    packs: at('model-read'),
    models: at('model-run'),
    climatology: at('model-store'),
    levels: at('model-store'),
    store: at('model-store'),
  },
};
type Stage = keyof BuildSteps;
/** What a worker event reports, as the stage of the build it belongs to. */
const WORKER_KIND_STAGE: Record<string, Stage> = {
  file: 'read',
  quarantine: 'read',
  packs: 'packs',
  'model-chunk': 'models',
  climatology: 'climatology',
  levels: 'levels',
  stored: 'store',
};

interface PipeLine {
  kind?: string;
  stage?: string;
  beat?: string;
  result?: unknown;
  error?: unknown;
}

/** What the worker is doing, as far as the lines sent to it tell. */
export interface WorkerState {
  /** The worker is on a registration's trial run, not on a build. */
  trial: boolean;
  /** Jobs handed to a worker since the current process began. */
  runs: number;
}

/**
 * The step an event belongs to. Events of a build are placed by what they report,
 * because the build runs ahead of the reader; anything else belongs to the step the
 * reader was on when it happened (`current`).
 */
export function stepOf(
  e: TraceEvent,
  current: number,
  worker: WorkerState = { trial: false, runs: 1 },
): number {
  const process = STEPS[current]!.process;
  const ofWorker = e.source === 'worker' || e.kind === 'pipe';
  // A hung trial run: what came before the service gave up, and what came after.
  if (ofWorker && process === 'hang')
    return worker.runs >= 2 ? at('hang-kill') : at('hang-register');
  if (ofWorker && worker.trial) return current;
  const build = BUILDS[process];
  if (!build) return current;
  const stage = (name: string | null | undefined) =>
    build[(name ?? '') as Stage] as number | undefined;
  if (e.source === 'worker') return stage(WORKER_KIND_STAGE[e.kind]) ?? current;
  if (e.kind === 'pipe') {
    if (e.direction === 'to-worker') return build.start;
    const line = (e.line ?? {}) as PipeLine;
    if (line.beat !== undefined) return build.models;
    if (line.result !== undefined || line.error !== undefined) return build.store;
    return stage(line.stage) ?? build.start;
  }
  if (e.kind === 'job') {
    const status = e.status as string;
    if (status === 'accepted' || status === 'queued') return build.accepted;
    if (status !== 'running') return build.store;
    return stage(e.stage as string | null) ?? build.start;
  }
  if (e.kind === 'http' && current >= build.accepted) {
    const path = e.path as string;
    // The build worker's own read of the climatology collection (FR-27).
    const fromApp = (e.request as { headers: Record<string, string> }).headers.origin !== undefined;
    if (path.startsWith('/collections/climatology') && current <= build.store && !fromApp)
      return build.climatology;
    if (path.startsWith('/jobs/')) return Math.min(current, build.store);
  }
  return current;
}

/**
 * Places events as they arrive, remembering what the worker was last given: a trial run
 * and a build send the same kinds of line.
 */
export function placer(): (e: TraceEvent, current: number) => number {
  const worker: WorkerState = { trial: false, runs: 0 };
  let process: ProcessId | null = null;
  return (e, current) => {
    if (STEPS[current]!.process !== process) {
      process = STEPS[current]!.process;
      worker.runs = 0;
    }
    if (e.kind === 'pipe' && e.direction === 'to-worker') {
      worker.trial = ((e.line ?? {}) as PipeLine).kind === 'trial';
      worker.runs += 1;
    }
    return stepOf(e, current, worker);
  };
}

const seconds = (iso: string) => iso.slice(11, 23);

/** One line for the message log. */
export function describe(e: TraceEvent): string {
  if (e.kind === 'http') {
    const r = e.response as { status: number; bytes: number };
    const query = e.query ? `?${decodeURIComponent(e.query as string)}` : '';
    return `${e.method as string} ${e.path as string}${query} → ${r.status} · ${r.bytes} bytes · ${e.ms as number} ms`;
  }
  if (e.kind === 'job')
    return `${e.job as string} ${e.status as string} ${e.progress as number}% · ${e.message as string}`;
  if (e.kind === 'pipe') {
    const line = (e.line ?? {}) as Record<string, unknown>;
    const arrow = e.direction === 'to-worker' ? 'service → worker' : 'worker → service';
    if (line.beat !== undefined)
      return `${arrow} beat · ${line.beat as string} · ${line.phase as string}`;
    if (line.progress !== undefined)
      return `${arrow} progress ${line.progress as number}% · ${line.message as string}`;
    if (line.result !== undefined) return `${arrow} result`;
    if (line.kind !== undefined)
      return `${arrow} job · ${line.kind as string}${(line.exclude as string[] | undefined)?.length ? ` · without ${(line.exclude as string[]).join(', ')}` : ''}`;
    return `${arrow} ${JSON.stringify(line).slice(0, 120)}`;
  }
  if (e.kind === 'file')
    return `read ${e.name as string} · ${e.pack as string} · ${e.rows as number} rows`;
  if (e.kind === 'quarantine')
    return `quarantined ${e.rows as number} row(s), dropped ${e.dropped_repeats as number} repeat(s)`;
  if (e.kind === 'packs')
    return `${(e.packs as unknown[]).length} packs · ${e.rows as number} rows`;
  if (e.kind === 'model-chunk')
    return `model ${e.model as string} · chunk of ${e.rows as number} rows · ${e.annotations as number} annotation(s)`;
  if (e.kind === 'climatology') return `compared with climatology ${e.version as string}`;
  if (e.kind === 'levels')
    return (
      'levels · ' +
      (e.levels as { seconds: number; buckets: number }[])
        .map((l) => `${l.seconds} s: ${l.buckets}`)
        .join(' · ')
    );
  if (e.kind === 'stored') return `stored ${e.rows as number} rows · ${e.bytes as number} bytes`;
  if (typeof e.text === 'string') return e.text;
  const { seq: _s, time: _t, source: _o, kind: _k, ...rest } = e;
  return JSON.stringify(rest).slice(0, 200);
}

export const clock = (e: TraceEvent) => seconds(e.time);
