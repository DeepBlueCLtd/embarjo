/** The message log: everything observed at the five taps, up to the current step. */
import { useEffect, useMemo, useRef } from 'react';
import { openInspector, setTour, useTour, useVisible } from './state';
import { place, PROCESSES, STEPS } from './steps';
import { clock, describe, tapOf, TAPS } from './trace';

/** A step as the log names it: process number, then the step within it. */
const label = (step: number) =>
  `${PROCESSES.findIndex((p) => p.id === STEPS[step]!.process) + 1}.${place(step).index}`;

export function Log() {
  const events = useVisible();
  const taps = useTour((s) => s.taps);
  const selected = useTour((s) => (s.inspector.tab === 'message' ? s.inspector.id : null));
  const shown = useMemo(
    () =>
      events
        .filter((e) => taps[tapOf(e)])
        .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
    [events, taps],
  );
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown.length]);
  return (
    <section className="ve-log" aria-label="Messages">
      <header>
        <h3>Messages</h3>
        {TAPS.map((t) => (
          <label key={t.id} className={`ve-tap ve-tap-${t.id}`}>
            <input
              type="checkbox"
              checked={taps[t.id]}
              onChange={(e) => setTour({ taps: { ...taps, [t.id]: e.target.checked } })}
            />
            {t.label}
          </label>
        ))}
        <span className="ve-count" data-testid="message-count">
          {shown.length} shown
        </span>
      </header>
      <div className="ve-lines" ref={box}>
        {shown.length === 0 && <p className="ve-empty">No messages yet. Press Next.</p>}
        {shown.map((e) => (
          <button
            key={e.id}
            type="button"
            className={`ve-line ve-tap-${tapOf(e)}${e.id === selected ? ' ve-selected' : ''}`}
            onClick={() => openInspector({ tab: 'message', id: e.id })}
          >
            <time>{clock(e)}</time>
            <em>{label(e.step)}</em>
            <span>{describe(e)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
