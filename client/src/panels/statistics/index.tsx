/**
 * Statistics panel (FR-43, FR-44): browser enrichments on the context's data, computed in
 * a Web Worker. Descriptive and rolling statistics, regression, correlation matrix and
 * k-means. Settings are saved (in the view, so presets and undo carry them); results are
 * not. Point budgets apply and "n of N points" is shown when down-sampled. Rolling
 * statistics restart at every gap (contiguous runs).
 */
import { useEffect, useMemo, useState } from 'react';
import { contiguousRuns, useContextData } from '../../data/dataLayer';
import { keepPacks, shownPacks, usePacks } from '../common/packs';
import { textCanvas, usePanelExport } from '../../shell/png';
import { panelSetting, setPanelSetting, useStore } from '../../state/store';
import { formatNumber } from '../../util/format';
import { categorical, viridis } from '../common/colour';
import type { Clusters, Descriptive, Regression } from '../common/enrich';
import { BUDGETS, downsample } from '../common/enrich';
import { enrich } from '../common/enrichClient';
import { ParameterPicker } from '../common/ParameterPicker';
import { isNumericKind, useParameters } from '../common/params';
import { numericSeries, resolutionLabel, typicalStep } from '../common/series';
import { NO_DATASET, useContext } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';

/** Stable fallback, so the store selector does not return a new object each time. */
const NONE = {};

type Kind = 'descriptive' | 'rolling' | 'regression' | 'correlation' | 'kmeans';
interface StatsSettings {
  kind: Kind;
  params: string[];
  rollingSeconds: number;
  k: number;
  centroids: number[][] | null;
  /** The sensor pack the statistics are computed over; null is the first in id order. */
  pack: string | null;
}
const DEFAULTS: StatsSettings = {
  kind: 'descriptive',
  params: [],
  rollingSeconds: 600,
  k: 3,
  centroids: null,
  pack: null,
};

type Result =
  | { kind: 'descriptive'; rows: { name: string; d: Descriptive }[] }
  | { kind: 'rolling'; rows: { name: string; values: Float64Array; time: Float64Array }[] }
  | { kind: 'regression'; r: Regression; x: string; y: string }
  | {
      kind: 'correlation';
      r: number[][];
      n: number[][];
      names: string[];
      used: number;
      total: number;
    }
  | { kind: 'kmeans'; c: Clusters; names: string[]; sizes: number[] };

function sample(
  cols: Float64Array[],
  budget: number,
): { cols: Float64Array[]; n: number; total: number } {
  const total = cols[0]?.length ?? 0;
  const s = downsample(total, budget);
  if (s.n === total) return { cols, n: total, total };
  return { cols: cols.map((c) => Float64Array.from(s.idx, (i) => c[i]!)), n: s.n, total };
}

function Sparkline({ time, values }: { time: Float64Array; values: Float64Array }) {
  const w = 260;
  const h = 40;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) if (Number.isFinite(v)) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
  const t0 = time[0] ?? 0;
  const t1 = time[time.length - 1] ?? 1;
  let d = '';
  let pen = false;
  const stride = Math.max(1, Math.floor(values.length / 600));
  for (let i = 0; i < values.length; i += stride) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      pen = false;
      continue;
    }
    const x = ((time[i]! - t0) / (t1 - t0 || 1)) * w;
    const y = h - ((v - lo) / (hi - lo || 1)) * h;
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  }
  return (
    <svg width={w} height={h} className="sparkline" aria-hidden>
      <path d={d} fill="none" stroke={categorical(1)} strokeWidth={1.2} />
    </svg>
  );
}

