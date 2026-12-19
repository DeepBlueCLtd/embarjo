/**
 * Status panel (FR-51), opened from the footer: server, running job and queue (with
 * cancel, FR-09), recent model failures, disk space and missing paths; plus the import
 * summary (FR-08) and keep/discard for partial builds (FR-10).
 */
import { useState } from 'react';
import { cancelJob, executeSync } from '../api/api';
import { nudge, refreshCatalogue } from '../app/sync';
import { useStore } from '../state/store';
import { formatBytes, formatTime } from '../util/format';
import { Dialog } from './Dialog';
import { openDataset } from './actions';
import { PRESETS, applyPreset } from './presets';
import { useUi } from './ui';

const MISSING_KIND = {
  script: 'Model script',
  trip_folder: 'Trip folder',
  climatology: 'Installed climatology',
} as const;

export function StatusPanel() {
  const open = useUi((s) => s.statusOpen);
  const summaryFor = useUi((s) => s.summaryFor);
  const session = useStore((s) => s.session);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const close = () => useUi.setState({ statusOpen: false, summaryFor: null, focusAttention: null });
  const st = session.status;
  const dismiss = (id: string) =>
    useStore
      .getState()
      .setSession((s) => ({ ...s, attention: s.attention.filter((a) => a.id !== id) }));
  const resolve = async (dataset: string, choice: 'keep' | 'discard') => {
    setBusy(true);
    try {
      await executeSync('build-resolve', { dataset, choice });
      await refreshCatalogue();
      nudge();
    } catch (e) {
      useStore.getState().notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const summary = session.datasets.find((d) => d.id === summaryFor)?.properties;
  return (
    <Dialog title="Status" onClose={close} wide testId="status-panel">
      <section className="status-grid">
        <div>
          <h3>Server</h3>
          <p className={session.serverUp ? 'ok' : 'bad'}>
            {session.serverUp ? 'Up' : 'Not responding'}
          </p>
          <p>Free disk: {st ? formatBytes(st.free_disk_bytes) : '—'}</p>
        </div>
        <div>
          <h3>Running job</h3>
          {st?.running_job ? (
            <div className="job">
              <div>
                {st.running_job.processID} · {st.running_job.dataset}
              </div>
              <progress max={100} value={st.running_job.progress} />
              <div className="muted">{st.running_job.message}</div>
              <button onClick={() => void cancelJob(st.running_job!.jobID).then(nudge)}>
                Cancel
              </button>
            </div>
          ) : (
            <p className="muted">None</p>
          )}
          <h3>Queue</h3>
          {st?.queued_jobs.length ? (
            <ul>
              {st.queued_jobs.map((j) => (
                <li key={j.jobID}>
                  {j.processID} · {j.dataset}{' '}
                  <button onClick={() => void cancelJob(j.jobID).then(nudge)}>Cancel</button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Empty</p>
          )}
        </div>
        <div>
          <h3>Recent model failures</h3>
          {st?.recent_model_failures.length ? (
            <ul>
              {st.recent_model_failures.map((f, i) => (
                <li key={i}>
                  <b>{f.model}</b> on {f.dataset} at {formatTime(Date.parse(f.time) / 1000)}:{' '}
                  {f.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None</p>
          )}
          {st?.missing_paths.length ? (
            <>
              <h3>Missing paths</h3>
              <ul>
                {st.missing_paths.map((m) => (
                  <li key={m.path}>
                    {MISSING_KIND[m.kind]} {m.path} ({m.owner})
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </section>
      <section>
        <h3>Needs attention</h3>
        {session.attention.length === 0 && <p className="muted">Nothing.</p>}
        <ul className="attention-list">
          {session.attention.map((a) => (
            <li key={a.id} className={a.kind}>
              <span>{a.message}</span>
              {a.kind === 'pending' && a.dataset && (
                <>
                  <button disabled={busy} onClick={() => void resolve(a.dataset!, 'keep')}>
                    Keep partial build
                  </button>
                  <button disabled={busy} onClick={() => void resolve(a.dataset!, 'discard')}>
                    Discard
                  </button>
                </>
              )}
              {a.kind !== 'pending' && a.dataset && (
                <button onClick={() => useUi.setState({ summaryFor: a.dataset })}>Summary</button>
              )}
              {a.kind !== 'pending' && <button onClick={() => dismiss(a.id)}>Dismiss</button>}
            </li>
          ))}
        </ul>
      </section>
      {summary && (
        <section className="import-summary" data-testid="import-summary">
          <h3>Import summary: {summary.label}</h3>
          <p>
            Status {summary.status}
            {summary.stale ? ' · stale' : ''} ·{' '}
            {summary.time_start
              ? `${formatTime(Date.parse(summary.time_start) / 1000)} – ${formatTime(Date.parse(summary.time_end!) / 1000)}`
              : 'no data'}
          </p>
          <p>
            Files: {summary.files.map((s) => `${s.sensor} ${s.files.length}`).join(', ')} · Exact
            repeats dropped: {summary.dropped_repeats.length} · Quarantined rows:{' '}
            {summary.quarantined.length}
          </p>
          {summary.quarantined.length > 0 && (
            <table className="small">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Line</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {summary.quarantined.map((q, i) => (
                  <tr key={i}>
                    <td>{q.file}</td>
                    <td>{q.line}</td>
                    <td>{q.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p>
            Models:{' '}
            {summary.models.map((m) => `${m.name} ${m.version} (${m.outcome})`).join(', ') ||
              'none'}
          </p>
          {(summary.status === 'ready' || summary.status === 'partial') && (
            <div className="row">
              <span>Open with preset:</span>
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    applyPreset(p, summary.id);
                    close();
                  }}
                >
                  {p.name}
                </button>
              ))}
              <button
                onClick={() => {
                  openDataset(summary.id);
                  close();
                }}
              >
                Open in current layout
              </button>
            </div>
          )}
        </section>
      )}
    </Dialog>
  );
}
