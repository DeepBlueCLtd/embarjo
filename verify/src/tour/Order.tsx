/**
 * An optional, animated illustration of how the run order of the models is worked out
 * (the "Run the models" steps). It reads the registry the service holds, re-enacts the
 * specification's rule one move at a time, and compares the result with the order the
 * build worker reported.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ModelRegistryProperties } from '@embarjo/contracts';
import { listModels } from '@client/api/api';
import { caption, derived, orderMoves, pictureAt, type OrderModel } from './order';
import { setTour, useTour, useVisible } from './state';
import { useLoad } from './useLoad';

const BOX = { w: 230, gap: 24 };
const TOP = 58;
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Picture({ models, count }: { models: OrderModel[]; count: number }) {
  const { moves } = useMemo(() => orderMoves(models), [models]);
  const { placed, waiting, current, edge } = pictureAt(moves, count);
  const names = models.map((m) => m.name);
  // One line per output, so that long derived names stay inside the box.
  const high = 58 + 17 * Math.max(...models.map((m) => m.outputs.length));
  const SLOT = TOP + high + 74;
  const x = (i: number) => 12 + i * (BOX.w + BOX.gap);
  const width = Math.max(x(names.length) - BOX.gap + 12, 480);
  const middle = (name: string) => x(names.indexOf(name)) + BOX.w / 2;
  // Every input that another model produces: an arrow from the producer to the consumer.
  const edges = models.flatMap((m) =>
    m.inputs.flatMap((input) => {
      const from = models.find((p) => p.outputs.some((o) => derived(p.name, o) === input));
      return from ? [{ model: m.name, from: from.name, input }] : [];
    }),
  );
  return (
    <svg
      viewBox={`0 0 ${width} ${SLOT + high + 14}`}
      className="ve-order"
      role="img"
      aria-label="Models in name order above, and the run order below"
    >
      <defs>
        <marker
          id="ve-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto"
        >
          <path d="M0,0 L10,5 L0,10 z" />
        </marker>
      </defs>
      <text x="12" y="16" className="ve-order-label">
        The registry’s active models, in name order
      </text>
      <text x="12" y={SLOT - 10} className="ve-order-label">
        Run order
      </text>
      {edges.map((e) => {
        const a = middle(e.from);
        const b = middle(e.model);
        const live = edge?.model === e.model && edge.from === e.from;
        return (
          <g key={`${e.from}>${e.model}>${e.input}`} className={live ? 've-order-live' : undefined}>
            <path
              className="ve-order-edge"
              d={`M${a},${TOP} C${a},${TOP - 34} ${b},${TOP - 34} ${b},${TOP}`}
              markerEnd="url(#ve-arrow)"
            />
            <text x={(a + b) / 2} y={TOP - 30} textAnchor="middle" className="ve-order-input">
              {e.input}
            </text>
          </g>
        );
      })}
      {names.map((name, i) => (
        <g key={i}>
          <rect className="ve-order-ghost" x={x(i)} y={TOP} width={BOX.w} height={high} rx="8" />
          <text x={x(i) + 10} y={TOP + 22} className="ve-order-ghost-name">
            {name}
          </text>
          <rect className="ve-order-slot" x={x(i)} y={SLOT} width={BOX.w} height={high} rx="8" />
          <text
            x={x(i) + BOX.w / 2}
            y={SLOT + high / 2 + 5}
            textAnchor="middle"
            className="ve-order-nth"
          >
            {i + 1}
          </text>
        </g>
      ))}
      {models.map((m, i) => {
        const at = placed.indexOf(m.name);
        const state =
          at >= 0
            ? 'placed'
            : waiting.includes(m.name)
              ? 'waiting'
              : current === m.name
                ? 'current'
                : 'idle';
        const dx = at >= 0 ? x(at) - x(i) : 0;
        const dy = at >= 0 ? SLOT - TOP : 0;
        return (
          <g
            key={m.name}
            className={`ve-order-model ve-order-${state}${current === m.name ? ' ve-order-now' : ''}`}
            data-model={m.name}
            data-state={state}
            style={{ transform: `translate(${dx}px, ${dy}px)` }}
          >
            <rect x={x(i)} y={TOP} width={BOX.w} height={high} rx="8" />
            <text x={x(i) + 10} y={TOP + 22} className="ve-order-name">
              {m.name}
            </text>
            <text x={x(i) + 10} y={TOP + 44}>
              in: {m.inputs.join(', ')}
            </text>
            {m.outputs.map((o, k) => (
              <text key={o} x={x(i) + 10} y={TOP + 62 + 17 * k}>
                {k === 0 ? 'out: ' : '\u00a0'.repeat(7)}
                {derived(m.name, o)}
              </text>
            ))}
            {state === 'waiting' && (
              <text x={x(i) + BOX.w - 10} y={TOP + 22} textAnchor="end" className="ve-order-note">
                waiting…
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

const toOrderModel = (m: ModelRegistryProperties): OrderModel => ({
  name: m.name,
  inputs: m.inputs,
  outputs: m.outputs.map((o) => o.name),
});

export function OrderPopup() {
  const open = useTour((s) => s.popup === 'order');
  const host = useTour((s) => s.host);
  const step = useTour((s) => s.step);
  const events = useVisible();
  const registry = useLoad<ModelRegistryProperties[]>(
    open && host ? listModels : null,
    `order:${open}:${step}`,
  );
  const models = useMemo(
    () =>
      (registry.value ?? [])
        .filter((m) => m.state === 'active')
        .map(toOrderModel)
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
    [registry.value],
  );
  const { moves, order } = useMemo(() => orderMoves(models), [models]);
  const [count, setCount] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCount(0);
    // Someone who has asked for less motion steps through it by hand.
    setPlaying(!still());
  }, [open, models]);
  useEffect(() => {
    if (!open || !playing || models.length === 0) return;
    if (count >= moves.length) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setCount((c) => c + 1), count === 0 ? 900 : 2200);
    return () => clearTimeout(timer);
  }, [open, playing, count, moves.length, models.length]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setTour({ popup: null });
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  if (!open) return null;

  // What the real worker was told to run, in the build the reader is looking at.
  const told = events
    .filter(
      (e) =>
        e.kind === 'pipe' &&
        e.direction === 'to-worker' &&
        (e.line as { kind?: string }).kind === 'build',
    )
    .at(-1)?.line as { models: string[] } | undefined;
  const same = told && order ? told.models.join() === order.join() : null;
  const finished = count >= moves.length;
  return (
    <div className="ve-veil" onClick={() => setTour({ popup: null })}>
      <div
        className="ve-popup"
        role="dialog"
        aria-modal="true"
        aria-label="How the run order is worked out"
        data-testid="order-popup"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>How the run order is worked out</h2>
          <button type="button" onClick={() => setTour({ popup: null })} aria-label="Close">
            Close ✕
          </button>
        </header>
        <p className="ve-meta">
          A model runs after every model whose output it takes as input. The models are taken in
          name order, and each is placed once the models it depends on are placed. The models below
          are the service’s registry as it stands; the moves are this page’s illustration of the
          rule. A move is a step of the working out, not a run: each model runs once, in the place
          it is given.
        </p>
        {registry.error && <p className="ve-bad">{registry.error}</p>}
        {models.length === 0 ? (
          <p className="ve-empty">Reading the model registry…</p>
        ) : (
          <>
            <Picture models={models} count={count} />
            <p className="ve-order-caption" data-testid="order-caption" aria-live="polite">
              <b>{count === 0 ? 'Start' : `Working out, move ${count} of ${moves.length}`}</b>{' '}
              {count === 0
                ? 'The models are lined up by name. The arrows show whose output is whose input.'
                : caption(moves[count - 1]!)}
            </p>
            <div className="ve-order-buttons">
              <button type="button" onClick={() => setPlaying(!playing)} disabled={finished}>
                {playing ? 'Pause' : 'Play ▶'}
              </button>
              <button
                type="button"
                data-testid="order-step"
                disabled={finished}
                onClick={() => {
                  setPlaying(false);
                  setCount(count + 1);
                }}
              >
                One move ▸
              </button>
              <button
                type="button"
                onClick={() => {
                  setCount(0);
                  setPlaying(!still());
                }}
              >
                Start again
              </button>
            </div>
            {finished && order && (
              <p data-testid="order-result" className={same === false ? 've-bad' : undefined}>
                Worked out here: <strong>{order.join(', then ')}</strong>.{' '}
                {told
                  ? `The service told the build worker: ${told.models.join(', then ')}. ${same ? 'The same.' : 'NOT the same.'}`
                  : 'The build’s own order appears here once the tour has reached the build.'}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
