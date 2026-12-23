/**
 * Timeline panel (FR-31, FR-35, FR-42): everything plotted against time. Each parameter
 * is a lane with its own y-axis, stacked on one shared time axis with one cursor, plus
 * two thin lanes: where the context's filters kept data, and the annotations. Lines
 * break at gaps and excluded data (FR-32); overview levels show the min–max envelope;
 * each lane's y-axis range is kept across resolution changes until "Fit y" (FR-31).
 * Dragging selects a time range for the context.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import uPlot from '../../vendor/uplot/uPlot.esm.js';
import '../../vendor/uplot/uPlot.min.css';
import type { ContextData } from '../../data/dataLayer';
import { contiguousRuns, useContextData } from '../../data/dataLayer';
import { usePanelExport } from '../../shell/png';
import { setPanelSetting, useStore } from '../../state/store';
import { formatNumber, formatTime } from '../../util/format';
import { annotationTimes, useDatasetAnnotations } from '../common/annotations';
import { buildPackAligned } from '../common/aligned';
import { themeColour, tickLabel } from '../common/canvas';
import { extent } from '../common/colour';
import { DataStatus } from '../common/DataStatus';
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
import { isNumericKind, label, useParameters } from '../common/params';
import { numericSeries, typicalStep } from '../common/series';
import {
  NO_DATASET,
  setSelection,
  useContext,
  useCursor,
  useElementSize,
  useWindow,
} from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';
import type { ZStop } from './zcolour';
import { zStops } from './zcolour';

export interface TimelineSettings {
  /** One lane per parameter, top to bottom. */
  params: string[];
  /** Sensor packs shown; null shows every pack. */
  packs: string[] | null;
  /** Show the min–max envelope of each overview bucket. */
  errorBars: boolean;
  /** Kept y-axis range of each lane, by parameter (FR-31); absent means fit to the data. */
  yRanges: Record<string, [number, number]>;
  /** Line colour: by sensor pack, or by the value of the Z parameter in every lane. */
  colourBy: 'pack' | 'z';
  z: string | null;
}
const DEFAULTS: TimelineSettings = {
  params: [],
  packs: null,
  errorBars: true,
  yRanges: {},
  colourBy: 'pack',
  z: null,
};
/** Packs keep apart by line style when colour shows Z. */
const packDash = (k: number) => (k > 0 ? { dash: [6 * k, 3] } : {});

/**
 * A panel's Timeline settings. A view saved before the Timeline existed holds them as a
 * track stack's, or as a plot in its former time-series mode; both read as a Timeline.
 */
