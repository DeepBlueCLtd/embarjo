/**
 * Visible error notices (FR-53): every client error shows a short message the analyst can
 * copy into the feedback table; details stay in the browser console.
 */
import { useStore } from '../state/store';

export function Notices() {
  const notices = useStore((s) => s.session.notices);
  const dismiss = useStore((s) => s.dismiss);
  return (
    <div className="notices" aria-live="polite">
      {notices.map((n) => (
        <div
          key={n.id}
          className={`notice ${n.kind}`}
          role={n.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="msg">{n.message}</span>
          <button
            onClick={() =>
              void navigator.clipboard?.writeText(`${new Date().toISOString()} ${n.message}`)
            }
            title="Copy for the feedback table"
          >
            Copy
          </button>
          <button onClick={() => dismiss(n.id)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

/** Route uncaught errors to a visible notice. */
export function installErrorHandlers(): void {
  window.addEventListener('error', (e) =>
    useStore.getState().notify('error', `Unexpected error: ${e.message}`),
  );
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as { message?: string } | undefined;
    useStore.getState().notify('error', `Unexpected error: ${r?.message ?? String(e.reason)}`);
  });
}
