/**
 * Rails shell prototype: the Datasets browser. Choosing what to look at is separate from
 * analysing it, so the catalogue is not a panel. The browser lists every dataset the
 * backend reports with its state; loading one makes it available in the context
 * dropdowns. Opened with the Load data button at the top of the Contexts panel.
 */
import type { DatasetProperties } from '@embarjo/contracts';
import { useMemo, useState } from 'react';
import { DatasetRow } from '../../panels/datasets';
import { loadedDatasets, useStore } from '../../state/store';
import { formatBytes, formatDuration, formatTime } from '../../util/format';
import { openDataset } from '../actions';
import { useUi } from '../ui';
import { contextLetter } from './Rail';

type Tone = 'ok' | 'warn' | 'bad' | 'busy' | 'off';

/** The build state of a dataset in the analyst's words. */
export function buildState(d: DatasetProperties): { text: string; tone: Tone } {
  if (d.status === 'deleted_annotations_retained')
    return { text: 'Deleted, annotations kept', tone: 'off' };
  if (d.status === 'failed') return { text: 'Failed', tone: 'bad' };
  if (d.status === 'ready' || d.status === 'partial') {
    if (d.pending_resolution) return { text: 'Keep or discard?', tone: 'warn' };
    if (d.stale) return { text: 'Stale', tone: 'warn' };
    return d.status === 'partial'
      ? { text: 'Partial', tone: 'warn' }
      : { text: 'Current', tone: 'ok' };
  }
  return { text: 'Building', tone: 'busy' };
}

const FILTERS = ['All', 'Loaded', 'Not loaded', 'Stale', 'Needs attention'] as const;
type Filter = (typeof FILTERS)[number];

const viewable = (d: DatasetProperties) => d.status === 'ready' || d.status === 'partial';
const seconds = (t: string | null) => (t ? Date.parse(t) / 1000 : null);

