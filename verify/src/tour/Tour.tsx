/** The verification page: process bar, system diagram, client flows, inspector, messages. */
import { CheckBadge, StepChecks, useChecks } from './Checks';
import { Diagram } from './Diagram';
import { Facts } from './Facts';
import { InspectorPane } from './Inspector';
import { Log } from './Log';
import { Placeholders } from './Placeholders';
import { next } from './run';
import { setTour, useTour } from './state';
import { LAST, STEPS } from './steps';

const PANES = [
  ['system', 'System'],
  ['client', 'Client'],
  ['inspect', 'Inspect'],
  ['messages', 'Messages'],
] as const;

const MODE = {
  explain: 'explanation',
  live: 'live: real requests are made now',
  reveal: 'as reported by the running build',
} as const;

export function Tour() {
  const step = useTour((s) => s.step);
  const busy = useTour((s) => s.busy);
  const boot = useTour((s) => s.boot);
  const touring = useTour((s) => s.touring);
  const error = useTour((s) => s.error);
  const pane = useTour((s) => s.pane);
  useChecks();
  const current = STEPS[step]!;
  const waiting = busy && boot.state === 'starting';
  return (
    <div className="ve-page" data-pane={pane} data-step={step} data-busy={busy}>
      <header className="ve-bar">
        <h1>Import a trip</h1>
        <p className="ve-where" data-testid="where">
          {step === 0 ? 'Introduction' : `Step ${step} of ${LAST}`} · {current.title}
        </p>
        <button
          type="button"
          className="ve-next"
          disabled={busy || step >= LAST || boot.state === 'failed'}
          onClick={() => void next()}
        >
          {waiting
            ? 'Waiting for the service…'
            : busy
              ? 'Working…'
              : step >= LAST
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
      <section className="ve-narration" aria-label="Narration">
        <h2>
          {current.title} <small>{MODE[current.mode]}</small>
        </h2>
        <p>{current.narration}</p>
        {error && <p className="ve-bad">This step failed: {error}</p>}
        <Facts />
        <StepChecks />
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
    </div>
  );
}
