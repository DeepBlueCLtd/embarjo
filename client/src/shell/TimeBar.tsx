/**
 * Time window and replay (FR-30, FR-41, FR-42). Time is the window, not a filter: chosen
 * with a zoomable range slider over the trip, typed times, or a saved data-of-interest
 * record. The overview strip shows coverage, annotations and an optional parameter.
 * Replay controls sit on the slider; one master clock drives every context's cursor.
 */
import { useEffect, useRef, useState } from 'react';
import type { AnnotationFeature } from '../api/api';
import { listAnnotations, queryObservations } from '../api/api';
import { serial } from '../data/dataLayer';
import { saveDataOfInterest, useSavedPresets } from '../persist/presetsStore';
import type { Context } from '../state/store';
import { effectiveWindow, updateContext, useStore } from '../state/store';
import { formatDuration, formatTime, parseIsoTime } from '../util/format';
import { askText } from './Ask';
import type { Grab } from './stripGestures';
import { grabAt, panWindow, positionAt, wheelAction } from './stripGestures';

const SPEEDS = [1, 10, 60, 300, 1800];

/** The replay clock: position is elapsed seconds since each window's start. */
export function useReplayClock(): void {
  const playing = useStore((s) => s.session.playing);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const { view, setView, setSession } = useStore.getState();
      const lengths = view.contexts
        .map((c) => effectiveWindow(view, c))
        .filter(Boolean)
        .map((w) => w![1] - w![0]);
      const max = lengths.length ? Math.min(...lengths) : 0;
      const position = view.replay.position + dt * view.replay.speed;
      if (position >= max) {
        setView((v) => ({ ...v, replay: { ...v.replay, position: max } }), false);
        setSession((s) => ({ ...s, playing: false }));
        return;
      }
      setView((v) => ({ ...v, replay: { ...v.replay, position } }), false);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

export function togglePlay(): void {
  const { session, setSession } = useStore.getState();
  setSession((s) => ({ ...s, playing: !session.playing }));
}

export function stepCursor(seconds: number): void {
  useStore.getState().setView(
    (v) => ({
      ...v,
      replay: { ...v.replay, position: Math.max(0, v.replay.position + seconds) },
    }),
    false,
  );
}

export function ReplayControls() {
  const playing = useStore((s) => s.session.playing);
  const replay = useStore((s) => s.view.replay);
  const setView = useStore((s) => s.setView);
  return (
    <div className="replay" data-tour="app-replay">
      <button
        className="icon"
        onClick={() => stepCursor(-replay.speed)}
        title="Step back (←)"
        aria-label="Step back"
      >
        ⏮
      </button>
      <button
        className="icon play"
        onClick={togglePlay}
        title="Play or pause (Space)"
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? '⏸' : '▶'}
      </button>
      <button
        className="icon"
        onClick={() => stepCursor(replay.speed)}
        title="Step forward (→)"
        aria-label="Step forward"
      >
        ⏭
      </button>
      <select
        value={replay.speed}
        onChange={(e) =>
          setView((v) => ({ ...v, replay: { ...v.replay, speed: Number(e.target.value) } }), false)
        }
        aria-label="Replay speed"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            ×{s}
          </option>
        ))}
      </select>
      <select
        value={replay.mode}
        onChange={(e) =>
          setView((v) => ({
            ...v,
            replay: { ...v.replay, mode: e.target.value as 'upto' | 'whole' },
          }))
        }
        aria-label="Replay display"
      >
        <option value="whole">Whole window + cursor</option>
        <option value="upto">Data up to cursor</option>
      </select>
      <button
        className="icon"
        onClick={() => setView((v) => ({ ...v, replay: { ...v.replay, position: 0 } }), false)}
        title="Back to the window start"
        aria-label="Rewind"
      >
        ⟲
      </button>
      <span className="muted">{formatDuration(replay.position)}</span>
    </div>
  );
}

