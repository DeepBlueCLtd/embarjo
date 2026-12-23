/**
 * Scatter plot panel (FR-35): one parameter against another, parameters chosen inside the
 * plot, colour by pack, Z or cluster, resolution stated. Anything against time is the
 * Timeline panel's.
 */
import { useContextData } from '../../data/dataLayer';
import { DataStatus } from '../common/DataStatus';
import { ParameterPicker } from '../common/ParameterPicker';
import { PackSelector, shownPacks, usePacks } from '../common/packs';
import { isNumericKind, useParameters } from '../common/params';
import { NO_DATASET, useContext } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';
import { Scatter } from './Scatter';
import { usePlotSettings } from './settings';

function PlotPanel({ panelId, contextId }: PanelProps) {
  const [settings, set] = usePlotSettings(panelId);
  const params = useParameters(contextId);
  const ctx = useContext(contextId);
  const numeric = params.filter((p) => isNumericKind(p.kind));
  const needed = [settings.x, settings.y[0], settings.colourBy === 'z' ? settings.z : null].filter(
    (v): v is string => !!v,
  );
  const data = useContextData(panelId, contextId, needed);
  const packs = usePacks(contextId);
  const shown = shownPacks(packs, settings.packs);
  return (
    <div className="plot-panel">
      <div className="panel-toolbar" data-tour="plot-toolbar">
        <ParameterPicker
          label="X"
          parameters={numeric}
          value={settings.x ? [settings.x] : []}
          onChange={(v) => set({ x: v[0] ?? null, centroids: null })}
          testId="plot-x"
        />
        <ParameterPicker
          label="Y"
          parameters={numeric}
          value={settings.y.slice(0, 1)}
          onChange={(v) => set({ y: v, centroids: null })}
          testId="plot-y"
        />
        <select
          value={settings.colourBy}
          onChange={(e) => set({ colourBy: e.target.value as 'none' | 'z' | 'cluster' })}
          aria-label="Colour by"
          data-tour="plot-colour"
        >
          <option value="none">{packs.length > 1 ? 'Colour by pack' : 'Single colour'}</option>
          <option value="z">Colour by Z</option>
          <option value="cluster">Colour by cluster</option>
        </select>
        {settings.colourBy === 'z' && (
          <ParameterPicker
            label="Z"
            parameters={numeric}
            value={settings.z ? [settings.z] : []}
            onChange={(v) => set({ z: v[0] ?? null })}
            testId="plot-z"
          />
        )}
        {settings.colourBy === 'cluster' && (
          <label>
            k{' '}
            <input
              type="number"
              min={2}
              max={8}
              value={settings.k}
              onChange={(e) =>
                set({ k: Math.min(8, Math.max(2, Number(e.target.value))), centroids: null })
              }
              aria-label="Number of clusters"
              style={{ width: '3em' }}
            />
          </label>
        )}
        <PackSelector packs={packs} value={shown} onChange={(v) => set({ packs: v })} />
      </div>
      <DataStatus data={data} tour="plot-resolution" />
      {!ctx?.dataset || !contextId ? (
        <p className="empty-state" data-tour="plot-canvas">
          {NO_DATASET}
        </p>
      ) : !settings.x || !settings.y[0] ? (
        <p className="empty-state" data-tour="plot-canvas">
          Choose X and Y parameters in ⚙ Settings. To plot against time, add a Timeline.
        </p>
      ) : data ? (
        <Scatter
          panelId={panelId}
          contextId={contextId}
          data={data}
          settings={settings}
          params={params}
          packs={packs}
          shown={shown}
          onSettings={set}
        />
      ) : null}
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'plot',
  icon: 'M1.5 1.5v13h13M4.5 11.5h.01M6.5 8h.01M9 9.5h.01M10.5 5.5h.01M13 4h.01',
  title: 'Scatter plot',
  description: 'One parameter against another; colour by pack, Z or cluster',
  component: PlotPanel,
  usesContext: true,
  tour: [
    {
      target: 'param-picker',
      title: 'Parameters',
      body: 'Pick the X and Y parameters from a searchable list: measured and derived are grouped apart, recently used first. Derived parameters show their model and version. To plot against time, use a Timeline.',
    },
    {
      target: 'plot-colour',
      title: 'Colour',
      body: 'Colour the points by sensor pack, by a third parameter (Z) or by cluster.',
    },
    {
      target: 'pack-selector',
      title: 'Sensor packs',
      body: 'Tick the sensor packs to show. To plot one pack against another, use a model that lines the packs up.',
    },
    {
      target: 'plot-resolution',
      title: 'Resolution',
      body: 'The plot says whether it shows raw rows or an overview level, and shows a warning when a filter ran on summaries and may include extra rows.',
    },
    {
      target: 'plot-canvas',
      title: 'Select',
      body: 'Lasso points to select them. Every panel on the same context shows the selection.',
    },
    {
      target: 'panel-context',
      title: 'Context',
      body: 'The coloured frame and this name show which context the plot follows. Change it here. Point colour is left for the data.',
    },
  ],
};
