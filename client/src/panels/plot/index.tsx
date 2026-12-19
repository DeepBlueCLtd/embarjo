/**
 * Plot panel (FR-31, FR-35, FR-42): time series or scatter, parameters chosen inside the
 * plot, error bars, colour by Z or cluster, resolution stated, y-range kept.
 */
import { useCallback } from 'react';
import { SUMMARY_FILTER_WARNING, useContextData } from '../../data/dataLayer';
import { annotateSelection } from '../../shell/AnnotateDialog';
import { updateContext } from '../../state/store';
import { formatDuration } from '../../util/format';
import { ParameterPicker } from '../common/ParameterPicker';
import { PackSelector, shownPacks, usePacks } from '../common/packs';
import { isNumericKind, useParameters } from '../common/params';
import { resolutionLabel } from '../common/series';
import { NO_DATASET, setSelection, useContext } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';
import { Scatter } from './Scatter';
import { TimeSeries } from './TimeSeries';
import { usePlotSettings } from './settings';

function PlotPanel({ panelId, contextId }: PanelProps) {
  const [settings, set] = usePlotSettings(panelId);
  const params = useParameters(contextId);
  const ctx = useContext(contextId);
  const numeric = params.filter((p) => isNumericKind(p.kind));
  const needed =
    settings.mode === 'timeseries'
      ? settings.y
      : [settings.x, settings.y[0], settings.colourBy === 'z' ? settings.z : null].filter(
          (v): v is string => !!v,
        );
  const data = useContextData(panelId, contextId, needed);
  const onYRange = useCallback((r: [number, number]) => set({ yRange: r }, false), [set]);
  const sel = ctx?.selection?.time ?? null;
  const packs = usePacks(contextId);
  const shown = shownPacks(packs, settings.packs);
  return (
    <div className="plot-panel">
      <div className="panel-toolbar" data-tour="plot-toolbar">
        <select
          value={settings.mode}
          onChange={(e) => set({ mode: e.target.value as 'timeseries' | 'scatter', yRange: null })}
          aria-label="Plot type"
          data-tour="plot-mode"
        >
          <option value="timeseries">Time series</option>
          <option value="scatter">Scatter</option>
        </select>
        {settings.mode === 'scatter' && (
          <ParameterPicker
            label="X"
            parameters={numeric}
            value={settings.x ? [settings.x] : []}
            onChange={(v) => set({ x: v[0] ?? null, centroids: null })}
            testId="plot-x"
          />
        )}
        <ParameterPicker
          label="Y"
          parameters={numeric}
          multiple={settings.mode === 'timeseries'}
          value={settings.mode === 'timeseries' ? settings.y : settings.y.slice(0, 1)}
          onChange={(v) => set({ y: v, yRange: null, centroids: null })}
          testId="plot-y"
        />
        {settings.mode === 'timeseries' ? (
          <label title="Show the min–max envelope of each overview bucket">
            <input
              type="checkbox"
              checked={settings.errorBars}
              onChange={(e) => set({ errorBars: e.target.checked })}
            />{' '}
            Error bars
          </label>
        ) : (
          <>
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
          </>
        )}
        <PackSelector packs={packs} value={shown} onChange={(v) => set({ packs: v })} />
        <span className="spacer" />
        {settings.mode === 'timeseries' && settings.y.length > 0 && (
          <button onClick={() => set({ yRange: null })} title="Fit the y-axis to the data in view">
            Fit y
          </button>
        )}
        {sel && contextId && (
          <span className="selection-tools" data-tour="plot-selection">
            <span className="muted small">{formatDuration(sel[1] - sel[0])} selected</span>
            <button
              onClick={() =>
                updateContext(contextId, { window: [sel[0], sel[1]], selection: null })
              }
              title="Make the selection the context's time window"
            >
              Zoom
            </button>
            <button onClick={() => annotateSelection(contextId)}>Annotate…</button>
            <button
              className="icon"
              aria-label="Clear selection"
              onClick={() => setSelection(contextId, null)}
            >
              ×
            </button>
          </span>
        )}
      </div>
      <div className="plot-status muted small" data-tour="plot-resolution">
        {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
        {data?.result
          ? ` · ${data.result.columns.length.toLocaleString()} ${data.collection === 'observations' ? 'rows' : 'buckets'}`
          : ''}
        {data?.result?.filterMode === 'exact' && data.collection !== 'observations'
          ? ' · exact filter'
          : ''}
        {data?.loading ? ' · loading…' : ''}
        {data?.error ? ` · ${data.error}` : ''}
      </div>
      {data?.overInclusive && (
        <p className="filter-warning small" role="note">
          ⚠ {SUMMARY_FILTER_WARNING}
        </p>
      )}
      {!ctx?.dataset || !contextId ? (
        <p className="empty-state" data-tour="plot-canvas">
          {NO_DATASET}
        </p>
      ) : needed.length === 0 ||
        (settings.mode === 'scatter' && (!settings.x || !settings.y[0])) ? (
        <p className="empty-state" data-tour="plot-canvas">
          Choose {settings.mode === 'scatter' ? 'X and Y parameters' : 'one or more parameters'} to
          plot.
        </p>
      ) : data ? (
        settings.mode === 'timeseries' ? (
          <TimeSeries
            panelId={panelId}
            contextId={contextId}
            data={data}
            settings={settings}
            params={params}
            packs={packs}
            shown={shown}
            onYRange={onYRange}
          />
        ) : (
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
        )
      ) : null}
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'plot',
  icon: 'M1.5 1.5v13h13M3 12l3.5-5 3 2.5L14 3',
  title: 'Plot',
  description: 'Time series or scatter; error bars; colour by pack, Z or cluster',
  component: PlotPanel,
  usesContext: true,
  tour: [
    {
      target: 'plot-mode',
      title: 'Plot type',
      body: 'Switch between a time series and a scatter plot.',
    },
    {
      target: 'param-picker',
      title: 'Parameters',
      body: 'Pick parameters from a searchable list: measured and derived are grouped apart, recently used first. Derived parameters show their model and version.',
    },
    {
      target: 'pack-selector',
      title: 'Sensor packs',
      body: 'Tick the sensor packs to show. Each pack has its own colour; with several parameters, the parameters differ by line style. To plot one pack against another, use a model that lines the packs up.',
    },
    {
      target: 'plot-resolution',
      title: 'Resolution',
      body: 'The plot says whether it shows raw rows or an overview level, and shows a warning when a filter ran on summaries and may include extra rows.',
    },
    {
      target: 'plot-canvas',
      title: 'Select',
      body: 'Drag across the plot to select a time range (or lasso points in a scatter). Every panel on the same context shows the selection.',
    },
    {
      target: 'panel-context',
      title: 'Context',
      body: 'The colour badge shows which context this plot follows. Change it here.',
    },
  ],
};
