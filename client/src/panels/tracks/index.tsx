/**
 * Track stack panel (rails shell prototype; approach C's idea inside the dock). Several
 * parameters as stacked tracks on one shared time axis with one cursor, plus two thin
 * lanes: where the context's filters kept data, and the annotations. A feature shows as
 * one vertical line through every track.
 */
import { useEffect, useMemo, useRef } from 'react';
import uPlot from '../../vendor/uplot/uPlot.esm.js';
import '../../vendor/uplot/uPlot.min.css';
import type { ContextData } from '../../data/dataLayer';
import { contiguousRuns, useContextData } from '../../data/dataLayer';
import { usePanelExport } from '../../shell/png';
import { panelSetting, setPanelSetting, useStore } from '../../state/store';
import { formatTime } from '../../util/format';
import { annotationTimes, useDatasetAnnotations } from '../common/annotations';
import { themeColour } from '../common/canvas';
import { ParameterPicker } from '../common/ParameterPicker';
import {
  PackSelector,
  packColour,
  rowsByPack,
  shownPacks,
  takeRows,
  usePacks,
} from '../common/packs';
import type { Parameter } from '../common/params';
import { isNumericKind, useParameters } from '../common/params';
import { numericSeries, resolutionLabel, typicalStep } from '../common/series';
import {
  NO_DATASET,
  setSelection,
  useContext,
  useCursor,
  useElementSize,
  useWindow,
} from '../common/view';
import { buildPackAligned } from '../plot/TimeSeries';
import type { PanelDefinition, PanelProps } from '../registry';

interface TrackSettings {
  params: string[];
  packs: string[] | null;
}
const NONE: Partial<TrackSettings> = {};
const AXIS = 56;
const PAD_RIGHT = 10;

