/** The live specification checks, as the reader sees them. */
import { useEffect } from 'react';
import { useData } from '@client/data/dataLayer';
import { contextFilter, useStore } from '@client/state/store';
import { judge, ruleLink, type Observed, type Result } from './checks';
import { CONTEXT } from './run';
import { openInspector, setTour, useTour, visible } from './state';
import { STEPS } from './steps';

const epoch = (iso: string | null | undefined) => (iso ? Date.parse(iso) / 1000 : NaN);

/** Judge the checks again whenever something they look at has changed. */
export function useChecks(): void {
  const events = useTour((s) => s.events);
  const step = useTour((s) => s.step);
  const touring = useTour((s) => s.touring);
  const facts = useTour((s) => s.facts);
  const view = useStore((s) => s.view);
  const session = useStore((s) => s.session);
  const needs = useData((s) => s.needs);
  const data = useData((s) => s.byContext[CONTEXT]);
  useEffect(() => {
    const ctx = view.contexts.find((c) => c.id === CONTEXT);
    const dataset = session.datasets.find((d) => d.id === facts.dataset)?.properties;
    const observed: Observed = {
      events: visible({ events, step, touring }),
      preview: facts.preview,
      job: facts.job,
      client: {
        queryables: (facts.dataset && session.queryables[facts.dataset]) || null,
        datasetStatus: dataset?.status ?? null,
        window: ctx?.window ?? null,
        span: dataset ? [epoch(dataset.time_start), epoch(dataset.time_end)] : null,
        filtered: contextFilter(view, CONTEXT) !== null,
        needs: [...new Set(Object.values(needs).flatMap((n) => n.params))],
        matched: data && !data.loading && data.result ? data.result.matched : null,
      },
    };
    let live = true;
    void judge(observed, step).then((checks) => live && setTour({ checks }));
    return () => void (live = false);
  }, [events, step, touring, facts, view, session, needs, data]);
}

const mark = (r: Result) => (r.outcome === null ? '…' : r.outcome.pass ? '✓' : '✗');
const tone = (r: Result) =>
  r.outcome === null ? 've-wait' : r.outcome.pass ? 've-pass' : 've-fail';

function Row({ r, withStep }: { r: Result; withStep: boolean }) {
  return (
    <li className={tone(r)} data-check={r.check.rule} data-outcome={mark(r)}>
      <b>{mark(r)}</b>{' '}
      <a href={ruleLink(r.check)} target="_blank" rel="noreferrer" title="Open the rule’s text">
        {r.check.rule}
      </a>{' '}
      {withStep && <small>step {r.check.step}</small>} {r.check.looks}
      <br />
      <span>{r.outcome ? `Seen: ${r.outcome.seen}` : 'Not yet shown by the tour.'}</span>
    </li>
  );
}

/** Beside the narration: the checks of the current step. */
export function StepChecks() {
  const step = useTour((s) => s.step);
  const checks = useTour((s) => s.checks).filter((r) => r.check.step === step);
  if (checks.length === 0) return null;
  return (
    <ul className="ve-checks" aria-label="Specification checks for this step">
      {checks.map((r) => (
        <Row key={r.check.rule} r={r} withStep={false} />
      ))}
    </ul>
  );
}

/** In the process bar: how the checks stand. */
export function CheckBadge() {
  const checks = useTour((s) => s.checks);
  const passed = checks.filter((r) => r.outcome?.pass).length;
  const failed = checks.filter((r) => r.outcome && !r.outcome.pass).length;
  return (
    <button
      type="button"
      className={`ve-badge${failed ? ' ve-badge-fail' : ''}`}
      data-testid="checks"
      data-passed={passed}
      data-failed={failed}
      onClick={() => openInspector({ tab: 'checks' })}
    >
      Checks {passed} ✓{failed > 0 && ` · ${failed} ✗`}
    </button>
  );
}

/** In the inspector: every check reached so far, by step. */
export function AllChecks() {
  const checks = useTour((s) => s.checks);
  if (checks.length === 0)
    return <p className="ve-empty">Checks appear as the tour reaches the steps they belong to.</p>;
  return (
    <>
      <p className="ve-meta">
        Each check looks only at what the tour has observed and cites one rule of the system
        specification. Press a rule to read its text on the project site.
      </p>
      <ul className="ve-checks">
        {checks.map((r) => (
          <Row key={r.check.rule} r={r} withStep />
        ))}
      </ul>
      <p className="ve-hint">
        Steps without a check yet:{' '}
        {STEPS.filter(
          (s) =>
            s.n > 0 &&
            !checks.some((r) => r.check.step === s.n) &&
            s.n <= Math.max(...checks.map((r) => r.check.step)),
        )
          .map((s) => s.n)
          .join(', ') || 'none'}
        .
      </p>
    </>
  );
}
