/** The verification page: process bar, system diagram, client flows, inspector, messages. */
import { CheckBadge, StepChecks, useChecks } from './Checks';
import { Diagram } from './Diagram';
import { ArrowHere } from './Arrow';
import { Facts } from './Facts';
import { InspectorPane } from './Inspector';
import { OrderPopup } from './Order';
import { Log } from './Log';
import { Placeholders } from './Placeholders';
import { canStart, next, startProcess } from './run';
import { setTour, useTour } from './state';
import { place, PROCESSES, span, STEPS } from './steps';

const PANES = [
  ['system', 'System'],
  ['client', 'Client'],
  ['inspect', 'Inspect'],
  ['messages', 'Messages'],
] as const;

const MODE = {
  explain: 'explanation',
  live: 'live: real requests are made now',
  reveal: 'as reported by the real worker',
} as const;

export function Tour() {
  const step = useTour((s) => s.step);
  const busy = useTour((s) => s.busy);
  const boot = useTour((s) => s.boot);
  const touring = useTour((s) => s.touring);
  const error = useTour((s) => s.error);
  const pane = useTour((s) => s.pane);
  const visited = useTour((s) => s.visited);
  useChecks();
  const current = STEPS[step]!;
  const process = PROCESSES.find((p) => p.id === current.process)!;
  const ended = step >= span(process.id).last;
  const where = place(step);
  const waiting = busy && boot.state === 'starting';
  return (
    <div className="ve-page" data-pane={pane} data-step={step} data-busy={busy}>
      <header className="ve-bar">
        <h1 className="ve-hidden">{process.title}</h1>
        <nav className="ve-processes" aria-label="Processes">
          {PROCESSES.map((p, i) => {
            const begun = visited.includes(span(p.id).first);
            const done = visited.includes(span(p.id).last);
            return (
              <button
                key={p.id}
                type="button"
                data-process={p.id}
                className={p.id === process.id ? 've-selected' : undefined}
                disabled={!canStart(p.id, { visited, step, busy })}
                title={
                  begun
                    ? 'A process runs once. Restart to run it again from a clean state.'
                    : 'Starts once a trip is imported and the current process has ended.'
                }
                onClick={() => void startProcess(p.id)}
              >
                {i + 1} {p.title}
                {done ? ' ✓' : ''}
              </button>
            );
          })}
        </nav>
        <p className="ve-where" data-testid="where">
          {step === 0 ? 'Introduction' : `Step ${where.index} of ${where.of}`} · {current.title}
        </p>
        <button
          type="button"
          className="ve-next"
          disabled={busy || ended || boot.state === 'failed'}
          onClick={() => void next()}
        >
          {waiting
            ? 'Waiting for the service…'
            : busy
              ? 'Working…'
              : ended
                ? 'End of the process'
                : 'Next ▸'}
        </button>
        <button
          type="button"
          onClick={() => location.reload()}
          title="Start again from a clean state"
        >
          Restart
        </button>
        <button type="button" onClick={() => setTour({ touring: !touring })}>
          {touring ? 'Exit tour ✕' : 'Resume tour'}
        </button>
        <CheckBadge />
        <span className="ve-synthetic">Synthetic data</span>
        <span className={`ve-boot ve-boot-${boot.state}`} data-testid="boot">
          {boot.text}
        </span>
        <div className="ve-about" data-testid="about">
          <h2>
            {current.title} <small>{MODE[current.mode]}</small>
          </h2>
          <p>
            {current.narration}{' '}
            {(step === 7 || current.id === 'model-run') && (
              <button
                type="button"
                className="ve-explain"
                data-testid="explain-order"
                onClick={() => setTour({ popup: 'order' })}
              >
                ▶ Show how the order is worked out
              </button>
            )}
          </p>
        </div>
      </header>
      <nav className="ve-panes">
        {PANES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={pane === id ? 've-selected' : undefined}
            onClick={() => setTour({ pane: id })}
          >
            {label}
          </button>
        ))}
      </nav>
      <section className="ve-narration" aria-label="What this step observed">
        {error && (
          <p className="ve-bad" data-testid="step-error">
            This step failed: {error}
          </p>
        )}
        <Facts />
        <ArrowHere />
        <StepChecks />
        {ended && !busy && PROCESSES.some((p) => canStart(p.id, { visited, step, busy })) && (
          <p className="ve-hint">
            This process has ended. Choose another above; each starts from the trip as it now
            stands.
          </p>
        )}
        {!touring && (
          <p className="ve-hint">
            You have left the tour: the log shows everything observed so far.
          </p>
        )}
        {step === 0 && (
          <p className="ve-hint">
            This runs the system’s logic, not the product: it does not show Windows, packaging, the
            launcher or the PC’s speed, and its Python libraries are the browser builds.
          </p>
        )}
      </section>
      <Diagram />
      <Placeholders />
      <InspectorPane />
      <Log />
      <OrderPopup />
    </div>
  );
}
