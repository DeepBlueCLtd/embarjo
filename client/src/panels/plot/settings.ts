/** Plot panel settings, held in the view so they are undoable and saved in presets. */
import { panelSetting, setPanelSetting, useStore } from '../../state/store';

/** Stable fallback, so the store selector does not return a new object each time. */
const NONE = {};

export interface PlotSettings {
  mode: 'timeseries' | 'scatter';
  y: string[];
  x: string | null;
  z: string | null;
  colourBy: 'none' | 'z' | 'cluster';
  k: number;
  /** Saved k-means centroids (standardised), so clusters repeat (FR-43). */
  centroids: number[][] | null;
  errorBars: boolean;
  /** Kept y-axis range (FR-31); null means fit to the data. */
  yRange: [number, number] | null;
  /** Sensor packs shown (FR-35); null shows every pack. */
  packs: string[] | null;
}

export const DEFAULT_PLOT: PlotSettings = {
  mode: 'timeseries',
  y: [],
  x: null,
  z: null,
  colourBy: 'none',
  k: 3,
  centroids: null,
  errorBars: true,
  yRange: null,
  packs: null,
};

export function usePlotSettings(
  panelId: string,
): [PlotSettings, (patch: Partial<PlotSettings>, undoable?: boolean) => void] {
  const s = useStore((st) => panelSetting<Partial<PlotSettings>>(st.view, panelId, 'plot', NONE));
  const settings = { ...DEFAULT_PLOT, ...s };
  return [
    settings,
    (patch, undoable = true) =>
      setPanelSetting(
        panelId,
        'plot',
        {
          ...panelSetting<Partial<PlotSettings>>(useStore.getState().view, panelId, 'plot', {}),
          ...patch,
        },
        undoable,
      ),
  ];
}