function useOverview(ctx: Context) {
  const datasets = useStore((s) => s.session.datasets);
  const [overview, setOverview] = useState<{
    time: Float64Array;
    value: Float64Array | null;
    annotations: AnnotationFeature[];
  } | null>(null);
  const param = useStore(
    (s) => (s.view.panelSettings[`timebar-${ctx.id}`]?.parameter as string | undefined) ?? '',
  );
  const d = datasets.find((x) => x.id === ctx.dataset)?.properties;
  useEffect(() => {
    if (!d?.time_start || !d.time_end || (d.status !== 'ready' && d.status !== 'partial')) {
      setOverview(null);
      return;
    }
    let cancelled = false;
    const start = Date.parse(d.time_start) / 1000;
    const end = Date.parse(d.time_end) / 1000;
    const collection = end - start > 7 * 86400 ? 'observations-1h' : 'observations-10m';
    void serial(() =>
      queryObservations({
        collection,
        dataset: d.id,
        variant: ctx.variant,
        start,
        end,
        properties: param ? [param] : ['temperature'],
        filter: null,
        rawFilter: false,
      }),
    )
      .then(async (r) => {
        const annotations = await listAnnotations(d.id, ctx.variant);
        if (!cancelled)
          setOverview({
            time: r.columns.time,
            value: param
              ? (r.columns.numeric[`${param}_mean`] ?? r.columns.numeric[`${param}_cmean`] ?? null)
              : null,
            annotations,
          });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [d?.id, d?.time_start, d?.time_end, d?.status, ctx.variant, param, d]);
  return { overview, param, d };
}

/** A context's window over its trip, and the ways to change it. */
export function useContextWindow(ctx: Context) {
  const view = useStore((s) => s.view);
  const d = useStore((s) => s.session.datasets.find((x) => x.id === ctx.dataset)?.properties);
  const window = effectiveWindow(view, ctx);
  const span: [number, number] | null =
    d?.time_start && d.time_end
      ? [Date.parse(d.time_start) / 1000, Date.parse(d.time_end) / 1000]
      : null;
  const editable = !ctx.parent && !!span;
  const setWindow = (w: [number, number], undoable = true) => {
    if (!span) return;
    const a = Math.max(span[0], Math.min(w[0], w[1] - 60));
    const b = Math.min(span[1], Math.max(w[1], a + 60));
    updateContext(ctx.id, { window: [Math.round(a), Math.round(b)] }, undoable);
  };
  const zoom = (factor: number, centre?: number) => {
    if (!window) return;
    const c = centre ?? (window[0] + window[1]) / 2;
    setWindow([c - (c - window[0]) * factor, c + (window[1] - c) * factor]);
  };
  return { span, window, editable, setWindow, zoom, position: view.replay.position };
}

/** The overview strip of one context: coverage, annotations, the window and the cursor. */
export function OverviewCanvas({ ctx }: { ctx: Context }) {
  const { overview } = useOverview(ctx);
  const { span, window, editable, setWindow, zoom, position } = useContextWindow(ctx);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ mode: Grab; x0: number; w0: [number, number] } | null>(null);
  const setView = useStore((s) => s.setView);
  const theme = useStore((s) => s.prefs.theme);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !span) return;
    const w = (c.width = c.clientWidth * devicePixelRatio);
    const h = (c.height = c.clientHeight * devicePixelRatio);
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    const x = (t: number) => ((t - span[0]) / (span[1] - span[0])) * w;
    // Coverage
    g.fillStyle = theme === 'dark' ? '#2b3340' : '#d8dee8';
    if (overview) {
      const step = overview.time.length > 1 ? overview.time[1]! - overview.time[0]! : 600;
      for (let i = 0; i < overview.time.length; i++)
        g.fillRect(
          x(overview.time[i]!),
          h * 0.55,
          Math.max(1, x(overview.time[i]! + step) - x(overview.time[i]!)),
          h * 0.45,
        );
      if (overview.value) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of overview.value)
          if (!Number.isNaN(v)) {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
          }
        g.strokeStyle = theme === 'dark' ? '#9fb3c8' : '#46607a';
        g.lineWidth = devicePixelRatio;
        g.beginPath();
        let pen = false;
        for (let i = 0; i < overview.time.length; i++) {
          const v = overview.value[i]!;
          if (Number.isNaN(v)) {
            pen = false;
            continue;
          }
          const y = h * 0.5 - ((v - lo) / (hi - lo || 1)) * h * 0.45;
          if (pen) g.lineTo(x(overview.time[i]!), y);
          else g.moveTo(x(overview.time[i]!), y);
          pen = true;
        }
        g.stroke();
      }
      for (const a of overview.annotations) {
        if (!a.properties.time_start) continue;
        const a0 = x(Date.parse(a.properties.time_start) / 1000);
        const a1 = x(Date.parse(a.properties.time_end!) / 1000);
        g.fillStyle = a.properties.source === 'model' ? '#e0a02f' : '#d65db1';
        g.fillRect(a0, 0, Math.max(2, a1 - a0), h * 0.18);
      }
    }
    if (window) {
      g.fillStyle = `${ctx.colour}33`;
      g.fillRect(x(window[0]), 0, x(window[1]) - x(window[0]), h);
      g.strokeStyle = ctx.colour;
      g.lineWidth = 2 * devicePixelRatio;
      g.strokeRect(x(window[0]), 1, x(window[1]) - x(window[0]), h - 2);
      const cursor = window[0] + position;
      g.fillStyle = '#ff4d4d';
      g.fillRect(x(cursor) - devicePixelRatio, 0, 2 * devicePixelRatio, h);
      // A grip on the current time, to show it can be dragged.
      g.fillRect(x(cursor) - 3 * devicePixelRatio, 0, 6 * devicePixelRatio, 4 * devicePixelRatio);
    }
  });

  // The wheel pans the window; with Ctrl (or Cmd) it zooms about the pointer. A native
  // listener, because the page must not zoom or scroll as well, and React's cannot say so.
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheel.current = (e) => {
      const action = wheelAction(e);
      if (!action || !span) return;
      e.preventDefault();
      if (!editable || !window) return;
      if ('zoom' in action) {
        const r = canvas.current!.getBoundingClientRect();
        zoom(action.zoom, span[0] + ((e.clientX - r.left) / r.width) * (span[1] - span[0]));
      } else setWindow(panWindow(window, span, action.pan * (window[1] - window[0])));
    };
  });
  const hasSpan = !!span;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => wheel.current(e);
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, [hasSpan]);

  if (!span) return null;
  const toTime = (clientX: number) => {
    const r = canvas.current!.getBoundingClientRect();
    return span[0] + ((clientX - r.left) / r.width) * (span[1] - span[0]);
  };
  /** Six pixels, in seconds: how near counts as on an edge or on the current time. */
  const reach = () => (6 * (span[1] - span[0])) / canvas.current!.getBoundingClientRect().width;
  return (
    <canvas
      ref={canvas}
      className="overview"
      data-tour="app-slider"
      aria-label={`${ctx.name} time window over the trip`}
      onPointerDown={(e) => {
        if (!window) return;
        const t = toTime(e.clientX);
        const mode = grabAt(t, window, position, reach(), editable);
        if (!mode) return;
        drag.current = { mode, x0: t, w0: window };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const dr = drag.current;
        const t = toTime(e.clientX);
        if (!dr) {
          // Show what a press here would grab.
          const g = window ? grabAt(t, window, position, reach(), editable) : null;
          canvas.current!.style.cursor =
            g === 'cursor'
              ? 'col-resize'
              : g === 'start' || g === 'end'
                ? 'ew-resize'
                : g === 'pan'
                  ? 'grab'
                  : g === 'new'
                    ? 'crosshair'
                    : 'default';
          return;
        }
        const dt = t - dr.x0;
        if (dr.mode === 'cursor')
          // Replay is not undoable, however it is moved.
          setView(
            (v) => ({ ...v, replay: { ...v.replay, position: positionAt(t, dr.w0) } }),
            false,
          );
        else if (dr.mode === 'pan') setWindow(panWindow(dr.w0, span, dt), false);
        else if (dr.mode === 'start') setWindow([t, dr.w0[1]], false);
        else if (dr.mode === 'end') setWindow([dr.w0[0], t], false);
        else if (Math.abs(dt) > 60) setWindow([Math.min(dr.x0, t), Math.max(dr.x0, t)], false);
      }}
      onPointerUp={() => {
        if (drag.current && drag.current.mode !== 'cursor' && window) setWindow(window, true);
        drag.current = null;
      }}
    />
  );
}