export function timelineSettings(saved: Record<string, unknown> | undefined): TimelineSettings {
  const own = (saved?.timeline ?? saved?.tracks) as Partial<TimelineSettings> | undefined;
  if (own) return { ...DEFAULTS, ...own };
  const plot = saved?.plot as
    { y?: string[]; packs?: string[] | null; errorBars?: boolean } | undefined;
  return {
    ...DEFAULTS,
    params: plot?.y ?? [],
    packs: plot?.packs ?? null,
    errorBars: plot?.errorBars ?? true,
  };
}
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
  errorBars,
  yRange,
  onYRange,
  z,
}: {
  panelId: string;
  contextId: string;
  name: string;
  param: Parameter | undefined;
  data: ContextData;
  packs: string[];
  shown: string[];
  last: boolean;
  errorBars: boolean;
  yRange: [number, number] | null;
  onYRange: (name: string, r: [number, number]) => void;
  /** The Z parameter and its range over the whole panel, when lines are coloured by it. */
  z: { name: string; range: [number, number] } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useElementSize(box);
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const cursor = useCursor(contextId);
  const theme = useStore((s) => s.prefs.theme);
  const tz = useStore((s) => s.prefs.timeZone);
  const readout = useRef<HTMLSpanElement>(null);
  const live = useRef({ cursor, selection: ctx?.selection ?? null, theme });
  useEffect(() => {
    live.current = { cursor, selection: ctx?.selection ?? null, theme };
  });

  const built = useMemo(() => {
    const all = data.result?.columns;
    if (!all) return null;
    const groups: { time: Float64Array; cols: Float64Array[] }[] = [];
    // One entry per drawn series: a pack's values, then its envelope where shown.
    const meta: { pack: string; role: 'value' | 'hi' | 'lo'; stops: ZStop[] | null }[] = [];
    let lo = Infinity;
    let hi = -Infinity;
    for (const [pack, idx] of rowsByPack(all)) {
      if (pack && !shown.includes(pack)) continue;
      const cols = takeRows(all, idx);
      const s = numericSeries(cols, name);
      if (!s) continue;
      const group = [s.value];
      const zs = z ? numericSeries(cols, z.name)?.value : null;
      meta.push({ pack, role: 'value', stops: z && zs ? zStops(cols.time, zs, z.range) : null });
      if (errorBars && s.lo && s.hi) {
        group.push(s.hi, s.lo);
        meta.push({ pack, role: 'hi', stops: null }, { pack, role: 'lo', stops: null });
      }
      for (const a of group) {
        const e = extent(a);
        if (e) {
          lo = Math.min(lo, e[0]);
          hi = Math.max(hi, e[1]);
        }
      }
      groups.push({ time: cols.time, cols: group });
    }
    if (groups.length === 0) return null;
    const step = data.collection === 'observations' ? undefined : data.bucketSeconds;
    return {
      aligned: buildPackAligned(groups, 1.5, step),
      meta,
      auto: lo <= hi ? ([lo, hi] as [number, number]) : null,
    };
  }, [data.result, data.collection, data.bucketSeconds, name, shown, errorBars, z]);

  // Keep the lane's y range across resolution changes (FR-31): set it once, until Fit y.
  useEffect(() => {
    if (built?.auto && !yRange) onYRange(name, built.auto);
  }, [built, yRange, name, onYRange]);
  const range = yRange ?? built?.auto ?? null;
  const y0 = range?.[0];
  const y1 = range?.[1];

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
        ...built.meta.map((m) =>
          m.role === 'value'
            ? {
                label: m.pack || name,
                // By Z: a gradient along the time axis, one colour stop per reading.
                stroke: m.stops
                  ? (u: uPlot) => {
                      const g = u.ctx.createLinearGradient(
                        u.bbox.left,
                        0,
                        u.bbox.left + u.bbox.width,
                        0,
                      );
                      let any = false;
                      for (const st of m.stops!) {
                        const at = (st.t - w0) / (w1 - w0);
                        if (at < 0 || at > 1) continue;
                        g.addColorStop(at, st.colour);
                        any = true;
                      }
                      return any ? g : '#888888';
                    }
                  : packColour(packs, m.pack),
                ...(m.stops ? packDash(packs.indexOf(m.pack)) : {}),
                width: 1.5,
                spanGaps: false,
                points: { show: false },
              }
            : { stroke: 'transparent', width: 0, spanGaps: false, points: { show: false } },
        ),
      ],
      bands: built.meta.flatMap((m, k) =>
        m.role === 'lo'
          ? [
              {
                series: [k, k + 1] as [number, number],
                fill: z ? '#88888833' : `${packColour(packs, m.pack)}33`,
              },
            ]
          : [],
      ),
      legend: { show: false },
      cursor: { drag: { x: true, y: false, setScale: false }, sync: { key: panelId } },
      scales: {
        x: { time: false, range: () => [w0, w1] },
        y: {
          range: () =>
            y0 !== undefined && y1 !== undefined
              ? [y0 - (y1 - y0) * 0.05 || y0 - 1, y1 + (y1 - y0) * 0.05 || y1 + 1]
              : [0, 1],
        },
      },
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
        // The lane's readout: each pack's value under the pointer, in the pack's colour.
        setCursor: [
          (u) => {
            const el = readout.current;
            if (!el) return;
            const i = u.cursor.idx;
            el.replaceChildren();
            if (i == null) return;
            built.meta.forEach((m, k) => {
              const v = u.data[k + 1]?.[i];
              if (m.role !== 'value' || v == null) return;
              const span = document.createElement('span');
              if (!m.stops) span.style.color = packColour(packs, m.pack);
              else if (packs.length > 1) span.title = m.pack;
              span.textContent = formatNumber(v);
              el.append(span);
            });
          },
        ],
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
              const cx = x(cur.time);
              if (cur.upTo) {
                // Hide data after the cursor (FR-42).
                g.fillStyle = live.current.theme === 'dark' ? '#14171c' : '#ffffff';
                g.fillRect(cx + 1, u.bbox.top, u.bbox.left + u.bbox.width - cx, u.bbox.height);
              }
              g.strokeStyle = '#ff5555';
              g.lineWidth = 1.5 * devicePixelRatio;
              g.beginPath();
              g.moveTo(cx, u.bbox.top);
              g.lineTo(cx, u.bbox.top + u.bbox.height);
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
  }, [
    built,
    size.width,
    size.height,
    theme,
    tz,
    w0,
    w1,
    y0,
    y1,
    last,
    name,
    packs,
    panelId,
    contextId,
    z,
  ]);

  useEffect(() => {
    plot.current?.redraw(false, false);
  }, [cursor.time, cursor.upTo, ctx?.selection]);

  return (
    <div className="track grow">
      <div className="track-head">
        <b>{label(param, name)}</b>
        <span className="track-readout" ref={readout} />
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

function TimelinePanel({ panelId, contextId }: PanelProps) {
  const saved = useStore((s) => s.view.panelSettings[panelId]);
  const settings = useMemo(() => timelineSettings(saved), [saved]);
  const set = (patch: Partial<TimelineSettings>) =>
    setPanelSetting(panelId, 'timeline', { ...settings, ...patch });
  // Storing a fitted range is not a step the analyst took, so it is not undoable.
  const onYRange = useCallback(
    (name: string, r: [number, number]) => {
      const now = timelineSettings(useStore.getState().view.panelSettings[panelId]);
      setPanelSetting(
        panelId,
        'timeline',
        { ...now, yRanges: { ...now.yRanges, [name]: r } },
        false,
      );
    },
    [panelId],
  );
  const params = useParameters(contextId);
  const numeric = params.filter((p) => isNumericKind(p.kind));
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const zName = settings.colourBy === 'z' ? settings.z : null;
  const needed = useMemo(
    () =>
      zName && !settings.params.includes(zName) ? [...settings.params, zName] : settings.params,
    [settings.params, zName],
  );
  const data = useContextData(panelId, contextId, needed);
  const packs = usePacks(contextId);
  const shown = shownPacks(packs, settings.packs);
  const annotations = useDatasetAnnotations(ctx?.dataset ?? null, ctx?.variant ?? null);
  const filtered = useStore((s) =>
    s.view.filters.some((f) => f.context === contextId && f.enabled),
  );
  const root = useRef<HTMLDivElement>(null);
  // Save as PNG (FR-55): every lane, each under its label, stacked as on screen.
  const exportLanes = useCallback(() => {
    const lanes = [...(root.current?.querySelectorAll<HTMLElement>('.track.grow') ?? [])]
      .map((el) => ({
        title: el.querySelector('.track-head b')?.textContent ?? '',
        canvas: el.querySelector<HTMLCanvasElement>('.u-wrap canvas'),
      }))
      .filter((l): l is { title: string; canvas: HTMLCanvasElement } => !!l.canvas);
    if (lanes.length === 0) return null;
    const dpr = devicePixelRatio;
    const head = 18 * dpr;
    const out = document.createElement('canvas');
    out.width = Math.max(...lanes.map((l) => l.canvas.width));
    out.height = lanes.reduce((h, l) => h + head + l.canvas.height, 0);
    const g = out.getContext('2d')!;
    g.fillStyle = useStore.getState().prefs.theme === 'dark' ? '#e6e9ee' : '#1b1f24';
    g.font = `${12 * dpr}px system-ui, sans-serif`;
    let y = 0;
    for (const l of lanes) {
      g.fillText(l.title, 8 * dpr, y + 13 * dpr);
      g.drawImage(l.canvas, 0, y + head);
      y += head + l.canvas.height;
    }
    return out;
  }, []);
  usePanelExport(panelId, exportLanes);

  // One Z scale for every lane: its range over the packs shown.
  const z = useMemo(() => {
    const cols = data?.result?.columns;
    if (!zName || !cols) return null;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [pack, idx] of rowsByPack(cols)) {
      if (pack && !shown.includes(pack)) continue;
      const v = numericSeries(takeRows(cols, idx), zName)?.value;
      const e = v ? extent(v) : null;
      if (e) {
        lo = Math.min(lo, e[0]);
        hi = Math.max(hi, e[1]);
      }
    }
    return lo <= hi ? { name: zName, range: [lo, hi] as [number, number] } : null;
  }, [data?.result, zName, shown]);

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
    <div className="timeline-panel" ref={root}>
      <div className="panel-toolbar" data-tour="timeline-toolbar">
        <ParameterPicker
          label="Lanes"
          parameters={numeric}
          multiple
          value={settings.params}
          onChange={(v) => set({ params: v })}
          testId="timeline-params"
        />
        <label title="Show the min–max envelope of each overview bucket">
          <input
            type="checkbox"
            checked={settings.errorBars}
            onChange={(e) => set({ errorBars: e.target.checked })}
          />{' '}
          Error bars
        </label>
        <select
          value={settings.colourBy}
          onChange={(e) => set({ colourBy: e.target.value as 'pack' | 'z' })}
          aria-label="Colour by"
          data-tour="timeline-colour"
        >
          <option value="pack">{packs.length > 1 ? 'Colour by pack' : 'Single colour'}</option>
          <option value="z">Colour by Z</option>
        </select>
        {settings.colourBy === 'z' && (
          <ParameterPicker
            label="Z"
            parameters={numeric}
            value={settings.z ? [settings.z] : []}
            onChange={(v) => set({ z: v[0] ?? null })}
            testId="timeline-z"
          />
        )}
        <PackSelector packs={packs} value={shown} onChange={(v) => set({ packs: v })} />
        <span className="spacer" />
        {settings.params.length > 0 && (
          <button
            onClick={() => set({ yRanges: {} })}
            title="Fit every lane's y-axis to the data in view"
          >
            Fit y
          </button>
        )}
      </div>
      <DataStatus data={data} tour="timeline-resolution" />
      {!ctx?.dataset || !contextId || !window ? (
        <p className="empty-state" data-tour="timeline-lanes">
          {NO_DATASET}
        </p>
      ) : settings.params.length === 0 ? (
        <p className="empty-state" data-tour="timeline-lanes">
          Choose parameters in ⚙ Settings. Each becomes a lane on one shared time axis.
        </p>
      ) : (
        <div className="track-stack" data-tour="timeline-lanes">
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
                errorBars={settings.errorBars}
                yRange={settings.yRanges[name] ?? null}
                onYRange={onYRange}
                z={z}
              />
            ))}
          {z && (
            <div
              className="colour-bar"
              title={label(
                params.find((p) => p.name === z.name),
                z.name,
              )}
              data-testid="timeline-colour-bar"
            >
              <span>{params.find((p) => p.name === z.name)?.title ?? z.name}</span>
              <span>{tickLabel(z.range[0])}</span>
              <span className="ramp" />
              <span>{tickLabel(z.range[1])}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'timeline',
  icon: 'M1.5 4h13M1.5 8h13M1.5 12h13M5 2.5v11',
  title: 'Timeline',
  description: 'Parameters against time, one lane each on a shared time axis; error bars',
  component: TimelinePanel,
  usesContext: true,
  tour: [
    {
      target: 'timeline-lanes',
      title: 'One time axis',
      body: 'Each parameter is a lane with its own y-axis. All lanes share the time axis and the cursor, so a feature lines up down the screen. Beside each lane is the value under the pointer. The thin lanes show where filters kept data and where annotations are.',
    },
    {
      target: 'param-picker',
      title: 'Lanes',
      body: 'Pick the parameters from a searchable list: measured and derived are grouped apart, recently used first. Derived parameters show their model and version.',
    },
    {
      target: 'pack-selector',
      title: 'Sensor packs',
      body: 'Tick the sensor packs to show. Each pack has its own colour in every lane.',
    },
    {
      target: 'timeline-colour',
      title: 'Colour',
      body: 'Colour the lines by sensor pack, or by the value of a third parameter (Z) in every lane at once, on one scale. Packs then differ by line style.',
    },
    {
      target: 'timeline-resolution',
      title: 'Resolution',
      body: 'The timeline says whether it shows raw rows or an overview level, and shows a warning when a filter ran on summaries and may include extra rows. On overview levels the shaded band is the minimum to maximum of each bucket.',
    },
    {
      target: 'timeline-lanes',
      title: 'Select',
      body: 'Drag across any lane to select a time range. Every panel on the same context shows the selection, and Zoom and Annotate appear on its frame.',
    },
    {
      target: 'panel-context',
      title: 'Context',
      body: 'The coloured frame shows which context this panel follows. Line colour is free for sensor packs.',
    },
  ],
};
