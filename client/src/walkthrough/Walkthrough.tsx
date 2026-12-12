/**
 * The stakeholder walkthrough (D-13): its own page (walkthrough.html) over the same API
 * contract as the analyst app, so it runs on the mock and on the real service.
 *
 * It draws the system's components and steps through one information process at a time.
 * The presenter sets the pace with Next. Each Next makes the real request behind the step
 * (scenarios.ts), then the step's messages travel between components, and each component
 * doing work glows with a label saying what it is doing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend } from '../backend/backend';
import type { NodeId, Route } from './components';
import { HEIGHT, LAYOUTS, NODE, NODES, ROW_Y, WIDTH, routeLayout } from './components';
import type { Scenario, ScenarioId } from './scenarios';
import { SCENARIOS, startScenario } from './scenarios';
import type { Msg, Source, Step } from './steps';

const SOURCE_TEXT: Record<Source, string> = {
  live: 'Live: made just now on the backend',
  recorded: 'Recorded from the real job, shown at your pace',
  scripted: 'Explanation only: no request behind this step',
};

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const pct = (v: number, of: number) => `${(v / of) * 100}%`;

type Phase = 'choose' | 'ready' | 'busy' | 'step' | 'end' | 'error';

export function Walkthrough({ backend }: { backend: Backend }) {
  const [scenario, setScenario] = useState<ScenarioId | null>(null);
  const [phase, setPhase] = useState<Phase>('choose');
  const [step, setStep] = useState<Step | null>(null);
  const [count, setCount] = useState(0);
  const [visited, setVisited] = useState<NodeId[]>([]);
  const [error, setError] = useState('');
  const [flying, setFlying] = useState<number>(-1);
  const gen = useRef<Scenario | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const playId = useRef(0);

  const layoutId = scenario ?? 'overview';
  const layout = LAYOUTS[layoutId];
  const routes = useMemo(() => routeLayout(layout), [layout]);
  const paths = useRef(new Map<string, SVGPathElement>());
  const [unrouted, setUnrouted] = useState(0);

  /** The connection a message travels along, and whether it runs from b to a. */
  const routeFor = useCallback(
    (m: Msg): [Route, boolean] | null => {
      for (const r of routes) {
        if (r.a === m.from && r.b === m.to) return [r, false];
        if (r.a === m.to && r.b === m.from) return [r, true];
      }
      return null;
    },
    [routes],
  );

  const play = useCallback(
    async (messages: Msg[]) => {
      const id = ++playId.current;
      const el = pill.current;
      for (let i = 0; i < messages.length; i++) {
        if (playId.current !== id || !el) return;
        setFlying(i);
        const m = messages[i]!;
        const found = routeFor(m);
        const path = found && paths.current.get(`${found[0].a}|${found[0].b}`);
        if (!path) setUnrouted((u) => u + 1);
        const pos = (t: number): [number, number] => {
          if (path) {
            const len = path.getTotalLength();
            const p = path.getPointAtLength((found![1] ? 1 - t : t) * len);
            return [p.x, p.y];
          }
          const a = layout.at[m.from] ?? [0, 0];
          const b = layout.at[m.to] ?? [0, 0];
          return [a[0] + (b[0] - a[0]) * t, ROW_Y[a[1]] + (ROW_Y[b[1]] - ROW_Y[a[1]]) * t];
        };
        el.textContent = m.label;
        const duration = reduced() ? 300 : 1800;
        await new Promise<void>((resolve) => {
          const start = performance.now();
          const frame = (now: number) => {
            if (playId.current !== id) return resolve();
            const raw = Math.min(1, (now - start) / duration);
            const t = raw < 0.5 ? 2 * raw * raw : 1 - (-2 * raw + 2) ** 2 / 2;
            const [x, y] = pos(t);
            el.style.left = pct(x, WIDTH);
            el.style.top = pct(y, HEIGHT);
            el.style.opacity = String(raw < 0.1 ? raw * 10 : raw > 0.85 ? (1 - raw) / 0.15 : 1);
            if (raw < 1) requestAnimationFrame(frame);
            else resolve();
          };
          requestAnimationFrame(frame);
        });
        await new Promise((r) => setTimeout(r, reduced() ? 100 : 300));
      }
      if (playId.current === id) setFlying(-1);
    },
    [routeFor, layout],
  );

  const finish = useCallback(async () => {
    playId.current++;
    await gen.current?.return();
    gen.current = null;
  }, []);

  const choose = async (id: ScenarioId) => {
    await finish();
    setScenario(id);
    setStep(null);
    setCount(0);
    setVisited([]);
    setError('');
    setPhase('ready');
  };

  const next = useCallback(async () => {
    if (!scenario || phase === 'busy' || phase === 'choose') return;
    if (phase === 'end' || phase === 'error') {
      setPhase('choose');
      setStep(null);
      setScenario(null);
      return;
    }
    playId.current++;
    setFlying(-1);
    setPhase('busy');
    try {
      gen.current ??= startScenario(scenario, backend);
      const r = await gen.current.next();
      if (r.done) {
        gen.current = null;
        setStep(null);
        setPhase('end');
        return;
      }
      const s = r.value;
      setStep(s);
      setCount((c) => c + 1);
      setVisited((v) => [...v, ...(Object.keys(s.active) as NodeId[])]);
      setPhase('step');
      void play(s.messages);
    } catch (e) {
      gen.current = null;
      setStep(null);
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [scenario, phase, backend, play]);

  // A presentation clicker sends Page Down or the right arrow.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        void next();
      } else if (e.key === 'r' && step) void play(step.messages);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, play, step]);

  useEffect(() => () => void finish(), [finish]);

  const title = SCENARIOS.find((s) => s.id === scenario)?.title;
  const busy = phase === 'busy';
  const current = flying >= 0 ? step?.messages[flying] : undefined;
  const edgeOn = (r: Route) => !!current && routeFor(current)?.[0] === r;

  return (
    <div
      className="wt"
      data-testid="walkthrough"
      data-layout={layoutId}
      data-visited={visited.join(',')}
      data-unrouted={unrouted}
    >
      <header className="wt-head">
        <div>
          <h1>How embarjo works</h1>
          <p className="wt-sub">
            {backend.kind === 'mock'
              ? 'Running on the in-browser demo backend, with synthetic data.'
              : 'Running on the service on this PC.'}
          </p>
        </div>
        <nav className="wt-scenarios" aria-label="Scenarios">
          {SCENARIOS.map((s) => (
            <button
              key={s.id}
              className={s.id === scenario ? 'on' : ''}
              onClick={() => void choose(s.id)}
              disabled={busy}
              title={s.summary}
            >
              {s.title}
            </button>
          ))}
        </nav>
      </header>

      <div className="wt-stage" ref={stage}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {routes.map((r) => (
            <path
              key={`${layoutId}-${r.a}-${r.b}`}
              ref={(el) => {
                const key = `${r.a}|${r.b}`;
                if (el) paths.current.set(key, el);
                else paths.current.delete(key);
              }}
              d={r.d}
              className={edgeOn(r) ? 'wt-edge on' : 'wt-edge'}
              data-edge={`${r.a}-${r.b}`}
            />
          ))}
        </svg>
        {NODES.map((n) => {
          const place = layout.at[n.id];
          const hidden = !place;
          // A hidden component fades out where the overview puts it.
          const [x, row] = place ?? LAYOUTS.overview.at[n.id]!;
          const label = hidden ? undefined : step?.active[n.id];
          const state = hidden
            ? 'hidden'
            : label
              ? 'active'
              : visited.includes(n.id)
                ? 'done'
                : 'idle';
          return (
            <div
              key={n.id}
              className={`wt-node wt-${n.group} wt-${state}`}
              style={{ left: pct(x, WIDTH), top: pct(ROW_Y[row], HEIGHT) }}
              data-node={n.id}
              data-state={state}
              aria-hidden={hidden}
            >
              <strong>{n.title}</strong>
              <span className="wt-detail">{n.detail}</span>
              {label && (
                <span className="wt-doing" data-testid={`doing-${n.id}`}>
                  {label}
                </span>
              )}
            </div>
          );
        })}
        <div className="wt-msg" ref={pill} aria-hidden="true" />
      </div>

      <footer className="wt-foot">
        <div className="wt-narration" data-testid="wt-narration" aria-live="polite">
          {phase === 'choose' && (
            <>
              <h2>Choose a process to walk through</h2>
              <ul>
                {SCENARIOS.map((s) => (
                  <li key={s.id}>
                    <strong>{s.title}:</strong> {s.summary}
                  </li>
                ))}
              </ul>
            </>
          )}
          {phase === 'ready' && (
            <>
              <h2>{title}</h2>
              <p>Press Next (or the right arrow, Page Down or Space) to take the first step.</p>
            </>
          )}
          {busy && !step && <p>Asking the backend…</p>}
          {step && (
            <>
              <h2>
                <span className="wt-count">{count}</span> {step.title}
              </h2>
              <p>{step.narration}</p>
              <span className={`wt-source wt-src-${step.source}`} data-testid="wt-source">
                {SOURCE_TEXT[step.source]}
              </span>
            </>
          )}
          {phase === 'end' && (
            <>
              <h2>End of “{title}”</h2>
              <p>Choose another process above, or press Next to go back to the list.</p>
            </>
          )}
          {phase === 'error' && (
            <>
              <h2>The backend answered with an error</h2>
              <p data-testid="wt-error">{error}</p>
            </>
          )}
        </div>
        {step && step.messages.length > 0 && (
          <ol className="wt-log" aria-label="Messages in this step">
            {step.messages.map((m, i) => (
              <li key={i} className={i === flying ? 'on' : ''}>
                <span className="wt-route">
                  {NODE[m.from].title} → {NODE[m.to].title}
                </span>
                {m.label}
              </li>
            ))}
          </ol>
        )}
        <div className="wt-controls">
          <button
            className="wt-next"
            onClick={() => void next()}
            disabled={busy || phase === 'choose'}
            data-testid="wt-next"
          >
            {busy ? 'Working…' : phase === 'end' || phase === 'error' ? 'Back to list' : 'Next'}
          </button>
          {step && step.messages.length > 0 && (
            <button onClick={() => void play(step.messages)} disabled={busy}>
              Replay messages
            </button>
          )}
          {scenario && phase !== 'choose' && (
            <button onClick={() => void choose(scenario)} disabled={busy}>
              Restart
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
