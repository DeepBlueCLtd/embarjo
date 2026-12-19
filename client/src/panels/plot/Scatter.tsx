/**
 * Scatter plot drawn as a raster on a canvas, so 200 000 points stay responsive. Colour
 * by a third parameter (viridis) or by k-means cluster (FR-35, FR-43). A lasso selects
 * points; their time extent becomes the context's selection (linked, FR-35).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ContextData } from '../../data/dataLayer';
import { usePanelExport } from '../../shell/png';
import { useStore } from '../../state/store';
import { insidePolygon, niceTicks, sizeCanvas, themeColour, tickLabel } from '../common/canvas';
import { categorical, extent, viridis } from '../common/colour';
import type { Clusters } from '../common/enrich';
import { enrich } from '../common/enrichClient';
import type { Parameter } from '../common/params';
import { label } from '../common/params';
import { keepPacks, packColour } from '../common/packs';
import { numericSeries } from '../common/series';
import { setSelection, useContext, useCursor, useElementSize } from '../common/view';
import type { PlotSettings } from './settings';

const M = { l: 60, r: 16, t: 12, b: 40 };

export function Scatter({
  panelId,
  contextId,
  data,
  settings,
  params,
  packs,
  shown,
  onSettings,
}: {
  panelId: string;
  contextId: string;
  data: ContextData;
  settings: PlotSettings;
  params: Parameter[];
  /** Every pack of the dataset, in id order, and the ones to draw. */
  packs: string[];
  shown: string[];
  onSettings: (p: Partial<PlotSettings>, undoable?: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useElementSize(box);
  const theme = useStore((s) => s.prefs.theme);
  const cursor = useCursor(contextId);
  const ctx = useContext(contextId);
  const [lasso, setLasso] = useState<[number, number][] | null>(null);
  const [picked, setPicked] = useState<Uint8Array | null>(null);
  const [clusters, setClusters] = useState<Clusters | null>(null);
  const yName = settings.y[0] ?? null;
  const result = data.result?.columns ?? null;
  const cols = useMemo(() => (result ? keepPacks(result, shown) : null), [result, shown]);
  // Colour by pack is the default when several packs are drawn (FR-35).
  const packOf =
    settings.colourBy === 'none' && shown.length > 1 ? (cols?.text.pack ?? null) : null;
  const xs = cols && settings.x ? (numericSeries(cols, settings.x)?.value ?? null) : null;
  const ys = cols && yName ? (numericSeries(cols, yName)?.value ?? null) : null;
  const zs =
    cols && settings.z && settings.colourBy === 'z'
      ? (numericSeries(cols, settings.z)?.value ?? null)
      : null;
  const ex = useMemo(() => (xs ? extent(xs) : null), [xs]);
  const ey = useMemo(() => (ys ? extent(ys) : null), [ys]);
  const ez = useMemo(() => (zs ? extent(zs) : null), [zs]);

  // k-means on the visible x and y (FR-43): settings saved, results not.
  useEffect(() => {
    setPicked(null);
    if (settings.colourBy !== 'cluster' || !xs || !ys) return setClusters(null);
    let cancelled = false;
    enrich('kmeans', [xs, ys], settings.k, settings.centroids).then(
      (c) => {
        if (cancelled) return;
        setClusters(c);
        if (!settings.centroids || settings.centroids.length !== settings.k)
          onSettings({ centroids: c.initial }, false);
      },
      (e: Error) => useStore.getState().notify('error', `k-means failed: ${e.message}`),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.colourBy, settings.k, settings.centroids, xs, ys]);

  const toPx = (w: number, h: number) => {
    const [x0, x1] = ex!;
    const [y0, y1] = ey!;
    const pw = w - M.l - M.r;
    const ph = h - M.t - M.b;
    return {
      px: (v: number) => M.l + ((v - x0) / (x1 - x0 || 1)) * pw,
      py: (v: number) => M.t + ph - ((v - y0) / (y1 - y0 || 1)) * ph,
    };
  };

  useEffect(() => {
    const c = canvas.current;
    if (!c || size.width < 50 || size.height < 50) return;
    const g = sizeCanvas(c, size.width, size.height);
    const fg = themeColour('--fg', theme === 'dark' ? '#e6e9ee' : '#1b1f24');
    const grid = themeColour('--grid', theme === 'dark' ? '#2c323b' : '#dde1e7');
    g.fillStyle = theme === 'dark' ? '#14171c' : '#ffffff';
    g.fillRect(0, 0, size.width, size.height);
    if (!xs || !ys || !ex || !ey || !cols) return;
    const { px, py } = toPx(size.width, size.height);
    g.font = '11px system-ui, sans-serif';
    g.strokeStyle = grid;
    g.fillStyle = fg;
    for (const t of niceTicks(ex[0], ex[1])) {
      const x = px(t);
      g.beginPath();
      g.moveTo(x, M.t);
      g.lineTo(x, size.height - M.b);
      g.stroke();
      g.fillText(tickLabel(t), x - 12, size.height - M.b + 14);
    }
    for (const t of niceTicks(ey[0], ey[1])) {
      const y = py(t);
      g.beginPath();
      g.moveTo(M.l, y);
      g.lineTo(size.width - M.r, y);
      g.stroke();
      g.fillText(tickLabel(t), 4, y + 4);
    }
    const px2 = params.find((p) => p.name === settings.x);
    const py2 = params.find((p) => p.name === yName);
    g.fillText(label(px2, settings.x ?? ''), M.l, size.height - 8);
    g.fillText(label(py2, yName ?? ''), M.l + 4, M.t + 10);
    const time = cols.time;
    const upTo = cursor.upTo && cursor.time !== null ? cursor.time : Infinity;
    let nearest = -1;
    if (cursor.time !== null) {
      let best = Infinity;
      for (let i = 0; i < time.length; i++) {
        const d = Math.abs(time[i]! - cursor.time);
        if (d < best) {
          best = d;
          nearest = i;
        }
      }
    }
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || time[i]! > upTo) continue;
      let colour = packOf ? packColour(packs, packOf[i] ?? '') : categorical(0);
      if (zs && ez) colour = viridis((zs[i]! - ez[0]) / (ez[1] - ez[0] || 1));
      else if (clusters)
        colour = clusters.labels[i]! < 0 ? '#888888' : categorical(clusters.labels[i]!);
      if (picked && !picked[i]) colour = '#88888855';
      g.fillStyle = colour;
      g.fillRect(px(x) - 1, py(y) - 1, 2.5, 2.5);
    }
    if (nearest >= 0 && Number.isFinite(xs[nearest]!) && Number.isFinite(ys[nearest]!)) {
      g.strokeStyle = '#ff5555';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(px(xs[nearest]!), py(ys[nearest]!), 6, 0, Math.PI * 2);
      g.stroke();
    }
    if (lasso && lasso.length > 1) {
      g.strokeStyle = fg;
      g.setLineDash([4, 3]);
      g.beginPath();
      lasso.forEach(([lx, ly], i) => (i ? g.lineTo(lx, ly) : g.moveTo(lx, ly)));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    size,
    theme,
    xs,
    ys,
    zs,
    ex,
    ey,
    ez,
    clusters,
    cursor.time,
    cursor.upTo,
    lasso,
    picked,
    params,
    packOf,
  ]);

  const finishLasso = (poly: [number, number][]) => {
    if (!xs || !ys || !ex || !ey || !cols || poly.length < 3) return setLasso(null);
    const { px, py } = toPx(size.width, size.height);
    const mask = new Uint8Array(xs.length);
    let lo = Infinity;
    let hi = -Infinity;
    let n = 0;
    for (let i = 0; i < xs.length; i++) {
      if (!Number.isFinite(xs[i]!) || !Number.isFinite(ys[i]!)) continue;
      if (insidePolygon(px(xs[i]!), py(ys[i]!), poly)) {
        mask[i] = 1;
        n++;
        lo = Math.min(lo, cols.time[i]!);
        hi = Math.max(hi, cols.time[i]!);
      }
    }
    setPicked(n ? mask : null);
    setLasso(null);
    if (n)
      setSelection(contextId, {
        time: [lo, hi],
        area: ctx?.selection?.area ?? null,
        source: panelId,
      });
  };

  usePanelExport(panelId, () => canvas.current);

  return (
    <div
      className="plot-canvas scatter"
      ref={box}
      data-tour="plot-canvas"
      data-testid={`scatter-${panelId}`}
    >
      <canvas
        ref={canvas}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
          setLasso([[e.clientX - r.left, e.clientY - r.top]]);
        }}
        onPointerMove={(e) => {
          if (!lasso) return;
          const r = e.currentTarget.getBoundingClientRect();
          setLasso([...lasso, [e.clientX - r.left, e.clientY - r.top]]);
        }}
        onPointerUp={() => lasso && finishLasso(lasso)}
        onDoubleClick={() => setPicked(null)}
        aria-label="Scatter plot; drag to lasso points, double-click to clear"
      />
      {picked && (
        <div className="plot-note">
          {picked.reduce((a, b) => a + b, 0).toLocaleString()} points lassoed · double-click to
          clear
        </div>
      )}
      {zs && ez && (
        <div className="colour-bar" title={settings.z ?? ''}>
          <span>{tickLabel(ez[0])}</span>
          <span className="ramp" />
          <span>{tickLabel(ez[1])}</span>
        </div>
      )}
      {clusters && (
        <div className="plot-note right">
          k-means k={settings.k}
          {clusters.n < clusters.total - clusters.excluded
            ? ` · ${clusters.n.toLocaleString()} of ${(clusters.total - clusters.excluded).toLocaleString()} points`
            : ''}
          {clusters.excluded
            ? ` · ${clusters.excluded.toLocaleString()} rows with missing values excluded`
            : ''}
        </div>
      )}
    </div>
  );
}
