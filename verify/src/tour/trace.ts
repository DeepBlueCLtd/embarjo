/**
 * Trace events as the tour reads them (contract §9): which of the four taps an event
 * belongs to, which tour step it belongs to, and one line of text for the message log.
 */
export interface TraceEvent {
  seq: number;
  time: string;
  source: string;
  kind: string;
  [key: string]: unknown;
}

/** The four places messages are tapped, in the order they sit in the system. */
export const TAPS = [
  { id: 'client', label: 'Inside the client' },
  { id: 'http', label: 'Client ⇄ service' },
  { id: 'pipe', label: 'Service ⇄ worker' },
  { id: 'worker', label: 'Inside the worker' },
] as const;
export type Tap = (typeof TAPS)[number]['id'];

export function tapOf(e: TraceEvent): Tap {
  if (e.source === 'client') return 'client';
  if (e.source === 'worker') return 'worker';
  return e.kind === 'http' ? 'http' : 'pipe';
}

/** Build stages, as the worker names them on its progress lines, and their tour steps. */
export const STAGE_STEP: Record<string, number> = {
  read: 5,
  packs: 6,
  models: 7,
  climatology: 8,
  levels: 9,
  store: 10,
};
const WORKER_KIND_STEP: Record<string, number> = {
  file: 5,
  quarantine: 5,
  packs: 6,
  'model-chunk': 7,
  climatology: 8,
  levels: 9,
  stored: 10,
};

interface PipeLine {
  stage?: string;
  beat?: string;
  result?: unknown;
  error?: unknown;
}

/**
 * The import step an event belongs to. Events of the build are placed by what they
 * report, because the build runs ahead of the reader; anything else belongs to the step
 * the reader was on when it happened (`current`).
 */
export function stepOf(e: TraceEvent, current: number): number {
  if (e.source === 'worker') return WORKER_KIND_STEP[e.kind] ?? current;
  if (e.kind === 'pipe') {
    if (e.direction === 'to-worker') return 4;
    const line = (e.line ?? {}) as PipeLine;
    if (line.beat !== undefined) return 7;
    if (line.result !== undefined || line.error !== undefined) return 10;
    return STAGE_STEP[line.stage ?? ''] ?? 4;
  }
  if (e.kind === 'job') {
    const status = e.status as string;
    if (status === 'accepted' || status === 'queued') return 3;
    if (status !== 'running') return 10;
    return STAGE_STEP[(e.stage as string | null) ?? ''] ?? 4;
  }
  if (e.kind === 'http') {
    const path = e.path as string;
    // The build worker's own read of the climatology collection (FR-27).
    const fromApp = (e.request as { headers: Record<string, string> }).headers.origin !== undefined;
    if (path.startsWith('/collections/climatology') && current < 11 && !fromApp) return 8;
    if (path.startsWith('/jobs/')) return Math.min(current, 10);
  }
  return current;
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
    if (line.kind !== undefined) return `${arrow} job · ${line.kind as string}`;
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