export function DatasetsBrowser() {
  const datasets = useStore((s) => s.session.datasets);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const tz = useStore((s) => s.prefs.timeZone);
  const [filter, setFilter] = useState<Filter>('All');
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const loaded = useMemo(() => loadedDatasets(view), [view]);
  const usedBy = (id: string) => view.contexts.filter((c) => c.dataset === id);

  const rows = datasets
    .map((f) => f.properties)
    .filter((d) => {
      const state = buildState(d);
      if (text && !`${d.label} ${d.source_folder}`.toLowerCase().includes(text.toLowerCase()))
        return false;
      if (filter === 'Loaded') return loaded.includes(d.id);
      if (filter === 'Not loaded') return !loaded.includes(d.id);
      if (filter === 'Stale') return d.stale;
      if (filter === 'Needs attention')
        return state.tone === 'warn' || state.tone === 'bad' || !d.sources_present;
      return true;
    })
    .sort((a, b) => (seconds(b.time_start) ?? 0) - (seconds(a.time_start) ?? 0));
  const detail = datasets.find((f) => f.id === picked)?.properties ?? rows[0] ?? null;

  const load = (d: DatasetProperties) => {
    setView((v) => ({ ...v, loaded: [...new Set([...(v.loaded ?? []), d.id])] }));
    // The first dataset loaded goes straight into the first context, ready to analyse.
    const first = useStore.getState().view.contexts[0];
    if (first && !first.dataset) openDataset(d.id, first.id);
  };
  const unload = (d: DatasetProperties) =>
    setView((v) => ({ ...v, loaded: (v.loaded ?? []).filter((x) => x !== d.id) }));

  return (
    <div className="rails-page datasets-browser" data-testid="datasets-browser">
      <header className="db-head">
        <div>
          <h2>Datasets</h2>
          <p className="muted">
            {datasets.length} in the datasets folder · {loaded.length} loaded ·{' '}
            {datasets.filter((f) => f.properties.stale).length} stale. Load a dataset to make it
            available in the context dropdowns.
          </p>
        </div>
        <span className="spacer" />
        <button onClick={() => useUi.setState({ importOpen: true })} data-tour="datasets-import">
          Import a new trip…
        </button>
        <button className="primary" onClick={() => useUi.setState({ railsPage: 'workspace' })}>
          Done
        </button>
      </header>
      <div className="db-tools">
        <input
          type="search"
          placeholder="Search by label or folder"
          aria-label="Search datasets"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="db-filters" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f}
              className={filter === f ? 'on' : ''}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      <div className="db-body">
        <div className="db-list">
          <table>
            <thead>
              <tr>
                <th>Dataset</th>
                <th>State</th>
                <th>Recorded ({tz})</th>
                <th>Length</th>
                <th>Packs</th>
                <th>Size</th>
                <th aria-label="Load" />
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const state = buildState(d);
                const isLoaded = loaded.includes(d.id);
                const used = usedBy(d.id);
                const t0 = seconds(d.time_start);
                const t1 = seconds(d.time_end);
                return (
                  <tr
                    key={d.id}
                    className={detail?.id === d.id ? 'picked' : ''}
                    onClick={() => setPicked(d.id)}
                    data-testid={`db-row-${d.id}`}
                  >
                    <td>
                      <b>{d.label}</b>
                      <div className="muted small">{d.source_folder}</div>
                    </td>
                    <td>
                      <span className={`db-state ${isLoaded ? 'loaded' : 'unloaded'}`}>
                        {isLoaded ? 'Loaded' : 'Not loaded'}
                      </span>
                      <span className={`db-state tone-${state.tone}`}>{state.text}</span>
                      {!d.sources_present && (
                        <span className="db-state tone-bad">Sources missing</span>
                      )}
                    </td>
                    <td>{t0 !== null ? formatTime(t0, tz) : '—'}</td>
                    <td>{t0 !== null && t1 !== null ? formatDuration(t1 - t0) : '—'}</td>
                    <td>{d.files.length}</td>
                    <td>{formatBytes(d.size_bytes)}</td>
                    <td className="db-action">
                      {isLoaded ? (
                        <button
                          disabled={used.length > 0}
                          title={
                            used.length
                              ? `In use by ${used.map((c) => c.name).join(', ')}`
                              : 'Remove from the context dropdowns'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            unload(d);
                          }}
                        >
                          {used.length
                            ? `In ${used.map((c) => contextLetter(c)).join(', ')}`
                            : 'Unload'}
                        </button>
                      ) : (
                        <button
                          className="primary"
                          disabled={!viewable(d)}
                          title={viewable(d) ? 'Make it available to contexts' : 'Not built yet'}
                          onClick={(e) => {
                            e.stopPropagation();
                            load(d);
                          }}
                        >
                          Load
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="empty-state">
              {datasets.length === 0
                ? 'No datasets yet. Import a trip folder to build the first one.'
                : 'No dataset matches.'}
            </p>
          )}
        </div>
        {detail && (
          <aside className="db-detail" aria-label={`${detail.label} details`}>
            <h3>{detail.label}</h3>
            <dl>
              <dt>Sensor packs</dt>
              <dd>
                {detail.packs.length
                  ? detail.packs.map((p) => (
                      <div key={p.id}>
                        {p.id}: {p.rows.toLocaleString()} rows
                        {p.time_start && p.time_end
                          ? `, ${formatDuration((Date.parse(p.time_end) - Date.parse(p.time_start)) / 1000)}`
                          : ''}
                      </div>
                    ))
                  : '—'}
              </dd>
              <dt>Source files</dt>
              <dd>{detail.files.map((s) => `${s.pack} ${s.files.length}`).join(' · ') || '—'}</dd>
              <dt>Rows set aside</dt>
              <dd>
                {detail.quarantined.length} quarantined · {detail.dropped_repeats.length} repeats
                dropped
              </dd>
              <dt>Run variants</dt>
              <dd>{detail.variants.map((v) => v.label).join(', ') || 'Full run only'}</dd>
              <dt>Built with</dt>
              <dd>
                format {detail.format_version} · mapping {detail.mapping_version} · climatology{' '}
                {detail.climatology_version}
              </dd>
            </dl>
            <h4>Manage</h4>
            <ul className="dataset-list">
              <DatasetRow d={detail} manageOnly />
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}
