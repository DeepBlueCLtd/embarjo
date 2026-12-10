/**
 * Annotation loading shared by the panels and the time bar. Annotations are server data,
 * so they live outside the undoable view; panels reload after any change (FR-45, FR-47).
 */
import { useEffect } from 'react';
import type { AnnotationFeature } from '../../api/api';
import { listAnnotations } from '../../api/api';
import { useAnnotations } from '../../shell/annotationNav';
import { useStore } from '../../state/store';

const key = (dataset: string, variant: string | null) =>
  variant ? `${dataset}|${variant}` : dataset;

export async function reloadAnnotations(
  dataset: string,
  variant: string | null = null,
): Promise<void> {
  try {
    const list = await listAnnotations(dataset, variant);
    useAnnotations.setState((s) => ({
      byDataset: { ...s.byDataset, [key(dataset, variant)]: list },
      version: s.version + 1,
    }));
  } catch (e) {
    useStore.getState().notify('error', `Could not load annotations: ${(e as Error).message}`);
  }
}

export function useDatasetAnnotations(
  dataset: string | null,
  variant: string | null,
): AnnotationFeature[] {
  const k = dataset ? key(dataset, variant) : '';
  const list = useAnnotations((s) => (k ? s.byDataset[k] : undefined));
  useEffect(() => {
    if (dataset && list === undefined) void reloadAnnotations(dataset, variant);
  }, [dataset, variant, list]);
  return list ?? EMPTY;
}

const EMPTY: AnnotationFeature[] = [];

export function annotationTimes(a: AnnotationFeature): [number, number] | null {
  const p = a.properties;
  if (!p.time_start) return null;
  const s = Date.parse(p.time_start) / 1000;
  const e = p.time_end ? Date.parse(p.time_end) / 1000 : s;
  return [s, e];
}

/** The annotation key of a dataset: its source file hashes (FR-45). */
export function datasetKeyOf(datasetId: string): string[] | null {
  const d = useStore.getState().session.datasets.find((f) => f.id === datasetId)?.properties;
  return d ? d.files.flatMap((s) => s.files.map((f) => f.hash)) : null;
}
