/**
 * Datasets panel (FR-11, FR-13, FR-14, FR-28): the catalogue with each trip's state,
 * open, relabel, delete, rebuild now or later, keep or discard, cold-start variants.
 */
import { useState } from 'react';
import type { DatasetProperties } from '@embarjo/contracts';
import { execute, executeSync } from '../../api/api';
import { nudge, refreshCatalogue } from '../../app/sync';
import { useStore } from '../../state/store';
import { openDataset } from '../../shell/actions';
import { useUi } from '../../shell/ui';
import { formatBytes, formatTime, parseIsoTime } from '../../util/format';
import type { PanelDefinition, PanelProps } from '../registry';

const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');

async function run(action: () => Promise<unknown>): Promise<void> {
  try {
    await action();
    await refreshCatalogue();
    nudge();
  } catch (e) {
    useStore.getState().notify('error', (e as Error).message);
  }
}

function ColdStart({ d, onDone }: { d: DatasetProperties; onDone: () => void }) {
  const t0 = Date.parse(d.time_start!) / 1000;
  const [start, setStart] = useState(formatTime(t0 + 3600, 'UTC'));
  const [hours, setHours] = useState(3);
  const [label, setLabel] = useState('Cold start');
  return (
    <div className="inline-form" data-testid="cold-start-form">
      <label>
        Start{' '}
        <input
          value={start}
          onChange={(e) => setStart(e.target.value)}
          aria-label="Cold start time (UTC)"
        />
      </label>
      <label>
        Window{' '}
        <input
          type="number"
          min={1}
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
          aria-label="Window length in hours"
        />{' '}
        h
      </label>
      <label>
        Label{' '}
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="Variant label"
        />
      </label>
      <button
        className="primary"
        onClick={() => {
          const s = parseIsoTime(start);
          if (Number.isNaN(s))
            return useStore.getState().notify('error', 'Cold start time is not a valid UTC time');
          void run(() =>
            execute('cold-start-run', {
              dataset: d.id,
              start_time: iso(s),
              window: [iso(s), iso(s + hours * 3600)],
              label,
            }),
          ).then(onDone);
        }}
      >
        Run models from a cold start
      </button>
      <button onClick={onDone}>Cancel</button>
    </div>
  );
}

