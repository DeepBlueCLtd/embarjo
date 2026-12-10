/**
 * Chooses the transport at start-up (architecture §4.2): HTTP to the real service, or the
 * mock backend in a Web Worker for the project site and PR previews. Nothing else in the
 * client knows which is in use.
 */
import type { Transport } from '@embarjo/contracts';
import { httpTransport } from '@embarjo/contracts';

declare const __BACKEND__: 'mock' | 'http';

export interface MockControl {
  reset(): Promise<void>;
  holdStages(on: boolean): Promise<void>;
  releaseStage(): Promise<void>;
  addTrip(spec: unknown): Promise<string>;
  onEvent(listener: (e: MockEvent) => void): () => void;
  cli: Transport;
}

export interface MockEvent {
  type: string;
  stage?: string;
  job?: {
    jobID: string;
    processID: string;
    status?: string;
    progress?: number;
    message?: string;
    dataset?: string | null;
  };
}

export interface Backend {
  kind: 'mock' | 'http';
  transport: Transport;
  /** Mock-only controls (reset demo, stakeholder view); null on the real service. */
  mock: MockControl | null;
}

export const BACKEND_KIND: 'mock' | 'http' = __BACKEND__;

/** Visitor state is kept separately per PR preview (D-12): the path names the preview. */
export function previewNamespace(pathname: string): string {
  const m = /\/pr-(\d+)\//.exec(pathname);
  return m ? `pr-${m[1]}` : pathname.includes('/main/') ? 'main' : 'local';
}

export async function createBackend(): Promise<Backend> {
  if (BACKEND_KIND === 'http')
    return { kind: 'http', transport: httpTransport(window.location.origin), mock: null };
  const { default: MockWorker } = await import('@embarjo/mock/worker?worker');
  const worker: Worker = new MockWorker();
  let seq = 0;
  const pending = new Map<number, (data: Record<string, unknown>) => void>();
  const listeners = new Set<(e: MockEvent) => void>();
  worker.onmessage = (e: MessageEvent<Record<string, unknown>>) => {
    if (e.data.event) {
      for (const l of listeners) l(e.data.event as MockEvent);
      return;
    }
    const cb = pending.get(e.data.id as number);
    pending.delete(e.data.id as number);
    cb?.(e.data);
  };
  const call = (msg: Record<string, unknown>, transfer: Transferable[] = []) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (d) => (d.error ? reject(new Error(String(d.error))) : resolve(d)));
      worker.postMessage({ ...msg, id }, transfer);
    });
  const send =
    (kind: 'request' | 'cli'): Transport =>
    async (req) => {
      const body = req.method === 'GET' || req.method === 'HEAD' ? null : await req.arrayBuffer();
      const r = await call(
        { kind, method: req.method, url: req.url, headers: [...req.headers.entries()], body },
        body ? [body] : [],
      );
      return new Response(r.status === 204 ? null : (r.body as ArrayBuffer), {
        status: r.status as number,
        headers: r.headers as [string, string][],
      });
    };
  // `?demo=none` starts with an empty catalogue and its own storage (first-run journeys).
  const empty = new URLSearchParams(window.location.search).get('demo') === 'none';
  const namespace = previewNamespace(window.location.pathname) + (empty ? '-empty' : '');
  await call({ kind: 'init', namespace, seed: !empty });
  return {
    kind: 'mock',
    transport: send('request'),
    mock: {
      reset: async () => void (await call({ kind: 'reset' })),
      holdStages: async (on) => void (await call({ kind: 'hold', stages: on })),
      releaseStage: async () => void (await call({ kind: 'release' })),
      addTrip: async (spec) => (await call({ kind: 'add-trip', args: [spec] })).path as string,
      onEvent: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      cli: send('cli'),
    },
  };
}
