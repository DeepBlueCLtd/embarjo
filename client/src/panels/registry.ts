/**
 * Panel registry. Each panel type lives in its own folder under panels/ and registers
 * itself by exporting `panel` from its index.tsx; this module discovers them, so adding a
 * panel never edits a shared list (delivery plan §9.4). Every panel ships with a tour
 * (FR-40): tours.test.ts fails if one is missing or points at nothing.
 */
import type { ComponentType } from 'react';
import type { TourStep } from '../tours/tour';

export interface PanelProps {
  panelId: string;
  contextId: string | null;
}

export interface PanelDefinition {
  type: string;
  title: string;
  /** One line for the "add panel" tiles. */
  description: string;
  /** SVG path data on a 16 x 16 grid, drawn as a stroke, for the "add panel" tiles. */
  icon?: string;
  component: ComponentType<PanelProps>;
  /** Whether the panel binds to a context (its colour frames the panel, FR-29). */
  usesContext: boolean;
  tour: TourStep[];
}

const ORDER = ['timeline', 'plot', 'map', 'table', 'annotations', 'sliders', 'statistics'];

const modules = import.meta.glob<{ panel: PanelDefinition }>('./*/index.tsx', { eager: true });

export const PANELS: PanelDefinition[] = Object.values(modules)
  .map((m) => m.panel)
  .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));

export function panelByType(type: string): PanelDefinition | undefined {
  return PANELS.find((p) => p.type === type);
}

/**
 * The panel type to show for a panel of a saved view. Views saved before the Timeline
 * existed hold a track stack, or a plot in its former time-series mode; both are Timelines.
 */
export function currentPanelType(
  type: string,
  settings: Record<string, unknown> | undefined,
): string {
  if (type === 'tracks') return 'timeline';
  const mode = (settings?.plot as { mode?: string } | undefined)?.mode;
  if (type === 'plot' && mode === 'timeseries') return 'timeline';
  return type;
}