function Track({
  panelId,
  contextId,
  name,
  param,
  data,
  packs,
  shown,
  last,
}: {
  panelId: string;
  contextId: string;
  name: string;
  param: Parameter | undefined;
  data: ContextData;
  packs: string[];
  shown: string[];
  last: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useElementSize(box);
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const cursor = useCursor(contextId);
  const theme = useStore((s) => s.prefs.theme);
  const tz = useStore((s) => s.prefs.timeZone);
  const live = useRef({ cursor, selection: ctx?.selection ?? null });
  useEffect(() => {
    live.current = { cursor, selection: ctx?.selection ?? null };
  });

  const built = useMemo(() => {
    const all = data.result?.columns;
    if (!all) return null;
    const groups: { time: Float64Array; cols: Float64Array[] }[] = [];
    const drawn: string[] = [];
    for (const [pack, idx] of rowsByPack(all)) {
      if (pack && !shown.includes(pack)) continue;
      const cols = takeRows(all, idx);
      const s = numericSeries(cols, name);
      if (!s) continue;
      groups.push({ time: cols.time, cols: [s.value] });
      drawn.push(pack);
    }
    if (groups.length === 0) return null;
    const step = data.collection === 'observations' ? undefined : data.bucketSeconds;
    return { aligned: buildPackAligned(groups, 1.5, step), drawn };
  }, [data.result, data.collection, data.bucketSeconds, name, shown]);

  const w0 = window?.[0] ?? 0;
  const w1 = window?.[1] ?? 1;
  useEffect(() => {
    const el = box.current;
    if (!el || !built || size.width < 80 || size.height < 30) return;
    const fg = themeColour('--fg', theme === 'dark' ? '#e6e9ee' : '#1b1f24');
    const grid = themeColour('--grid', theme === 'dark' ? '#2c323b' : '#dde1e7');
    const opts: uPlot.Options = {
      width: size.width,
      height: size.height,
      padding: [6, PAD_RIGHT, 0, 0],
      series: [
        {},
        ...built.drawn.map((pack) => ({
          label: pack || name,
          stroke: packColour(packs, pack),
          width: 1.5,
          spanGaps: false,
          points: { show: false },
        })),
      ],
      legend: { show: false },
      cursor: { drag: { x: true, y: false, setScale: false }, sync: { key: panelId } },
      scales: { x: { time: false, range: () => [w0, w1] } },
      axes: [
        {
          show: last,
          stroke: fg,
          grid: { stroke: grid },
          ticks: { stroke: grid },
          values: (_u, vals) => vals.map((v) => formatTime(v, tz).slice(11, 19)),
          size: 28,
        },
        { stroke: fg, grid: { stroke: grid }, ticks: { stroke: grid }, size: AXIS },
      ],
      hooks: {
        setSelect: [
          (u) => {
            if (u.select.width < 3) return;
            setSelection(contextId, {
              time: [
                u.posToVal(u.select.left, 'x'),
                u.posToVal(u.select.left + u.select.width, 'x'),
              ],
              area: live.current.selection?.area ?? null,
              source: panelId,
            });
            u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
          },
        ],
        draw: [
          (u) => {
            const g = u.ctx;
            const { cursor: cur, selection } = live.current;
            const x = (t: number) => u.valToPos(t, 'x', true);
            g.save();
            if (selection?.time) {
              g.fillStyle = 'rgba(128,160,255,0.15)';
              g.fillRect(
                x(selection.time[0]),
                u.bbox.top,
                x(selection.time[1]) - x(selection.time[0]),
                u.bbox.height,
              );
            }
            if (cur.time !== null) {
              g.strokeStyle = '#ff5555';
              g.lineWidth = 1.5 * devicePixelRatio;
              g.beginPath();
              g.moveTo(x(cur.time), u.bbox.top);
              g.lineTo(x(cur.time), u.bbox.top + u.bbox.height);
              g.stroke();
            }
            g.restore();
          },
        ],
      },
    };
    plot.current?.destroy();
    plot.current = new uPlot(opts, built.aligned as uPlot.AlignedData, el);
    return () => {
      plot.current?.destroy();
      plot.current = null;
    };
  }, [built, size.width, size.height, theme, tz, w0, w1, last, name, packs, panelId, contextId]);

  useEffect(() => {
    plot.current?.redraw(false, false);
  }, [cursor.time, ctx?.selection]);

  return (
    <div className="track grow">
      <div className="track-head">
        <b>{param?.title ?? name}</b>
        <span className="muted">{param?.unit}</span>
      </div>
      <div className="track-body" ref={box} data-testid={`track-${name}`} />
    </div>
  );
}

/** A thin lane drawn on the tracks' time axis: bars from start to end times. */
function Lane({
  title,
  hint,
  window,
  bars,
}: {
  title: string;
  hint: string;
  window: [number, number];
  bars: { from: number; to: number; colour: string }[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useElementSize(box);
  useEffect(() => {
    const c = canvas.current;
    if (!c || size.width < 80) return;
    const dpr = devicePixelRatio;
    c.width = size.width * dpr;
    c.height = size.height * dpr;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    const left = AXIS * dpr;
    const width = c.width - left - PAD_RIGHT * dpr;
    const x = (t: number) => left + ((t - window[0]) / (window[1] - window[0])) * width;
    for (const b of bars) {
      const a = Math.max(left, x(b.from));
      const e = Math.min(left + width, Math.max(x(b.to), a + 2 * dpr));
      if (e <= a) continue;
      g.fillStyle = b.colour;
      g.fillRect(a, 3 * dpr, e - a, c.height - 6 * dpr);
    }
  }, [bars, window, size.width, size.height]);
  return (
    <div className="track lane-row" title={hint}>
      <div className="track-head muted">{title}</div>
      <div className="track-body" ref={box}>
        <canvas className="lane" ref={canvas} />
      </div>
    </div>
  );
}

function TracksPanel({ panelId, contextId }: PanelProps) {
  const saved = useStore((s) =>
    panelSetting<Partial<TrackSettings>>(s.view, panelId, 'tracks', NONE),
  );
  const settings: TrackSettings = { params: [], packs: null, ...saved };
  const set = (patch: Partial<TrackSettings>) =>
    setPanelSetting(panelId, 'tracks', { ...settings, ...patch });
  const params = useParameters(contextId);
  const numeric = params.filter((p) => isNumericKind(p.kind));
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const data = useContextData(panelId, contextId, settings.params);
  const packs = usePacks(contextId);
  const shown = shownPacks(packs, settings.packs);
  const annotations = useDatasetAnnotations(ctx?.dataset ?? null, ctx?.variant ?? null);
  const filtered = useStore((s) =>
    s.view.filters.some((f) => f.context === contextId && f.enabled),
  );
  const root = useRef<HTMLDivElement>(null);
  usePanelExport(panelId, () => root.current?.querySelector('.u-wrap canvas') ?? null);

  const kept = useMemo(() => {
    const time = data?.result?.columns.time;
    if (!time || time.length === 0) return [];
    const step =
      data.collection === 'observations' ? typicalStep(time) : (data.bucketSeconds ?? 10);
    return contiguousRuns(time, step).map(([a, b]) => ({
      from: time[a]!,
      to: time[b - 1]! + step,
      colour: '#3fb95099',
    }));
  }, [data]);
  const notes = useMemo(
    () =>
      annotations.flatMap((a) => {
        const t = annotationTimes(a);
        return t
          ? [
              {
                from: t[0],
                to: t[1],
                colour: a.properties.source === 'model' ? '#CC79A7' : '#56B4E9',
              },
            ]
          : [];
      }),
    [annotations],
  );

  return (
    <div className="tracks-panel" ref={root}>
      <div className="panel-toolbar" data-tour="tracks-toolbar">
        <ParameterPicker
          label="Tracks"
          parameters={numeric}
          multiple
          value={settings.params}
          onChange={(v) => set({ params: v })}
          testId="tracks-params"
        />
        <PackSelector packs={packs} value={shown} onChange={(v) => set({ packs: v })} />
      </div>
      <div className="plot-status muted small">
        {data ? resolutionLabel(data.collection, data.bucketSeconds) : ''}
        {data?.loading ? ' · loading…' : ''}
        {data?.error ? ` · ${data.error}` : ''}
      </div>
      {!ctx?.dataset || !contextId || !window ? (
        <p className="empty-state" data-tour="tracks-stack">
          {NO_DATASET}
        </p>
      ) : settings.params.length === 0 ? (
        <p className="empty-state" data-tour="tracks-stack">
          Choose parameters in ⚙ Settings. Each becomes a track on one shared time axis.
        </p>
      ) : (
        <div className="track-stack" data-tour="tracks-stack">
          <Lane
            title={filtered ? 'kept by filters' : 'data present'}
            hint="Green where rows are present after this context's filters; blank where they were excluded or there is no data."
            window={window}
            bars={kept}
          />
          <Lane
            title="annotations"
            hint="Model annotations in pink, your own in blue."
            window={window}
            bars={notes}
          />
          {data &&
            settings.params.map((name, i) => (
              <Track
                key={name}
                panelId={panelId}
                contextId={contextId}
                name={name}
                param={params.find((p) => p.name === name)}
                data={data}
                packs={packs}
                shown={shown}
                last={i === settings.params.length - 1}
              />
            ))}
        </div>
      )}
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'tracks',
  icon: 'M1.5 4h13M1.5 8h13M1.5 12h13M5 2.5v11',
  title: 'Track stack',
  description: 'Several parameters stacked on one time axis, with filter and annotation lanes',
  component: TracksPanel,
  usesContext: true,
  experimental: true,
  tour: [
    {
      target: 'tracks-stack',
      title: 'One time axis',
      body: 'Each parameter is a track. All tracks share the time axis and the cursor, so a feature lines up down the screen. The thin lanes show where filters kept data and where annotations are.',
    },
    {
      target: 'panel-context',
      title: 'Context',
      body: 'The coloured frame shows which context this panel follows. Line colour is free for sensor packs.',
    },
  ],
};
