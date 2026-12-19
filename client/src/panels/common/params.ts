/** Parameters of a context's dataset, from the queryables (contract §3, FR-36). */
import { useMemo } from 'react';
import type { ParameterGroup, ParameterKind } from '@embarjo/contracts';
import { useStore } from '../../state/store';

export interface Parameter {
  name: string;
  title: string;
  unit: string;
  kind: ParameterKind;
  group: ParameterGroup;
  model?: string;
  modelVersion?: string;
}

export function useParameters(contextId: string | null): Parameter[] {
  const dataset = useStore((s) => s.view.contexts.find((c) => c.id === contextId)?.dataset ?? null);
  const q = useStore((s) => (dataset ? s.session.queryables[dataset] : undefined));
  return useMemo(
    () =>
      Object.entries(q?.properties ?? {})
        // The pack is chosen with each panel's pack selector, not as a parameter.
        .filter(([k]) => k !== 'time' && k !== 'geometry' && k !== 'pack')
        .map(([name, p]) => ({
          name,
          title: p.title,
          unit: p['x-uuv-unit'] ?? '',
          kind: p['x-uuv-kind'] ?? 'continuous',
          group: p['x-uuv-group'] ?? 'measured',
          ...(p['x-uuv-model']
            ? { model: p['x-uuv-model'], modelVersion: p['x-uuv-model-version'] ?? '' }
            : {}),
        })),
    [q],
  );
}

export const isNumericKind = (k: ParameterKind) => k === 'continuous' || k === 'circular';

/** Recently used parameters come first in pickers (FR-35). */
const RECENT_KEY = 'embarjo-recent-params';
export function recentParameters(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export function touchParameter(name: string): void {
  try {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([name, ...recentParameters().filter((n) => n !== name)].slice(0, 8)),
    );
  } catch {
    /* ignore */
  }
}

export function label(p: Parameter | undefined, name: string): string {
  if (!p) return name;
  return p.unit ? `${p.title} [${p.unit}]` : p.title;
}
