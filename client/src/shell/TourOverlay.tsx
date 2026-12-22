/** Renders the active tour step over its target (FR-40). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { endTour, stepTour, tourTarget, useTour } from '../tours/tour';

export function TourOverlay() {
  const active = useTour((s) => s.active);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = active?.steps[active.index];
  useEffect(() => {
    if (!step || !active) return;
    const update = () => setRect(tourTarget(step, active.scope)?.getBoundingClientRect() ?? null);
    update();
    const t = setInterval(update, 300);
    return () => clearInterval(t);
  }, [step, active]);
  // Keep the whole card on screen whatever its length: measure it, then clamp.
  const card = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(180);
  useLayoutEffect(() => {
    const h = card.current?.offsetHeight;
    if (h && h !== cardHeight) setCardHeight(h);
  }, [step, rect, cardHeight]);
  if (!active || !step) return null;
  const top = rect
    ? Math.max(10, Math.min(rect.bottom + 10, window.innerHeight - cardHeight - 10))
    : window.innerHeight / 2 - 80;
  const left = rect
    ? Math.min(Math.max(rect.left, 10), window.innerWidth - 380)
    : window.innerWidth / 2 - 180;
  return (
    <div className="tour-layer" data-testid="tour">
      {rect && (
        <div
          className="tour-highlight"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      )}
      <div
        ref={card}
        className="tour-card"
        style={{ top, left }}
        role="dialog"
        aria-label="Tour"
        data-target-found={rect ? 'yes' : 'no'}
      >
        <div className="tour-count">
          {active.index + 1} / {active.steps.length}
        </div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>
        <div className="row">
          <button onClick={() => endTour()}>Close</button>
          <span className="spacer" />
          <button disabled={active.index === 0} onClick={() => stepTour(-1)}>
            Back
          </button>
          <button className="primary" onClick={() => stepTour(1)}>
            {active.index === active.steps.length - 1 ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
