/**
 * Time-series plot on uPlot (vendored). Lines break at gaps and excluded data, never
 * bridging them (FR-32); overview levels show the min–max envelope as error bars; the
 * y-axis range is kept across resolution changes until "Fit y" (FR-31). Dragging selects
 * a time range for the context (linked selection, FR-35).
 */
import { useEffect, useMemo, useRef } from 'react';
import uPlot from '../../vendor/uplot/uPlot.esm.js';
import '../../vendor/uplot/uPlot.min.css';
import type { ContextData } from '../../data/dataLayer';
import { usePanelExport } from '../../shell/png';
import { useStore } from '../../state/store';
import { formatTime } from '../../util/format';
import { annotationTimes, useDatasetAnnotations } from '../common/annotations';
import { categorical, extent } from '../common/colour';
import { themeColour } from '../common/canvas';
import type { Parameter } from '../common/params';
import { label } from '../common/params';
import { numericSeries, typicalStep } from '../common/series';
import { setSelection, useContext, useCursor, useElementSize } from '../common/view';
import type { PlotSettings } from './settings';

type Row = (number | null)[];

/** Align series on time, inserting a null row at every gap so lines break (FR-32). */
export function buildAligned(
  time: Float64Array,
  cols: Float64Array[],
  gapFactor = 1.5,
  stepOverride?: number,
): Row[] {
  const step = stepOverride ?? typicalStep(time);
  const out: Row[] = [[], ...cols.map(() => [] as Row)];
  for (let i = 0; i < time.length; i++) {
    if (i > 0 && time[i]! - time[i - 1]! > step * gapFactor) {
      out[0]!.push((time[i - 1]! + time[i]!) / 2);
      for (let c = 0; c < cols.length; c++) out[c + 1]!.push(null);
    }
    out[0]!.push(time[i]!);
    for (let c = 0; c < cols.length; c++) {
      const v = cols[c]![i]!;
      out[c + 1]!.push(Number.isFinite(v) ? v : null);
    }
  }
  return out;
}