/** One trip with its state and actions. `manageOnly` leaves out the Open in context buttons. */
export function DatasetRow({ d, manageOnly }: { d: DatasetProperties; manageOnly?: boolean }) {
  const [mode, setMode] = useState<'none' | 'relabel' | 'delete' | 'cold'>('none');
  const [label, setLabel] = useState(d.label);
  const status = useStore((s) => s.session.status);
  const job =
    status?.running_job?.dataset === d.id
      ? status.running_job
      : status?.queued_jobs.find((j) => j.dataset === d.id);
  const contexts = useStore((s) => s.view.contexts);
  const viewable = d.status === 'ready' || d.status === 'partial';
  return (
    <li className={`dataset status-${d.status}`} data-testid={`dataset-${d.id}`}>
      <div className="row">
        <b className="grow">{d.label}</b>
        <span className={`badge ${d.status}`}>
          {d.status === 'deleted_annotations_retained' ? 'deleted, annotations retained' : d.status}
        </span>
        {d.stale && <span className="badge stale">stale</span>}
        {d.pending_resolution && <span className="badge pending">awaiting keep/discard</span>}
        {!d.sources_present && (
          <span className="badge failed" title="Rebuilds are refused until the files are back">
            sources missing
          </span>
        )}
      </div>
      <div className="muted small">
        {d.time_start
          ? `${formatTime(Date.parse(d.time_start) / 1000)} – ${formatTime(Date.parse(d.time_end!) / 1000)}`
          : 'not built'}{' '}
        · {d.source_folder} · {formatBytes(d.size_bytes)} ·{' '}
        {d.files.map((s) => `${s.pack} ${s.files.length} files`).join(', ')}
      </div>
      {d.models.length > 0 && (
        <div className="muted small">
          Models:{' '}
          {d.models
            .map((m) => `${m.name} ${m.version}${m.outcome !== 'ok' ? ` (${m.outcome})` : ''}`)
            .join(', ')}{' '}
          · mapping {d.mapping_version} · climatology {d.climatology_version}
        </div>
      )}
      {job && (
        <div className="row small">
          {job.status === 'running' ? (
            <progress max={100} value={job.progress} />
          ) : (
            <span>queued</span>
          )}{' '}
          {job.message}
        </div>
      )}
      <div className="row actions">
        {viewable &&
          !manageOnly &&
          contexts.map((c) => (
            <button
              key={c.id}
              onClick={() => openDataset(d.id, c.id)}
              title={`Open in ${c.name}`}
              style={{ borderColor: c.colour }}
            >
              Open in {c.name}
            </button>
          ))}
        {d.stale && viewable && (
          <>
            <button
              className="primary"
              onClick={() => void run(() => execute('dataset-rebuild', { dataset: d.id }))}
            >
              Rebuild now
            </button>
            <span className="muted small">or later: it stays viewable</span>
          </>
        )}
        {!d.stale && viewable && (
          <button onClick={() => void run(() => execute('dataset-rebuild', { dataset: d.id }))}>
            Rebuild
          </button>
        )}
        {d.pending_resolution && (
          <>
            <button
              onClick={() =>
                void run(() => executeSync('build-resolve', { dataset: d.id, choice: 'keep' }))
              }
            >
              Keep partial build
            </button>
            <button
              onClick={() =>
                void run(() => executeSync('build-resolve', { dataset: d.id, choice: 'discard' }))
              }
            >
              Discard
            </button>
          </>
        )}
        {viewable && <button onClick={() => setMode('cold')}>Cold start…</button>}
        {d.status !== 'deleted_annotations_retained' && (
          <button onClick={() => setMode('relabel')}>Relabel</button>
        )}
        {d.status !== 'deleted_annotations_retained' && !job && (
          <button onClick={() => setMode('delete')}>Delete…</button>
        )}
        {(d.status === 'ready' || d.status === 'partial' || d.status === 'failed') && (
          <button onClick={() => useUi.setState({ statusOpen: true, summaryFor: d.id })}>
            Summary
          </button>
        )}
      </div>
      {mode === 'relabel' && (
        <div className="inline-form">
          <input value={label} onChange={(e) => setLabel(e.target.value)} aria-label="New label" />
          <button
            className="primary"
            onClick={() =>
              void run(() => executeSync('dataset-relabel', { dataset: d.id, label })).then(() =>
                setMode('none'),
              )
            }
          >
            Save
          </button>
          <button onClick={() => setMode('none')}>Cancel</button>
        </div>
      )}
      {mode === 'delete' && (
        <div className="inline-form confirm">
          <span>
            Delete the dataset file? Manual annotations are kept and reattach if the trip is
            imported again.
          </span>
          <button
            className="danger"
            onClick={() =>
              void run(() => executeSync('dataset-delete', { dataset: d.id })).then(() =>
                setMode('none'),
              )
            }
          >
            Delete
          </button>
          <button onClick={() => setMode('none')}>Cancel</button>
        </div>
      )}
      {mode === 'cold' && <ColdStart d={d} onDone={() => setMode('none')} />}
      {d.variants.length > 0 && (
        <ul className="variants">
          {d.variants.map((v) => (
            <li key={v.id}>
              Variant “{v.label}” from {formatTime(Date.parse(v.start_time) / 1000)}{' '}
              <button
                onClick={() =>
                  void run(() => executeSync('variant-delete', { dataset: d.id, variant: v.id }))
                }
              >
                Delete variant
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function DatasetsPanel(_props: PanelProps) {
  const datasets = useStore((s) => s.session.datasets);
  return (
    <div className="datasets-panel">
      <div className="panel-toolbar" data-tour="datasets-toolbar">
        <b>{datasets.length} trips</b>
        <span className="spacer" />
        <button
          className="primary"
          onClick={() => useUi.setState({ importOpen: true })}
          data-tour="datasets-import"
        >
          Import trip…
        </button>
      </div>
      {datasets.length === 0 && (
        <p className="empty-state" data-tour="datasets-list">
          No trips yet. Import a trip folder to start.
        </p>
      )}
      <ul className="dataset-list" data-tour="datasets-list">
        {datasets.map((f) => (
          <DatasetRow key={f.id} d={f.properties} />
        ))}
      </ul>
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'datasets',
  icon: 'M2 3.5h12v3H2zM2 9.5h12v3H2z',
  title: 'Datasets',
  description: 'The trip catalogue: open, relabel, delete, rebuild, cold start',
  component: DatasetsPanel,
  usesContext: false,
  tour: [
    {
      target: 'datasets-list',
      title: 'The catalogue',
      body: 'Each imported trip with its state: ready, partial, stale, building, failed, or deleted with annotations retained.',
    },
    {
      target: 'datasets-import',
      title: 'Import',
      body: 'Import another trip folder. A preview shows files, gaps and quarantined rows before anything is imported.',
    },
    {
      target: 'panel-help',
      title: 'Stale datasets',
      body: 'After a model, mapping or climatology change, datasets are marked stale but stay viewable. You choose Rebuild now or later.',
    },
  ],
};