function StatisticsPanel({ panelId, contextId }: PanelProps) {
  const settings = {
    ...DEFAULTS,
    ...useStore((s) => panelSetting<Partial<StatsSettings>>(s.view, panelId, 'stats', NONE)),
  };
  const set = (patch: Partial<StatsSettings>, undoable = true) =>
    setPanelSetting(
      panelId,
      'stats',
      {
        ...panelSetting<Partial<StatsSettings>>(useStore.getState().view, panelId, 'stats', {}),
        ...patch,
      },
      undoable,
    );
  const ctx = useContext(contextId);
  const params = useParameters(contextId).filter((p) => isNumericKind(p.kind));
  const data = useContextData(panelId, contextId, settings.params);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  // One pack at a time: mixing packs' readings would double-count every moment (FR-05).
  const packs = usePacks(contextId);
  const pack = shownPacks(packs, settings.pack ? [settings.pack] : null)[0] ?? null;
  const rows = data?.result?.columns ?? null;
  const cols = useMemo(() => (rows && pack ? keepPacks(rows, [pack]) : rows), [rows, pack]);
  const key = JSON.stringify([
    settings.kind,
    settings.params,
    settings.rollingSeconds,
    settings.k,
    settings.centroids,
  ]);

  useEffect(() => {
    setResult(null);
    if (!cols || settings.params.length === 0) return;
    const series = settings.params.map(
      (p) => numericSeries(cols, p)?.value ?? new Float64Array(cols.length).fill(NaN),
    );
    let cancelled = false;
    setBusy(true);
    const done = (r: Result) => !cancelled && setResult(r);
    let job: Promise<unknown>;
    switch (settings.kind) {
      case 'descriptive':
        job = Promise.all(series.map((s) => enrich('descriptive', s))).then((ds) =>
          done({ kind: 'descriptive', rows: ds.map((d, i) => ({ name: settings.params[i]!, d })) }),
        );
        break;
      case 'rolling': {
        const step =
          data?.collection === 'observations' ? typicalStep(cols.time) : (data?.bucketSeconds ?? 1);
        const runs = contiguousRuns(cols.time, step);
        job = Promise.all(
          series.map((s) => enrich('rollingMean', cols.time, s, settings.rollingSeconds, runs)),
        ).then((vs) =>
          done({
            kind: 'rolling',
            rows: vs.map((values, i) => ({ name: settings.params[i]!, values, time: cols.time })),
          }),
        );
        break;
      }
      case 'regression':
        if (series.length < 2) return void setBusy(false);
        job = enrich('regression', series[0]!, series[1]!).then((r) =>
          done({ kind: 'regression', r, x: settings.params[0]!, y: settings.params[1]! }),
        );
        break;
      case 'correlation': {
        const s = sample(series, BUDGETS.correlation);
        job = enrich('correlationMatrix', s.cols).then((m) =>
          done({ kind: 'correlation', ...m, names: settings.params, used: s.n, total: s.total }),
        );
        break;
      }
      case 'kmeans':
        job = enrich('kmeans', series, settings.k, settings.centroids).then((c) => {
          const sizes = new Array<number>(settings.k).fill(0);
          c.labels.forEach((l) => l >= 0 && sizes[l]!++);
          done({ kind: 'kmeans', c, names: settings.params, sizes });
          if (!settings.centroids) set({ centroids: c.initial }, false);
        });
        break;
    }
    job
      .catch((e: Error) => useStore.getState().notify('error', `Statistics failed: ${e.message}`))
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cols, key]);

  usePanelExport(panelId, () => {
    const el = document.querySelector(`[data-panel-id="${panelId}"] .stats-result`);
    return el ? textCanvas((el as HTMLElement).innerText.split('\n')) : null;
  });

  const title = (n: string) => params.find((p) => p.name === n)?.title ?? n;
  return (
    <div className="statistics-panel">
      <div className="panel-toolbar" data-tour="stats-toolbar">
        <select
          value={settings.kind}
          onChange={(e) => set({ kind: e.target.value as Kind, centroids: null })}
          aria-label="Statistic"
          data-tour="stats-kind"
        >
          <option value="descriptive">Descriptive</option>
          <option value="rolling">Rolling mean</option>
          <option value="regression">Regression (first two)</option>
          <option value="correlation">Correlation matrix</option>
          <option value="kmeans">k-means clusters</option>
        </select>
        <ParameterPicker
          label="Parameters"
          multiple
          parameters={params}
          value={settings.params}
          onChange={(v) => set({ params: v, centroids: null })}
          testId="stats-params"
        />
        {packs.length > 1 && (
          <select
            value={pack ?? ''}
            onChange={(e) => set({ pack: e.target.value, centroids: null })}
            aria-label="Sensor pack"
            title="The sensor pack the statistics are computed over"
          >
            {packs.map((p) => (
              <option key={p} value={p}>
                Pack {p}
              </option>
            ))}
          </select>
        )}
        {settings.kind === 'rolling' && (
          <label>
            Window{' '}
            <input
              type="number"
              min={1}
              value={settings.rollingSeconds}
              onChange={(e) => set({ rollingSeconds: Math.max(1, Number(e.target.value)) })}
              style={{ width: '5em' }}
              aria-label="Rolling window in seconds"
            />{' '}
            s
          </label>
        )}
        {settings.kind === 'kmeans' && (
          <>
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
                style={{ width: '3em' }}
                aria-label="Number of clusters"
              />
            </label>
            <button
              onClick={() => set({ centroids: null })}
              title="Forget the saved starting centroids and choose new ones"
            >
              Re-seed
            </button>
          </>
        )}
      </div>
      <div className="plot-status muted small" data-tour="stats-status">
        {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
        {cols ? ` · ${cols.length.toLocaleString()} points` : ''}
        {busy ? ' · computing…' : ''} · missing values are excluded and counted, never filled
      </div>
      <div className="stats-result" data-tour="stats-result" data-testid={`stats-${panelId}`}>
        {!ctx?.dataset && <p className="empty-state">{NO_DATASET}</p>}
        {ctx?.dataset && settings.params.length === 0 && (
          <p className="empty-state">Choose parameters.</p>
        )}
        {result?.kind === 'descriptive' && (
          <table className="stats-table">
            <thead>
              <tr>
                <th>Parameter</th>
                <th>n</th>
                <th>missing</th>
                <th>mean</th>
                <th>sd</th>
                <th>min</th>
                <th>p05</th>
                <th>median</th>
                <th>p95</th>
                <th>max</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map(({ name, d }) => (
                <tr key={name}>
                  <td>{title(name)}</td>
                  <td>{d.n.toLocaleString()}</td>
                  <td>{d.excluded.toLocaleString()}</td>
                  {[d.mean, d.sd, d.min, d.p05, d.median, d.p95, d.max].map((v, i) => (
                    <td key={i}>{formatNumber(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {result?.kind === 'rolling' &&
          result.rows.map((r) => (
            <div key={r.name} className="row">
              <span className="stats-name">{title(r.name)}</span>
              <Sparkline time={r.time} values={r.values} />
            </div>
          ))}
        {result?.kind === 'regression' && (
          <p>
            {title(result.y)} = {formatNumber(result.r.slope)} × {title(result.x)} +{' '}
            {formatNumber(result.r.intercept)}
            <br />
            r² = {formatNumber(result.r.r2)} · n = {result.r.n.toLocaleString()} ·{' '}
            {result.r.excluded.toLocaleString()} rows with missing values excluded
          </p>
        )}
        {result?.kind === 'correlation' && (
          <>
            {result.used < result.total && (
              <p className="muted small">
                {result.used.toLocaleString()} of {result.total.toLocaleString()} points (budget{' '}
                {BUDGETS.correlation.toLocaleString()})
              </p>
            )}
            <table className="corr-table">
              <thead>
                <tr>
                  <th />
                  {result.names.map((n) => (
                    <th key={n}>{title(n)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.r.map((row, i) => (
                  <tr key={i}>
                    <th>{title(result.names[i]!)}</th>
                    {row.map((v, j) => (
                      <td
                        key={j}
                        style={{
                          background: Number.isFinite(v) ? viridis((v + 1) / 2) : undefined,
                          color: Number.isFinite(v) && v > 0.3 ? '#000' : '#fff',
                        }}
                        title={`n = ${result.n[i]![j]}`}
                      >
                        {formatNumber(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {result?.kind === 'kmeans' && (
          <>
            <p className="muted small">
              {result.c.n.toLocaleString()} of{' '}
              {(result.c.total - result.c.excluded).toLocaleString()} points used (budget{' '}
              {BUDGETS.kmeans.toLocaleString()}) · {result.c.excluded.toLocaleString()} with missing
              values excluded · starting centroids saved
            </p>
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Cluster</th>
                  <th>size</th>
                  {result.names.map((n) => (
                    <th key={n}>{title(n)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.c.centroids.map((c, i) => (
                  <tr key={i}>
                    <td>
                      <span className="swatch" style={{ background: categorical(i) }} /> {i + 1}
                    </td>
                    <td>{result.sizes[i]?.toLocaleString()}</td>
                    {c.map((v, j) => (
                      <td key={j}>{formatNumber(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'statistics',
  icon: 'M3 14V8M7 14V3M11 14V6M1.5 14.5h13',
  title: 'Statistics',
  description: 'Descriptive, rolling, regression, correlation, k-means',
  component: StatisticsPanel,
  usesContext: true,
  tour: [
    {
      target: 'stats-kind',
      title: 'Choose a statistic',
      body: 'Descriptive and rolling statistics, regression, a correlation matrix or k-means clusters, on the data in view.',
    },
    {
      target: 'stats-status',
      title: 'Missing values',
      body: 'Missing values are excluded and counted, never filled in. Rolling statistics restart at every gap. Large inputs are down-sampled and say so.',
    },
    {
      target: 'stats-result',
      title: 'Results',
      body: 'Results are recomputed when the view changes. Settings are saved with the layout; results are not.',
    },
  ],
};
