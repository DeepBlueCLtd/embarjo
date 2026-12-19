/**
 * The trace event stream of the verification extension (FR-58, contract §9), as the
 * service keeps it: an ordered ring of event summaries, read with `since` and an optional
 * wait. It exists only when the mock was created with `verification: true`.
 */
import type { JobRecord, MockCore } from './core';

export type TraceEvent = { seq: number; time: string; source: string; kind: string } & Record<
  string,
  unknown
>;

export const CAPACITY = 5000;
export const PAGE = 1000;
export const MAX_WAIT = 25;
export const BODY_LIMIT = 16_384;

const BUILD_KIND: Record<string, string> = {
  'trip-import': 'build',
  'dataset-rebuild': 'build',
  'cold-start-run': 'variant',
};

export class Trace {
  events: TraceEvent[] = [];
  seq = 0;
  private waiters: (() => void)[] = [];

  constructor(readonly enabled: boolean) {}

  add(source: string, kind: string, data: Record<string, unknown>): void {
    if (!this.enabled) return;
    this.seq++;
    this.events.push({ seq: this.seq, time: new Date().toISOString(), source, kind, ...data });
    if (this.events.length > CAPACITY) this.events.splice(0, this.events.length - CAPACITY);
    for (const wake of this.waiters.splice(0)) wake();
  }

  since(seq: number, limit = PAGE): { events: TraceEvent[]; next: number; dropped: number } {
    if (seq > this.seq || seq < 0) seq = 0; // a reader from an earlier run starts again
    const first = this.events[0]?.seq ?? this.seq + 1;
    const events = this.events.filter((e) => e.seq > seq).slice(0, limit);
    return { events, next: events.at(-1)?.seq ?? seq, dropped: Math.max(0, first - 1 - seq) };
  }

  /** `since`, waiting up to `wait` seconds for a first event when there is none. */
  async read(seq: number, wait: number, limit = PAGE): Promise<ReturnType<Trace['since']>> {
    const out = this.since(seq, limit);
    if (out.events.length || wait <= 0) return out;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.min(wait, MAX_WAIT) * 1000);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    return this.since(seq, limit);
  }
}

/** A JSON or text body short enough to show, else null (its size is still reported). */
export function bodyText(raw: Uint8Array, contentType: string): string | null {
  const kind = contentType.split(';')[0]!.trim().toLowerCase();
  if (raw.length > BODY_LIMIT || !(kind.endsWith('json') || kind.startsWith('text/'))) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return null;
  }
}

/**
 * Job state changes, and the lines the contract fixes on the worker pipe. The mock builds
 * in its own thread of control, with no pipe, so it reports the job line and each progress
 * line as the service's pipe would carry them.
 */
export function traceJobs(core: MockCore): void {
  const trace = core.trace;
  if (!trace.enabled) return;
  core.listeners.add((event) => {
    const job = event.job as JobRecord | undefined;
    if (!job || event.type === 'stage') return;
    if (event.type === 'job' && job.status === 'running') {
      trace.add('service', 'pipe', {
        direction: 'to-worker',
        line: {
          kind: BUILD_KIND[job.processID] ?? job.processID,
          folder: core.state.datasets[job.dataset ?? '']?.source_folder ?? null,
          out: null,
          models: core.activeModels().map((m) => m.entry.name),
          exclude: [],
          climatology_version: core.state.climatology.version,
        },
      });
    }
    if (event.type === 'progress') {
      trace.add('service', 'pipe', {
        direction: 'from-worker',
        line: { progress: job.progress, message: job.message, stage: event.stage },
      });
    }
    const waiting = core.state.jobs
      .filter((j) => j.status === 'accepted' || j.status === 'queued')
      .map((j) => j.jobID);
    trace.add('service', 'job', {
      job: job.jobID,
      process: job.processID,
      dataset: job.dataset ?? null,
      status: job.status,
      progress: job.progress,
      message: job.message,
      stage: event.stage ?? null,
      queue_position: waiting.indexOf(job.jobID) + 1,
    });
  });
}

/** Record one request and its response, as the service's middleware does. */
export async function traceHttp(
  trace: Trace,
  req: Request,
  handle: (req: Request) => Promise<Response>,
): Promise<Response> {
  const url = new URL(req.url);
  if (!trace.enabled || /^\/_(trace|inspect)(\/|$)/.test(url.pathname)) return handle(req);
  const started = performance.now();
  const bodyless = req.method === 'GET' || req.method === 'HEAD';
  const sent = bodyless ? new Uint8Array() : new Uint8Array(await req.clone().arrayBuffer());
  const res = await handle(req);
  const body = new Uint8Array(await res.clone().arrayBuffer());
  const pick = (h: Headers, names: string[]) =>
    Object.fromEntries(names.filter((n) => h.has(n)).map((n) => [n, h.get(n)!]));
  const headers = pick(req.headers, ['accept', 'content-type', 'prefer']);
  const origin = req.headers.get('origin') ?? req.headers.get('x-mock-origin');
  trace.add('service', 'http', {
    method: req.method,
    path: url.pathname,
    query: url.search.slice(1),
    request: {
      headers: { host: url.host, ...(origin === null ? {} : { origin }), ...headers },
      bytes: sent.length,
      body: bodyText(sent, req.headers.get('content-type') ?? ''),
    },
    response: {
      status: res.status,
      headers: pick(res.headers, ['content-type', 'location', 'x-uuv-filter-mode']),
      bytes: body.length,
      body: bodyText(body, res.headers.get('content-type') ?? ''),
    },
    ms: Math.round((performance.now() - started) * 10) / 10,
  });
  return res;
}
