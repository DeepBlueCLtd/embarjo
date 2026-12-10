/**
 * Parameter slider panel (FR-33): a tall, narrow panel of vertical range sliders side by
 * side; it widens as sliders are added. Each slider has a parameter drop-down, a small
 * histogram (of the window, unfiltered) and a remove button. Sliders combine with AND;
 * dragging a slider updates its own chip in the Filter Builder.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cql2Expression } from '@embarjo/contracts';
import { chooseCollection } from '@embarjo/contracts';
import { queryObservations } from '../../api/api';
import { serial } from '../../data/dataLayer';
import { dockApi } from '../../shell/Dock';
import { textCanvas, usePanelExport } from '../../shell/png';
import type { Slider } from '../../state/store';
import { useStore } from '../../state/store';
import { tickLabel } from '../common/canvas';
import { ParameterPicker } from '../common/ParameterPicker';
import type { Parameter } from '../common/params';
import { isNumericKind, label, useParameters } from '../common/params';
import { numericSeries } from '../common/series';
import { NO_DATASET, useContext, useWindow } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';
import type { Histogram } from './histogram';
import { histogram, sliderExpr } from './histogram';

const WIDTH = 92;
const H = 220;

function commit(s: Slider, lo: number | null, hi: number | null, title: string): void {
  useStore.getState().setView((v) => {
    const chipId = `slider-${s.id}`;
    const expr = sliderExpr(s.parameter, lo, hi) as Cql2Expression | null;
    const others = v.filters.filter((f) => f.id !== chipId);
    const chip = expr
      ? [
          {
            id: chipId,
            context: s.context,
            label: `${title} ${lo !== null ? tickLabel(lo) : '…'}–${hi !== null ? tickLabel(hi) : '…'}`,
            expr,
            enabled: true,
            source: 'slider' as const,
          },
        ]
      : [];
    return {
      ...v,
      sliders: v.sliders.map((x) => (x.id === s.id ? { ...x, lo, hi } : x)),
      filters: [...others, ...chip],
    };
  });
}

function SliderColumn({
  s,
  params,
  dataset,
  variant,
  window,
}: {
  s: Slider;
  params: Parameter[];
  dataset: string;
  variant: string | null;
  window: [number, number] | null;
}) {
  const [hist, setHist] = useState<Histogram | null>(null);
  const [drag, setDrag] = useState<{ which: 'lo' | 'hi'; value: number } | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const p = params.find((x) => x.name === s.parameter);
  useEffect(() => {
    if (!window || !s.parameter) return;
    let cancelled = false;
    const { collection } = chooseCollection(window[1] - window[0]);
    serial(() =>
      queryObservations({
        collection,
        dataset,
        variant,
        start: window[0],
        end: window[1],
        properties: [s.parameter],
        filter: null,
        rawFilter: false,
      }),
    )
      .then(
        (r) => !cancelled && setHist(histogram(numericSeries(r.columns, s.parameter)?.value ?? [])),
      )
      .catch(() => !cancelled && setHist(null));
    return () => {
      cancelled = true;
    };
  }, [dataset, variant, window, s.parameter]);
  const lo = drag?.which === 'lo' ? drag.value : (s.lo ?? hist?.lo ?? 0);
  const hi = drag?.which === 'hi' ? drag.value : (s.hi ?? hist?.hi ?? 1);
  const y = (v: number) => (hist ? H - ((v - hist.lo) / (hist.hi - hist.lo)) * H : 0);
  const valueAt = (clientY: number) => {
    const r = track.current!.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (r.bottom - clientY) / r.height));
    return hist ? hist.lo + t * (hist.hi - hist.lo) : 0;
  };
  const max = hist ? Math.max(...hist.counts) : 1;
  const title = p?.title ?? s.parameter;
  const remove = () =>
    useStore
      .getState()
      .setView((v) => ({
        ...v,
        sliders: v.sliders.filter((x) => x.id !== s.id),
        filters: v.filters.filter((f) => f.id !== `slider-${s.id}`),
      }));
  return (
    <div className="slider-col" data-testid={`slider-${s.id}`}>
      <ParameterPicker
        label=""
        parameters={params.filter((x) => isNumericKind(x.kind))}
        value={s.parameter ? [s.parameter] : []}
        onChange={(v) =>
          useStore
            .getState()
            .setView((view) => ({
              ...view,
              sliders: view.sliders.map((x) =>
                x.id === s.id ? { ...x, parameter: v[0] ?? '', lo: null, hi: null } : x,
              ),
              filters: view.filters.filter((f) => f.id !== `slider-${s.id}`),
            }))
        }
      />
      <div className="slider-title small" title={label(p, s.parameter)}>
        {title}
      </div>
      <div className="slider-value small">{tickLabel(hi)}</div>
      <div
        className="slider-track"
        ref={track}
        style={{ height: H }}
        onPointerMove={(e) => drag && setDrag({ ...drag, value: valueAt(e.clientY) })}
        onPointerUp={() => {
          if (!drag || !hist) return;
          const nlo = drag.which === 'lo' ? Math.min(drag.value, hi) : lo;
          const nhi = drag.which === 'hi' ? Math.max(drag.value, lo) : hi;
          setDrag(null);
          // A handle at the end of the range means "no limit".
          commit(s, nlo <= hist.lo ? null : nlo, nhi >= hist.hi ? null : nhi, title);
        }}
      >
        {hist && (
          <svg
            className="slider-hist"
            width="100%"
            height={H}
            viewBox={`0 0 40 ${H}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            {hist.counts.map((c, i) => {
              const h = H / hist.counts.length;
              return (
                <rect key={i} x={0} y={H - (i + 1) * h} width={(c / max) * 40} height={h - 0.5} />
              );
            })}
          </svg>
        )}
        {hist && (
          <div
            className="slider-range"
            style={{ top: y(hi), height: Math.max(0, y(lo) - y(hi)) }}
          />
        )}
        {hist &&
          (['hi', 'lo'] as const).map((which) => (
            <div
              key={which}
              className={`slider-handle ${which}`}
              style={{ top: y(which === 'lo' ? lo : hi) - 6 }}
              role="slider"
              aria-label={`${title} ${which === 'lo' ? 'minimum' : 'maximum'}`}
              aria-valuenow={which === 'lo' ? lo : hi}
              tabIndex={0}
              onPointerDown={(e) => {
                e.currentTarget.parentElement?.setPointerCapture(e.pointerId);
                setDrag({ which, value: which === 'lo' ? lo : hi });
              }}
              onKeyDown={(e) => {
                if (!hist || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                const step = ((hist.hi - hist.lo) / 100) * (e.key === 'ArrowUp' ? 1 : -1);
                const nlo = which === 'lo' ? Math.min(hi, lo + step) : lo;
                const nhi = which === 'hi' ? Math.max(lo, hi + step) : hi;
                commit(s, nlo <= hist.lo ? null : nlo, nhi >= hist.hi ? null : nhi, title);
              }}
            />
          ))}
        {!hist && (
          <div className="muted small slider-empty">
            {s.parameter ? 'loading…' : 'pick a parameter'}
          </div>
        )}
      </div>
      <div className="slider-value small">{tickLabel(lo)}</div>
      <button className="icon" aria-label={`Remove ${title} slider`} onClick={remove}>
        ×
      </button>
    </div>
  );
}

function SlidersPanel({ panelId, contextId }: PanelProps) {
  const ctx = useContext(contextId);
  const window = useWindow(contextId);
  const params = useParameters(contextId);
  const allSliders = useStore((s) => s.view.sliders);
  const sliders = useMemo(
    () => allSliders.filter((x) => x.context === contextId),
    [allSliders, contextId],
  );
  const count = sliders.length;
  // The panel widens as sliders are added (FR-33).
  useEffect(() => {
    const p = dockApi()?.getPanel(panelId);
    p?.api.setSize({ width: Math.max(140, count * WIDTH + 70) });
  }, [count, panelId]);
  usePanelExport(panelId, () =>
    textCanvas(
      sliders.map((s) => `${s.parameter}: ${s.lo ?? '−∞'} … ${s.hi ?? '+∞'}`),
      400,
    ),
  );
  const add = () => {
    if (!contextId) return;
    const first = params.find(
      (p) => isNumericKind(p.kind) && !sliders.some((s) => s.parameter === p.name),
    );
    useStore
      .getState()
      .setView((v) => ({
        ...v,
        sliders: [
          ...v.sliders,
          {
            id: `${Date.now().toString(36)}`,
            context: contextId,
            parameter: first?.name ?? '',
            lo: null,
            hi: null,
          },
        ],
      }));
  };
  return (
    <div className="sliders-panel">
      <div className="panel-toolbar" data-tour="sliders-toolbar">
        <button onClick={add} disabled={!ctx?.dataset} data-tour="sliders-add">
          + Slider
        </button>
      </div>
      <div className="slider-row" data-tour="sliders-row">
        {!ctx?.dataset && <p className="empty-state">{NO_DATASET}</p>}
        {ctx?.dataset && sliders.length === 0 && (
          <p className="empty-state">
            Add a slider to filter by a parameter’s range. Sliders combine with AND.
          </p>
        )}
        {ctx?.dataset &&
          sliders.map((s) => (
            <SliderColumn
              key={s.id}
              s={s}
              params={params}
              dataset={ctx.dataset!}
              variant={ctx.variant}
              window={window}
            />
          ))}
      </div>
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'sliders',
  title: 'Sliders',
  description: 'Range sliders with histograms; each one is a filter chip',
  component: SlidersPanel,
  usesContext: true,
  tour: [
    {
      target: 'sliders-add',
      title: 'Add a slider',
      body: 'Each slider filters one parameter. The panel widens as you add more.',
    },
    {
      target: 'sliders-row',
      title: 'Drag the handles',
      body: 'Drag the top and bottom handles to set a range. The histogram shows the window’s values. Sliders combine with AND; use the Filter Builder for OR.',
    },
    {
      target: 'sliders-toolbar',
      title: 'Chips',
      body: 'Each slider keeps its own chip in the Filter Builder, updated as you drag.',
    },
  ],
};
