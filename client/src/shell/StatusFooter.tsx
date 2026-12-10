/**
 * Status footer (FR-50): app version, dataset, window, context, preset and time zone,
 * always visible. It changes colour when something needs attention, and opens the
 * status panel (FR-51).
 */
import { useStore, effectiveWindow } from '../state/store';
import { formatTime } from '../util/format';
import { useUi } from './ui';

declare const __APP_VERSION__: string;
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export function footerText(): string {
  const { view, session, prefs } = useStore.getState();
  const ctx = view.contexts[0];
  const d = session.datasets.find((f) => f.id === ctx?.dataset);
  const w = ctx ? effectiveWindow(view, ctx) : null;
  return [
    `UUV Display Retrofit ${APP_VERSION}`,
    `Dataset: ${d?.properties.label ?? '—'}`,
    `Window: ${w ? `${formatTime(w[0])} – ${formatTime(w[1])}` : '—'}`,
    `Context: ${ctx?.name ?? '—'}`,
    `Preset: ${session.preset ?? '—'}`,
    `Times: ${prefs.timeZone}`,
  ].join('  ·  ');
}

export function StatusFooter() {
  const view = useStore((s) => s.view);
  const session = useStore((s) => s.session);
  const prefs = useStore((s) => s.prefs);
  const openStatus = () => useUi.setState({ statusOpen: true });
  const ctx = view.contexts[0];
  const d = session.datasets.find((f) => f.id === ctx?.dataset);
  const w = ctx ? effectiveWindow(view, ctx) : null;
  const attention = session.attention.length > 0 || !session.serverUp;
  const running = session.status?.running_job;
  return (
    <footer
      className={`status-footer ${attention ? 'attention' : ''}`}
      data-tour="app-footer"
      role="status"
    >
      <button className="footer-main" onClick={openStatus} title="Open the status panel">
        <span>UUV Display Retrofit {APP_VERSION}</span>
        <span>Dataset: {d?.properties.label ?? '—'}</span>
        <span>Window: {w ? `${formatTime(w[0])} – ${formatTime(w[1])}` : '—'}</span>
        <span>Context: {ctx?.name ?? '—'}</span>
        <span>Preset: {session.preset ?? '—'}</span>
        <span>Times: {prefs.timeZone}</span>
      </button>
      {running && (
        <button className="footer-job" onClick={openStatus}>
          {running.processID}: {running.progress}% {running.message}
        </button>
      )}
      {!session.serverUp && <span className="footer-alert">Server not responding</span>}
      {session.attention.map((a) => (
        <button
          key={a.id}
          className={`footer-alert ${a.kind}`}
          onClick={() =>
            useUi.setState({ statusOpen: true, summaryFor: a.dataset, focusAttention: a.id })
          }
        >
          {a.message}
        </button>
      ))}
    </footer>
  );
}
