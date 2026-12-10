/** Jump the replay cursor to the next or previous annotation in the first context. */
import { create } from 'zustand';
import type { AnnotationFeature } from '../api/api';
import { effectiveWindow, useStore } from '../state/store';

/** Annotations of the datasets in view, kept by the annotations panel and time bar. */
export const useAnnotations = create<{
  byDataset: Record<string, AnnotationFeature[]>;
  version: number;
}>(() => ({ byDataset: {}, version: 0 }));

export function nextAnnotation(direction: 1 | -1): void {
  const { view, setView } = useStore.getState();
  const ctx = view.contexts[0];
  const w = ctx ? effectiveWindow(view, ctx) : null;
  if (!ctx?.dataset || !w) return;
  const cursor = w[0] + view.replay.position;
  const starts = (useAnnotations.getState().byDataset[ctx.dataset] ?? [])
    .map((a) => (a.properties.time_start ? Date.parse(a.properties.time_start) / 1000 : NaN))
    .filter((t) => !Number.isNaN(t) && t >= w[0] && t <= w[1])
    .sort((a, b) => a - b);
  const target =
    direction > 0
      ? starts.find((t) => t > cursor + 0.5)
      : [...starts].reverse().find((t) => t < cursor - 0.5);
  if (target !== undefined)
    setView((v) => ({ ...v, replay: { ...v.replay, position: target - w[0] } }), false);
}