export function TimeSeries({
  panelId,
  contextId,
  data,
  settings,
  params,
  onYRange,
}: {
  panelId: string;
  contextId: string;
  data: ContextData;
  settings: PlotSettings;
  params: Parameter[];
  onYRange: (r: [number, number]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const size = useElementSize(box);
  const ctx = useContext(contextId);
  const cursor = useCursor(contextId);
  const theme = useStore((s) => s.prefs.theme);
  const tz = useStore((s) => s.prefs.timeZone);
  const annotations = useDatasetAnnotations(ctx?.dataset ?? null, ctx?.variant ?? null);
  const live = useRef({ cursor, selection: ctx?.selection ?? null, annotations, theme });
  useEffect(() => {
    live.current = { cursor, selection: ctx?.selection ?? null, annotations, theme };
  });

  const built = useMemo(() => {
    const cols = data.result?.columns;
    if (!cols) return null;
    const series = settings.y.map((y) => numericSeries(cols, y));
    const arrays: Float64Array[] = [];
    const meta: { name: string; role: 'value' | 'lo' | 'hi'; index: number }[] = [];
    series.forEach((s, i) => {
      if (!s) return;
      arrays.push(s.value);
      meta.push({ name: settings.y[i]!, role: 'value', index: i });
      if (settings.errorBars && s.lo && s.hi) {
        arrays.push(s.hi, s.lo);
        meta.push(
          { name: settings.y[i]!, role: 'hi', index: i },
          { name: settings.y[i]!, role: 'lo', index: i },
        );
      }
    });
    const step = data.collection === 'observations' ? undefined : data.bucketSeconds;
    const aligned = buildAligned(cols.time, arrays, 1.5, step);
    let lo = Infinity;
    let hi = -Infinity;
    for (const a of arrays) {
      const e = extent(a);
      if (e) {
        lo = Math.min(lo, e[0]);
        hi = Math.max(hi, e[1]);
      }
    }
    return { aligned, meta, auto: lo <= hi ? ([lo, hi] as [number, number]) : null };
  }, [data.result, settings.y, settings.errorBars, data.collection, data.bucketSeconds]);

  // Keep the y range across resolution changes (FR-31): set it once per parameter set.
  useEffect(() => {
    if (built?.auto && !settings.yRange) onYRange(built.auto);
  }, [built, settings.yRange, onYRange]);

  const yRange = settings.yRange ?? built?.auto ?? null;

  useEffect(() => {
    const el = box.current;
    if (!el || !built || size.width < 50 || size.height < 50) return;
    const fg = themeColour('--fg', theme === 'dark' ? '#e6e9ee' : '#1b1f24');
    const grid = themeColour('--grid', theme === 'dark' ? '#2c323b' : '#dde1e7');
    const series: uPlot.Series[] = [
      { label: 'Time', value: (_u, v) => (v == null ? '' : formatTime(v, tz)) },
    ];
    const bands: uPlot.Band[] = [];
    built.meta.forEach((m, k) => {
      const colour = categorical(m.index);
      const p = params.find((x) => x.name === m.name);
      if (m.role === 'value')
        series.push({
          label: label(p, m.name),
          stroke: colour,
          width: 1.5,
          spanGaps: false,
          points: { show: false },
        });
      else
        series.push({
          label: `${p?.title ?? m.name} ${m.role === 'hi' ? 'max' : 'min'}`,
          stroke: 'transparent',
          width: 0,
          spanGaps: false,
          points: { show: false },
        });
      if (m.role === 'lo')
        bands.push({ series: [k, k + 1] as [number, number], fill: `${colour}33` });
    });
    const opts: uPlot.Options = {
      width: size.width,
      height: Math.max(60, size.height - 34),
      series,
      bands,
      legend: { show: true, live: true },
      cursor: { drag: { x: true, y: false, setScale: false } },
      scales: {
        x: { time: false },
        y: {
          range: () =>
            yRange
              ? [
                  yRange[0] - (yRange[1] - yRange[0]) * 0.05 || yRange[0] - 1,
                  yRange[1] + (yRange[1] - yRange[0]) * 0.05 || yRange[1] + 1,
                ]
              : [0, 1],
        },
      },
      axes: [
        {
          stroke: fg,
          grid: { stroke: grid },
          ticks: { stroke: grid },
          values: (_u, vals) => vals.map((v) => formatTime(v, tz).slice(11, 19)),
          size: 36,
        },
        { stroke: fg, grid: { stroke: grid }, ticks: { stroke: grid }, size: 56 },
      ],
      hooks: {
        setSelect: [
          (u) => {
            if (u.select.width < 3) return;
            const a = u.posToVal(u.select.left, 'x');
            const b = u.posToVal(u.select.left + u.select.width, 'x');
            setSelection(contextId, {
              time: [a, b],
              area: live.current.selection?.area ?? null,
              source: panelId,
            });
            u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
          },
        ],
        draw: [
          (u) => {
            const g = u.ctx;
            const { cursor: cur, selection, annotations: anns } = live.current;
            const top = u.bbox.top;
            const h = u.bbox.height;
            const x = (t: number) => u.valToPos(t, 'x', true);
            g.save();
            // Annotations: thin bars along the top.
            for (const a of anns) {
              const t = annotationTimes(a);
              if (!t) continue;
              const x0 = x(t[0]);
              const x1 = Math.max(x(t[1]), x0 + 2);
              g.fillStyle = a.properties.source === 'model' ? '#CC79A7aa' : '#56B4E9aa';
              g.fillRect(x0, top, x1 - x0, 6 * devicePixelRatio);
            }
            if (selection?.time) {
              g.fillStyle = 'rgba(128,160,255,0.15)';
              g.fillRect(x(selection.time[0]), top, x(selection.time[1]) - x(selection.time[0]), h);
            }
            if (cur.time !== null) {
              const cx = x(cur.time);
              if (cur.upTo) {
                // Hide data after the cursor (FR-42).
                g.fillStyle = live.current.theme === 'dark' ? '#14171c' : '#ffffff';
                g.fillRect(cx + 1, top, u.bbox.left + u.bbox.width - cx, h);
              }
              g.strokeStyle = '#ff5555';
              g.lineWidth = 1.5 * devicePixelRatio;
              g.beginPath();
              g.moveTo(cx, top);
              g.lineTo(cx, top + h);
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
  }, [built, size.width, size.height, theme, tz, yRange, params, contextId, panelId]);

  // Cheap redraws for the cursor, the selection and annotations.
  useEffect(() => {
    plot.current?.redraw(false, false);
  }, [cursor.time, cursor.upTo, ctx?.selection, annotations]);

  usePanelExport(panelId, () => box.current?.querySelector('canvas') ?? null);

  return (
    <div
      className="plot-canvas"
      ref={box}
      data-tour="plot-canvas"
      data-testid={`timeseries-${panelId}`}
    />
  );
}
