/**
 * The page's side of the verification environment's backend: it starts the two
 * interpreters, joins them, replaces the build worker interpreter when the job layer
 * stops it, and offers the backend as a Transport (decision record 0008).
 */
import type { Transport } from '@embarjo/contracts';
import { ORIGIN } from '@embarjo/contracts';
import type { FromService, Manifest, PlainRequest, PlainResponse, ToService } from './protocol';

export interface HostOptions {
  /** URL of the folder holding bundle/. Default: beside the page. */
  base?: string;
  /** URL of the vendored Pyodide folder. Default: pyodide/ in `base`. */
  pyodide?: string;
  /** FR-25: seconds without progress after which a model counts as hung. */
  hangSeconds?: number;
  onLog?: (text: string) => void;
}

export interface VerifyHost {
  /** For the analyst client: a state change carries the app's own Origin, as on the PC. */
  transport: Transport;
  /** Requests exactly as given, as plain data (contract tests, the command line). */
  call(request: PlainRequest): Promise<PlainResponse>;
  /** Remove a file from the service's file system (a contract test needs a lost source file). */
  removeFile(path: string): Promise<void>;
  versions(): Promise<Record<string, string>>;
  manifest: Manifest;
  /** Seconds from start until the service answered. */
  bootSeconds: number;
  stop(): void;
}

export async function startHost(options: HostOptions = {}): Promise<VerifyHost> {
  const base = new URL(options.base ?? './', location.href).href.replace(/\/?$/, '/');
  const log = options.onLog ?? (() => undefined);
  const res = await fetch(base + 'bundle/manifest.json');
  if (!res.ok) throw new Error(`bundle/manifest.json answered ${res.status}`);
  const manifest = (await res.json()) as Manifest;
  const pyodide = new URL(options.pyodide ?? 'pyodide/', base).href.replace(/\/?$/, '/');
  const boot = {
    op: 'boot',
    base,
    pyodide,
    manifest,
    hangSeconds: options.hangSeconds ?? 120,
  } as const;

  const service = new Worker(new URL('./service.worker.ts', import.meta.url), {
    type: 'module',
    name: 'embarjo-service',
  });
  const toService = (m: ToService, transfer: Transferable[] = []) =>
    service.postMessage(m, transfer);
  let build: Worker;
  const startBuildWorker = () => {
    build = new Worker(new URL('./build.worker.ts', import.meta.url), {
      type: 'module',
      name: 'embarjo-build-worker',
    });
    build.onmessage = (e: MessageEvent<{ op: string; text?: string; error?: string }>) => {
      if (e.data.op === 'log') log(e.data.text!);
      if (e.data.op === 'failed') log(`[build worker] failed to start: ${e.data.error}`);
    };
    const channel = new MessageChannel();
    build.postMessage(boot, [channel.port2]);
    toService({ op: 'worker-port' }, [channel.port1]);
  };

  let nextId = 0;
  const replies = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const ask = <T>(m: (id: number) => ToService, transfer: Transferable[] = []) =>
    new Promise<T>((resolve, reject) => {
      const id = ++nextId;
      replies.set(id, { resolve: resolve as (v: unknown) => void, reject });
      toService(m(id), transfer);
    });

  const bootSeconds = await new Promise<number>((resolve, reject) => {
    service.onerror = (e) => reject(new Error(`service interpreter: ${e.message}`));
    service.onmessage = (e: MessageEvent<FromService>) => {
      const m = e.data;
      if (m.op === 'log') log(m.text);
      else if (m.op === 'ready') resolve(m.seconds);
      else if (m.op === 'failed') reject(new Error(m.error));
      else if (m.op === 'stop-worker') {
        build.terminate();
        log('[page] build worker interpreter ended; starting a fresh one');
        startBuildWorker();
      } else if (m.op === 'reply') {
        const waiting = replies.get(m.id);
        replies.delete(m.id);
        if (m.error !== undefined) waiting?.reject(new Error(m.error));
        else waiting?.resolve(m.value);
      }
    };
    toService(boot);
    startBuildWorker();
  });

  const call = (request: PlainRequest) =>
    ask<PlainResponse>((id) => ({ op: 'request', id, request }));

  const transport: Transport = async (req) => {
    const bodyless = req.method === 'GET' || req.method === 'HEAD';
    const headers = [...req.headers].filter(([k]) => k !== 'origin') as [string, string][];
    // A browser adds Origin to a state change from the app's own page; so does this.
    if (!bodyless) headers.push(['origin', ORIGIN]);
    const out = await call({
      method: req.method,
      url: req.url,
      headers,
      body: bodyless ? null : new Uint8Array(await req.arrayBuffer()),
    });
    const empty = out.status === 204 || out.status === 304 || out.body.length === 0;
    return new Response(empty ? null : (out.body as BodyInit), {
      status: out.status,
      headers: out.headers,
    });
  };

  return {
    transport,
    call,
    removeFile: async (path) => {
      await ask<string>((id) => ({ op: 'remove-file', id, path }));
    },
    versions: () => ask<Record<string, string>>((id) => ({ op: 'versions', id })),
    manifest,
    bootSeconds,
    stop: () => {
      service.terminate();
      build.terminate();
    },
  };
}
