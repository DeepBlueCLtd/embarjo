/** Calls the enrichments in a Web Worker; runs them inline where workers are missing (tests). */
import * as E from './enrich';

type Fns = Pick<
  typeof E,
  'descriptive' | 'rollingMean' | 'regression' | 'correlationMatrix' | 'kmeans'
>;

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./enrich.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (!w) return;
      if (e.data.error !== undefined) w.reject(new Error(e.data.error));
      else w.resolve(e.data.result);
    };
  }
  return worker;
}

export function enrich<K extends keyof Fns>(
  fn: K,
  ...args: Parameters<Fns[K]>
): Promise<ReturnType<Fns[K]>> {
  const w = getWorker();
  if (!w) return Promise.resolve((E[fn] as (...a: unknown[]) => ReturnType<Fns[K]>)(...args));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, fn, args });
  });
}
