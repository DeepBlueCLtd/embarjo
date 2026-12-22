/**
 * Small hooks shared by the context-bound panels: the context, its window, the replay
 * cursor (FR-41, FR-42), linked selection (FR-35) and element size.
 */
import { useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import type { Context, Selection } from '../../state/store';
import { effectiveWindow, updateContext, useStore } from '../../state/store';

export function useContext(contextId: string | null): Context | null {
  return useStore((s) => s.view.contexts.find((c) => c.id === contextId) ?? null);
}

export function useWindow(contextId: string | null): [number, number] | null {
  const pick = (i: 0 | 1) => (s: ReturnType<typeof useStore.getState>) => {
    const c = s.view.contexts.find((x) => x.id === contextId);
    const w = c ? effectiveWindow(s.view, c) : null;
    return w ? w[i] : null;
  };
  const a = useStore(pick(0));
  const b = useStore(pick(1));
  return useMemo(() => (a === null || b === null ? null : [a, b]), [a, b]);
}

/** The replay cursor as an absolute time for this context, and the display mode. */
export function useCursor(contextId: string | null): { time: number | null; upTo: boolean } {
  const w = useWindow(contextId);
  const replay = useStore((s) => s.view.replay);
  const playing = useStore((s) => s.session.playing);
  if (!w) return { time: null, upTo: false };
  const time = Math.min(w[1], w[0] + replay.position);
  const active = playing || replay.position > 0;
  return { time: active ? time : null, upTo: active && replay.mode === 'upto' };
}

/** Linked selection: a panel writes its context's selection and every panel shows it. */
export function setSelection(contextId: string, selection: Selection | null): void {
  updateContext(contextId, { selection }, false);
}

export function useElementSize(ref: RefObject<HTMLElement | null>): {
  width: number;
  height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize((s) =>
        Math.round(r.width) === s.width && Math.round(r.height) === s.height
          ? s
          : { width: Math.round(r.width), height: Math.round(r.height) },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** Shown when a context has no dataset yet. */
export const NO_DATASET = 'Choose a dataset for this context: use Load data in the Contexts panel.';
