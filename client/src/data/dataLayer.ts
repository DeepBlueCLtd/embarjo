/**
 * The data layer (C-02, AR-05, AR-08): the only code that queries observations. It sends
 * one query at a time, chooses raw rows or an overview level per context (contract §6.3),
 * and holds each context's window. Panels declare the parameters they need; the layer
 * fetches their union for each context.
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { chooseCollection, RAW_FILTER_MAX_SECONDS } from '@embarjo/contracts';

/** Shown on a panel whose filter ran on overview buckets (FR-32, OQ-05). */
export const SUMMARY_FILTER_WARNING = `Filtered on summaries: whole time buckets are kept, so some rows shown may not match. Narrow to ${RAW_FILTER_MAX_SECONDS / 86400} days or less, with exact filtering on, to check every row.`;
import type { ObservationResult } from '../api/api';
import { queryObservations } from '../api/api';
import { contextFilter, effectiveWindow, useStore } from '../state/store';

export interface ContextData {
  key: string;
  loading: boolean;
  error: string | null;
  result: ObservationResult | null;
  collection: string;
  bucketSeconds: number;
  /** Over-inclusive bucket filtering is in use (FR-32). */
  overInclusive: boolean;
  params: string[];
}

interface DataStore {
  byContext: Record<string, ContextData>;
  needs: Record<string, { context: string; params: string[] }>;
}

export const useData = create<DataStore>(() => ({ byContext: {}, needs: {} }));

let chain: Promise<unknown> = Promise.resolve();
/** AR-08, contract §6.2: every data query goes through this queue, one at a time. */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

function desired(contextId: string): {
  key: string;
  run: () => Promise<ObservationResult>;
  collection: string;
  bucketSeconds: number;
  overInclusive: boolean;
  params: string[];
} | null {
  const view = useStore.getState().view;
  const ctx = view.contexts.find((c) => c.id === contextId);
  if (!ctx?.dataset) return null;
  const window = effectiveWindow(view, ctx);
  if (!window) return null;
  const params = [
    ...new Set(
      Object.values(useData.getState().needs)
        .filter((n) => n.context === contextId)
        .flatMap((n) => n.params),
    ),
  ].sort();
  if (params.length === 0) return null;
  // Rows are counted across the dataset's packs: every pack has its own rows (contract §6.3).
  const packs = useStore.getState().session.queryables[ctx.dataset]?.properties.pack?.enum;
  const { collection, bucketSeconds } = chooseCollection(
    window[1] - window[0],
    Math.max(1, packs?.length ?? 1),
  );
  const filter = contextFilter(view, contextId);
  const rawFilter =
    collection !== 'observations' &&
    !!filter &&
    ctx.exactFilter &&
    window[1] - window[0] <= RAW_FILTER_MAX_SECONDS;
  const key = JSON.stringify([
    ctx.dataset,
    ctx.variant,
    window,
    collection,
    filter,
    rawFilter,
    params,
  ]);
  return {
    key,
    collection,
    bucketSeconds,
    overInclusive: collection !== 'observations' && !!filter && !rawFilter,
    params,
    run: () =>
      serial(() =>
        queryObservations({
          collection,
          dataset: ctx.dataset!,
          variant: ctx.variant,
          start: window[0],
          end: window[1],
          properties: params,
          filter,
          rawFilter,
        }),
      ),
  };
}

let busy = false;
let rerun = false;

/** Process contexts whose loaded data is out of date, one query at a time (AR-08). */
export async function pump(): Promise<void> {
  if (busy) {
    rerun = true;
    return;
  }
  busy = true;
  try {
    do {
      rerun = false;
      const ids = useStore.getState().view.contexts.map((c) => c.id);
      for (const id of ids) {
        const want = desired(id);
        const have = useData.getState().byContext[id];
        if (!want) continue;
        if (have && have.key === want.key && !have.error) continue;
        const base = {
          key: want.key,
          collection: want.collection,
          bucketSeconds: want.bucketSeconds,
          overInclusive: want.overInclusive,
          params: want.params,
        };
        setContextData(id, { ...base, loading: true, error: null, result: have?.result ?? null });
        try {
          const result = await want.run();
          // Discard a result that went stale while it was loading.
          if (desired(id)?.key === want.key)
            setContextData(id, { ...base, loading: false, error: null, result });
          else rerun = true;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          setContextData(id, { ...base, loading: false, error: msg, result: null });
          // A query that keeps failing the same way is retried, but reported once.
          if (!(have?.key === want.key && have.error === msg))
            useStore.getState().notify('error', `Data query failed: ${msg}`);
        }
      }
    } while (rerun);
  } finally {
    busy = false;
  }
}

function setContextData(id: string, d: ContextData): void {
  useData.setState((s) => ({ byContext: { ...s.byContext, [id]: d } }));
}

// Re-run whenever the view changes in a way that affects queries.
let lastViewKey = '';
useStore.subscribe((s) => {
  const k = JSON.stringify([
    s.view.contexts.map((c) => [
      c.id,
      c.dataset,
      c.variant,
      c.window,
      c.parent,
      c.offset,
      c.exactFilter,
    ]),
    s.view.filters,
    // The pack count (from the queryables) changes the resolution chosen.
    Object.keys(s.session.queryables),
  ]);
  if (k !== lastViewKey) {
    lastViewKey = k;
    void pump();
  }
});

/** A panel's view of its context's data; declares the parameters the panel needs. */
export function useContextData(
  panelId: string,
  contextId: string | null,
  params: string[],
): ContextData | null {
  const paramsKey = params.join(',');
  useEffect(() => {
    if (!contextId) return;
    useData.setState((s) => ({
      needs: {
        ...s.needs,
        [panelId]: { context: contextId, params: paramsKey ? paramsKey.split(',') : [] },
      },
    }));
    void pump();
    return () => {
      useData.setState((s) => {
        const needs = { ...s.needs };
        delete needs[panelId];
        return { needs };
      });
    };
  }, [panelId, contextId, paramsKey]);
  const data = useData((s) => (contextId ? s.byContext[contextId] : undefined));
  return useMemo(() => data ?? null, [data]);
}

/** Split row indexes into contiguous runs, never bridging excluded data (FR-32, FR-44). */
export function contiguousRuns(time: Float64Array, step: number): [number, number][] {
  const runs: [number, number][] = [];
  let start = 0;
  for (let i = 1; i <= time.length; i++) {
    if (i === time.length || time[i]! - time[i - 1]! > step * 1.5) {
      if (i > start) runs.push([start, i]);
      start = i;
    }
  }
  return runs;
}
