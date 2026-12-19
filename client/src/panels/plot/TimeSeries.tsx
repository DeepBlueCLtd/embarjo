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
import { packColour, rowsByPack, takeRows } from '../common/packs';
import { numericSeries, typicalStep } from '../common/series';
import { setSelection, useContext, useCursor, useElementSize } from '../common/view';
import type { PlotSettings } from './settings';

type Row = (number | null | undefined)[];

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

/**
 * Several packs on one time axis (FR-35, decision record 0007). Each group is one pack's
 * rows; its gaps break its own lines only. Where a group has no reading at a time on the
 * shared axis its value is undefined, which the plot skips without breaking the line.
 */
export function buildPackAligned(
  groups: { time: Float64Array; cols: Float64Array[] }[],
  gapFactor = 1.5,
  stepOverride?: number,
): Row[] {
  if (groups.length === 1)
    return buildAligned(groups[0]!.time, groups[0]!.cols, gapFactor, stepOverride);
  const own = groups.map((g) => buildAligned(g.time, g.cols, gapFactor, stepOverride));
  const x = [...new Set(own.flatMap((a) => a[0] as number[]))].sort((a, b) => a - b);
  const at = new Map(x.map((t, i) => [t, i]));
  const out: Row[] = [x];
  for (const a of own) {
    const pos = (a[0] as number[]).map((t) => at.get(t)!);
    for (let c = 1; c < a.length; c++) {
      const row: Row = new Array<number | null | undefined>(x.length).fill(undefined);
      pos.forEach((p, k) => (row[p] = a[c]![k]));
      out.push(row);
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
  packs,
  shown,
  onYRange,
}: {
  panelId: string;
  contextId: string;
  data: ContextData;
  settings: PlotSettings;
  params: Parameter[];
  /** Every pack of the dataset, in id order, and the ones to draw. */
  packs: string[];
  shown: string[];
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
    const all = data.result?.columns;
    if (!all) return null;
    const arrays: Float64Array[] = [];
    const meta: { name: string; role: 'value' | 'lo' | 'hi'; index: number; pack: string }[] = [];
    const groups: { time: Float64Array; cols: Float64Array[] }[] = [];
    for (const [pack, idx] of rowsByPack(all)) {
      if (pack && !shown.includes(pack)) continue;
      const cols = takeRows(all, idx);
      const group: Float64Array[] = [];
      settings.y.forEach((y, i) => {
        const s = numericSeries(cols, y);
        if (!s) return;
        group.push(s.value);
        meta.push({ name: y, role: 'value', index: i, pack });
        if (settings.errorBars && s.lo && s.hi) {
          group.push(s.hi, s.lo);
          meta.push(
            { name: y, role: 'hi', index: i, pack },
            { name: y, role: 'lo', index: i, pack },
          );
        }
      });
      arrays.push(...group);
      groups.push({ time: cols.time, cols: group });
    }
    const step = data.collection === 'observations' ? undefined : data.bucketSeconds;
    const aligned = buildPackAligned(groups, 1.5, step);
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
  }, [data.result, settings.y, settings.errorBars, data.collection, data.bucketSeconds, shown]);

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
    // Colour by pack when several packs are drawn (FR-35); parameters then differ by dash.
    const byPack = shown.length > 1;
    built.meta.forEach((m, k) => {
      const colour = byPack ? packColour(packs, m.pack) : categorical(m.index);
      const p = params.find((x) => x.name === m.name);
      if (m.role === 'value')
        series.push({
          label: byPack ? `${label(p, m.name)} · ${m.pack}` : label(p, m.name),
          stroke: colour,
          ...(byPack && m.index > 0 ? { dash: [6 * m.index, 3] } : {}),
          width: 1.5,
          spanGaps: false,
          points: { show: false },
        });
      else
        series.push({
          label: `${p?.title ?? m.name}${byPack ? ` · ${m.pack}` : ''} ${m.role === 'hi' ? 'max' : 'min'}`,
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
  }, [built, size.width, size.height, theme, tz, yRange, params, contextId, panelId, packs, shown]);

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
