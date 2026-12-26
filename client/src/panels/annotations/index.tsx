/**
 * Annotations panel (FR-45, FR-46, FR-47, FR-56): a Gantt of temporal annotations over
 * the context's window, a list (including non-temporal ones), create from the current
 * selection, edit and delete manual ones (delete asks first; not undoable, FR-38), model
 * annotations read-only, tag rename and merge, export as CSV or GeoJSON.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TagProperties } from '@embarjo/contracts';
import type { AnnotationFeature } from '../../api/api';
import { deleteAnnotation, executeSync, exportAnnotations, listTags } from '../../api/api';
import { download } from '../../shell/actions';
import { annotateSelection } from '../../shell/AnnotateDialog';
import { textCanvas, usePanelExport } from '../../shell/png';
import { updateContext, useStore } from '../../state/store';
import { formatDuration, formatTime } from '../../util/format';
import { AnnotationEditor } from '../common/AnnotationEditor';
import {
  annotationTimes,
  datasetKeyOf,
  reloadAnnotations,
  useDatasetAnnotations,
} from '../common/annotations';
import { categorical } from '../common/colour';
import { NO_DATASET, setSelection, useContext, useCursor, useWindow } from '../common/view';
import type { PanelDefinition, PanelProps } from '../registry';

const rowOf = (a: AnnotationFeature) =>
  a.properties.source === 'model'
    ? `model: ${a.properties.model}`
    : (a.properties.tags[0] ?? 'untagged');

function TagManager({ onDone, onChanged }: { onDone: () => void; onChanged: () => void }) {
  const [tags, setTags] = useState<TagProperties[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [to, setTo] = useState('');
  const load = () => listTags().then(setTags, () => setTags([]));
  useEffect(() => void load(), []);
  const apply = async () => {
    if (!to.trim() || picked.length === 0) return;
    try {
      if (picked.length === 1) await executeSync('tags-rename', { from: picked[0], to: to.trim() });
      else await executeSync('tags-merge', { from: picked, to: to.trim() });
      useStore
        .getState()
        .notify(
          'info',
          picked.length === 1
            ? `Renamed ${picked[0]} to ${to.trim()}`
            : `Merged ${picked.length} tags into ${to.trim()}`,
        );
      setPicked([]);
      setTo('');
      await load();
      onChanged();
    } catch (e) {
      useStore.getState().notify('error', (e as Error).message);
    }
  };
  return (
    <div className="tag-manager inline-form" data-testid="tag-manager">
      <div className="muted small">Pick one tag to rename, or several to merge.</div>
      <div className="tag-list">
        {tags.map((t) => (
          <label key={t.tag} className="tag">
            <input
              type="checkbox"
              checked={picked.includes(t.tag)}
              onChange={(e) =>
                setPicked(e.target.checked ? [...picked, t.tag] : picked.filter((p) => p !== t.tag))
              }
            />
            {t.tag} <span className="muted">({t.usage_count})</span>
          </label>
        ))}
      </div>
      <label>
        {picked.length > 1 ? 'Merge into' : 'Rename to'}{' '}
        <input value={to} onChange={(e) => setTo(e.target.value)} aria-label="New tag name" />
      </label>
      <button
        className="primary"
        disabled={!to.trim() || picked.length === 0}
        onClick={() => void apply()}
      >
        {picked.length > 1 ? 'Merge' : 'Rename'}
      </button>
      <button onClick={onDone}>Close</button>
    </div>
  );
}

function AnnotationsPanel({ panelId, contextId }: PanelProps) {
  const ctx = useContext(contextId);
  const w = useWindow(contextId);
  const cursor = useCursor(contextId);
  const all = useDatasetAnnotations(ctx?.dataset ?? null, ctx?.variant ?? null);
  const [tagFilter, setTagFilter] = useState('');
  const [editing, setEditing] = useState<AnnotationFeature | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const list = useMemo(
    () =>
      all
        .filter(
          (a) =>
            !tagFilter ||
            [...a.properties.tags, a.properties.model ?? ''].some((t) =>
              t.toLowerCase().includes(tagFilter.toLowerCase()),
            ) ||
            a.properties.note.toLowerCase().includes(tagFilter.toLowerCase()),
        )
        .sort((a, b) =>
          (a.properties.time_start ?? '~').localeCompare(b.properties.time_start ?? '~'),
        ),
    [all, tagFilter],
  );
  const rows = useMemo(
    () => [...new Set(list.filter((a) => annotationTimes(a)).map(rowOf))].sort(),
    [list],
  );
  const reload = () => ctx?.dataset && void reloadAnnotations(ctx.dataset, ctx.variant);

  const goTo = (a: AnnotationFeature) => {
    setFocus(a.properties.id);
    const t = annotationTimes(a);
    if (!contextId) return;
    const area = a.geometry?.type === 'Polygon' ? a.geometry.coordinates[0]! : null;
    setSelection(contextId, { time: t, area, source: panelId });
    if (t && w && (t[0] < w[0] || t[1] > w[1])) {
      const pad = Math.max(60, (t[1] - t[0]) * 0.5);
      updateContext(contextId, { window: [t[0] - pad, t[1] + pad] });
    }
    document.getElementById(`ann-${a.properties.id}`)?.scrollIntoView({ block: 'nearest' });
  };

  usePanelExport(panelId, () =>
    textCanvas(
      list
        .slice(0, 60)
        .map((a) => `${a.properties.time_start ?? 'no time'}  ${rowOf(a)}  ${a.properties.note}`),
    ),
  );

  if (!ctx?.dataset || !contextId)
    return (
      <div className="annotations-panel">
        <div className="panel-toolbar" data-tour="annotations-toolbar">
          <span data-tour="annotations-export" />
        </div>
        <div data-tour="annotations-gantt" />
        <p className="empty-state" data-tour="annotations-list">
          {NO_DATASET}
        </p>
      </div>
    );
  const key = datasetKeyOf(ctx.dataset);
  const span = w ? w[1] - w[0] : 1;
  const pct = (t: number) => (w ? ((t - w[0]) / span) * 100 : 0);
  return (
    <div className="annotations-panel">
      <div className="panel-toolbar" data-tour="annotations-toolbar">
        <button
          className="primary"
          onClick={() => annotateSelection(contextId)}
          data-tour="annotations-create"
          title="Annotate the current selection (drag on a timeline, or draw on the map)"
        >
          Annotate selection…
        </button>
        <input
          placeholder="Filter by tag or note"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          aria-label="Filter annotations"
        />
        <span className="spacer" />
        <button onClick={() => setTagsOpen(!tagsOpen)}>Tags…</button>
        <span data-tour="annotations-export">
          <button
            onClick={() =>
              void exportAnnotations(ctx.dataset!, 'csv').then((t) =>
                download(`annotations-${ctx.dataset}.csv`, t, 'text/csv'),
              )
            }
          >
            CSV
          </button>
          <button
            onClick={() =>
              void exportAnnotations(ctx.dataset!, 'json').then((t) =>
                download(`annotations-${ctx.dataset}.geojson`, t, 'application/geo+json'),
              )
            }
          >
            GeoJSON
          </button>
        </span>
      </div>
      {tagsOpen && <TagManager onDone={() => setTagsOpen(false)} onChanged={reload} />}
      {editing && key && (
        <AnnotationEditor
          draft={{
            dataset: ctx.dataset,
            datasetKey: editing.properties.dataset_key,
            variant: ctx.variant,
            time: annotationTimes(editing),
            area: editing.geometry?.type === 'Polygon' ? editing.geometry.coordinates[0]! : null,
          }}
          existing={editing}
          onDone={() => setEditing(null)}
        />
      )}
      <div className="gantt" data-tour="annotations-gantt" data-testid={`gantt-${panelId}`}>
        {rows.length === 0 && (
          <div className="muted small">No time-ranged annotations in this trip.</div>
        )}
        {rows.map((r, ri) => (
          <div className="gantt-row" key={r}>
            <span className="gantt-label" title={r}>
              {r}
            </span>
            <span className="gantt-track">
              {list
                .filter((a) => rowOf(a) === r)
                .map((a) => {
                  // An annotation that is an area alone has no bar; it is in the list below.
                  const t = annotationTimes(a);
                  if (!t || (w && (t[1] < w[0] || t[0] > w[1]))) return null;
                  const left = Math.max(0, pct(t[0]));
                  const width = Math.max(0.4, Math.min(100, pct(t[1])) - left);
                  return (
                    <button
                      key={a.properties.id}
                      className={`gantt-bar ${a.properties.source} ${focus === a.properties.id ? 'focus' : ''}`}
                      style={{
                        left: `${left}%`,
                        width: `${width}%`,
                        background: a.properties.source === 'model' ? '#CC79A7' : categorical(ri),
                      }}
                      title={`${formatTime(t[0])} – ${formatTime(t[1])}\n${a.properties.note}`}
                      onClick={() => goTo(a)}
                      aria-label={`Annotation ${r} at ${formatTime(t[0])}`}
                    />
                  );
                })}
              {cursor.time !== null && (
                <span className="gantt-cursor" style={{ left: `${pct(cursor.time)}%` }} />
              )}
            </span>
          </div>
        ))}
      </div>
      <ul className="annotation-list" ref={listRef} data-tour="annotations-list">
        {list.length === 0 && (
          <li className="muted">
            No annotations yet. Select a time range or draw an area, then Annotate.
          </li>
        )}
        {list.map((a) => {
          const p = a.properties;
          const t = annotationTimes(a);
          const model = p.source === 'model';
          return (
            <li
              key={p.id}
              id={`ann-${p.id}`}
              className={`annotation ${focus === p.id ? 'focus' : ''}`}
              onClick={() => goTo(a)}
            >
              <div className="row">
                <span className={`badge ${model ? 'model' : 'manual'}`}>
                  {model ? `${p.model} ${p.model_version}` : 'manual'}
                </span>
                {p.tags.map((tg) => (
                  <span key={tg} className="tag">
                    {tg}
                  </span>
                ))}
                {p.orphaned && <span className="badge stale">orphaned</span>}
                <span className="spacer" />
                {!model && (
                  <span onClick={(e) => e.stopPropagation()}>
                    <button
                      className="icon"
                      onClick={() => setEditing(a)}
                      aria-label="Edit annotation"
                    >
                      ✎
                    </button>
                    {confirm === p.id ? (
                      <>
                        <span className="small">Delete? This cannot be undone.</span>
                        <button
                          className="danger"
                          onClick={() =>
                            void deleteAnnotation(p.id)
                              .then(reload)
                              .then(() => setConfirm(null))
                              .catch((e: Error) => useStore.getState().notify('error', e.message))
                          }
                        >
                          Delete
                        </button>
                        <button onClick={() => setConfirm(null)}>Keep</button>
                      </>
                    ) : (
                      <button
                        className="icon"
                        onClick={() => setConfirm(p.id)}
                        aria-label="Delete annotation"
                      >
                        🗑
                      </button>
                    )}
                  </span>
                )}
              </div>
              <div className="small">{p.note || <span className="muted">(no note)</span>}</div>
              <div className="muted small">
                {t ? `${formatTime(t[0])} · ${formatDuration(t[1] - t[0])}` : 'No time range'}
                {a.geometry ? ' · area' : ''}
                {model ? ' · read-only (regenerated on rebuild)' : ''}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export const panel: PanelDefinition = {
  type: 'annotations',
  icon: 'M2 4h7M5 8h9M2 12h5',
  title: 'Annotations',
  description: 'Gantt and list; create, tag, export',
  component: AnnotationsPanel,
  usesContext: true,
  tour: [
    {
      target: 'annotations-gantt',
      title: 'Gantt',
      body: 'Time-ranged annotations over the window, one row per tag or model. Click a bar to select it everywhere.',
    },
    {
      target: 'annotations-list',
      title: 'List',
      body: 'Every annotation, including ones with only an area. Model annotations are read-only; add your own if you disagree.',
    },
    {
      target: 'annotations-toolbar',
      title: 'Create and manage',
      body: 'Annotate the current selection, filter by tag, rename or merge tags.',
    },
    {
      target: 'annotations-export',
      title: 'Export',
      body: 'Export this trip’s annotations as CSV or GeoJSON.',
    },
  ],
};
