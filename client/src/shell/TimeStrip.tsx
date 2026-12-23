/**
 * one time strip along the bottom. A slim lane per context on its
 * own trip's span, and the replay controls once, beside the lanes, because one master
 * clock drives every context (FR-41).
 */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { keepsWheel, panWindow, positionAt, wheelAction, wheelContext } from './stripGestures';
import { contextWindow, OverviewCanvas, ReplayControls, useContextWindow } from './TimeBar';
import type { Context } from '../state/store';
import { formatDuration, formatTime } from '../util/format';
import { contextLetter } from './Rail';

function Lane({ ctx }: { ctx: Context }) {
  const { span, window } = useContextWindow(ctx);
  const tz = useStore((s) => s.prefs.timeZone);
  return (
    <div className="strip-lane">
      <span className="strip-tag" style={{ borderColor: ctx.colour, color: ctx.colour }}>
        {contextLetter(ctx)}
      </span>
      {span ? <OverviewCanvas ctx={ctx} /> : <span className="muted strip-empty">no dataset</span>}
      <span className="muted small strip-when">
        {window ? `${formatTime(window[0], tz)} · ${formatDuration(window[1] - window[0])}` : ''}
      </span>
    </div>
  );
}

/**
 * The wheel belongs to time, wherever the pointer is (FR-30): a plain turn pans a
 * context's window, with Ctrl (or Cmd) it zooms, and with Shift it moves the current time. Over a lane or a panel it moves that
 * one's context, elsewhere the first; over a lane it zooms about the pointer, elsewhere
 * about the window's middle. The map, pop-ups, dialogs and anything that scrolls keep the
 * wheel. A native listener, so that the page does not zoom or scroll as well.
 */
function useWheelForTime(): void {
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const action = wheelAction(e);
      if (!action || !target?.closest('.app') || keepsWheel(target)) return;
      e.preventDefault();
      const under = target.closest<HTMLElement>('[data-context-id]');
      const ctx = wheelContext(useStore.getState().view.contexts, under?.dataset.contextId ?? null);
      if (!ctx) return;
      const { span, window, editable, setWindow, zoom, position } = contextWindow(ctx);
      if (!span || !window) return;
      if ('step' in action) {
        // Replay is not undoable, however it is moved.
        const to = positionAt(window[0] + position + action.step * (window[1] - window[0]), window);
        return useStore
          .getState()
          .setView((v) => ({ ...v, replay: { ...v.replay, position: to } }), false);
      }
      if (!editable) return;
      if ('pan' in action)
        return setWindow(panWindow(window, span, action.pan * (window[1] - window[0])));
      const lane = target.closest<HTMLElement>('canvas.overview');
      const r = lane?.getBoundingClientRect();
      zoom(
        action.zoom,
        r ? span[0] + ((e.clientX - r.left) / r.width) * (span[1] - span[0]) : undefined,
      );
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);
}

export function TimeStrip() {
  useWheelForTime();
  const contexts = useStore((s) => s.view.contexts);
  return (
    <div className="timebar time-strip" data-tour="app-timebar">
      <div className="strip-lanes">
        {contexts.map((c) => (
          <Lane key={c.id} ctx={c} />
        ))}
      </div>
      <ReplayControls />
    </div>
  );
}
