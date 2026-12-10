/** Web Worker host for the enrichments (FR-43), so large computations never block the UI. */
import * as E from './enrich';

type Call = {
  id: number;
  fn: 'descriptive' | 'rollingMean' | 'regression' | 'correlationMatrix' | 'kmeans';
  args: unknown[];
};

self.onmessage = (e: MessageEvent<Call>) => {
  const { id, fn, args } = e.data;
  try {
    const f = E[fn] as (...a: unknown[]) => unknown;
    self.postMessage({ id, result: f(...args) });
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message });
  }
};