/** A typed start or end time of a context's window. */
export function WindowInput({ ctx, edge }: { ctx: Context; edge: 0 | 1 }) {
  const { window, editable, setWindow } = useContextWindow(ctx);
  return (
    <input
      className="time-input"
      aria-label={`${ctx.name} window ${edge === 0 ? 'start' : 'end'}`}
      key={`${edge}${window?.[edge]}`}
      defaultValue={window ? formatTime(window[edge], 'UTC') : ''}
      disabled={!editable}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && window) {
          const t = parseIsoTime(e.currentTarget.value);
          if (!Number.isNaN(t)) setWindow(edge === 0 ? [t, window[1]] : [window[0], t]);
        }
      }}
    />
  );
}

/** Zoom in, zoom out, whole trip, and the window's length. */
export function WindowZoom({ ctx }: { ctx: Context }) {
  const { span, window, editable, setWindow, zoom } = useContextWindow(ctx);
  return (
    <>
      <button
        className="icon"
        disabled={!editable}
        onClick={() => zoom(0.5)}
        title="Zoom in"
        aria-label="Zoom in"
      >
        +
      </button>
      <button
        className="icon"
        disabled={!editable}
        onClick={() => zoom(2)}
        title="Zoom out"
        aria-label="Zoom out"
      >
        −
      </button>
      <button
        className="icon"
        disabled={!editable}
        onClick={() => span && setWindow(span)}
        title="Whole trip"
        aria-label="Whole trip"
      >
        ↔
      </button>
      <span className="muted">{window ? formatDuration(window[1] - window[0]) : ''}</span>
    </>
  );
}

