/**
 * Rails shell prototype: one time strip along the bottom. A slim lane per context on its
 * own trip's span, and the replay controls once, beside the lanes, because one master
 * clock drives every context (FR-41).
 */
import { useStore } from '../../state/store';
import { OverviewCanvas, ReplayControls, useContextWindow } from '../TimeBar';
import type { Context } from '../../state/store';
import { formatDuration, formatTime } from '../../util/format';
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

export function TimeStrip() {
  const contexts = useStore((s) => s.view.contexts);
  return (
    <div className="timebar rails-strip" data-tour="app-timebar">
      <div className="strip-lanes">
        {contexts.map((c) => (
          <Lane key={c.id} ctx={c} />
        ))}
      </div>
      <ReplayControls />
    </div>
  );
}