/** Jump to a saved data-of-interest record, or save the current window as one (FR-49). */
export function DataOfInterestSelect({ ctx }: { ctx: Context }) {
  const { window, editable, setWindow } = useContextWindow(ctx);
  const records = useSavedPresets((s) => s.records);
  return (
    <select
      aria-label="Data of interest"
      value=""
      disabled={!editable}
      onChange={(e) => {
        const v = e.target.value;
        if (v === '__save' && window) {
          const dataset = ctx.dataset!;
          const span = window;
          void askText('Save data of interest', 'Label for this record').then((label) => {
            if (label) void saveDataOfInterest({ label, dataset, window: span });
          });
        } else {
          const r = records.find((x) => x.id === v);
          if (r) setWindow(r.window);
        }
      }}
    >
      <option value="">Data of interest…</option>
      {records
        .filter((r) => r.dataset === ctx.dataset)
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      <option value="__save">Save current window…</option>
    </select>
  );
}

/** The parameter drawn on a context's overview strip. */
export function OverviewParameterSelect({ ctx }: { ctx: Context }) {
  const queryables = useStore((s) => (ctx.dataset ? s.session.queryables[ctx.dataset] : undefined));
  const param = useStore(
    (s) => (s.view.panelSettings[`timebar-${ctx.id}`]?.parameter as string | undefined) ?? '',
  );
  return (
    <select
      aria-label="Overview parameter"
      value={param}
      onChange={(e) =>
        useStore.getState().setView((v) => ({
          ...v,
          panelSettings: {
            ...v.panelSettings,
            [`timebar-${ctx.id}`]: { parameter: e.target.value },
          },
        }))
      }
    >
      <option value="">Overview: coverage only</option>
      {Object.entries(queryables?.properties ?? {})
        .filter(([, p]) => p['x-uuv-kind'] === 'continuous' || p['x-uuv-kind'] === 'circular')
        .map(([k, p]) => (
          <option key={k} value={k}>
            {p.title}
          </option>
        ))}
    </select>
  );
}
