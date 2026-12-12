/**
 * Create or edit a manual annotation (FR-45, FR-46): note plus one or more tags chosen
 * from existing tags (case-insensitive match while typing) or created new. Server
 * changes are not undoable (FR-38).
 */
import { useEffect, useMemo, useState } from 'react';
import type { AnnotationInput, Geometry, TagProperties } from '@embarjo/contracts';
import type { AnnotationFeature } from '../../api/api';
import { createAnnotation, listTags, replaceAnnotation } from '../../api/api';
import { useStore } from '../../state/store';
import { formatTime } from '../../util/format';
import { reloadAnnotations } from './annotations';

const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');

export function TagInput({
  value,
  onChange,
}: {
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [tags, setTags] = useState<TagProperties[]>([]);
  const [text, setText] = useState('');
  useEffect(() => {
    listTags().then(setTags, () => setTags([]));
  }, []);
  const matches = useMemo(
    () =>
      tags
        .filter(
          (t) =>
            text &&
            t.tag.toLowerCase().includes(text.toLowerCase()) &&
            !value.some((v) => v.toLowerCase() === t.tag.toLowerCase()),
        )
        .slice(0, 8),
    [tags, text, value],
  );
  const add = (t: string) => {
    const tag = t.trim();
    if (!tag) return;
    // Case-insensitive: reuse the existing spelling (FR-46).
    const existing = tags.find((x) => x.tag.toLowerCase() === tag.toLowerCase())?.tag ?? tag;
    if (!value.some((v) => v.toLowerCase() === existing.toLowerCase()))
      onChange([...value, existing]);
    setText('');
  };
  return (
    <div className="tag-input" data-testid="tag-input">
      {value.map((t) => (
        <span key={t} className="tag">
          {t}
          <button
            className="icon"
            aria-label={`Remove tag ${t}`}
            onClick={() => onChange(value.filter((v) => v !== t))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        value={text}
        placeholder="Add tag"
        aria-label="Add tag"
        list="tag-suggestions"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add(text);
          }
        }}
      />
      {matches.length > 0 && (
        <div className="tag-suggest">
          {matches.map((m) => (
            <button key={m.tag} onClick={() => add(m.tag)}>
              {m.tag} <span className="muted">({m.usage_count})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface AnnotationDraft {
  dataset: string;
  datasetKey: string[];
  variant: string | null;
  time: [number, number] | null;
  area: [number, number][] | null;
}

export function AnnotationEditor({
  draft,
  existing,
  onDone,
}: {
  draft: AnnotationDraft;
  existing?: AnnotationFeature;
  onDone: () => void;
}) {
  const [note, setNote] = useState(existing?.properties.note ?? '');
  const [tags, setTags] = useState<string[]>(existing?.properties.tags ?? []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (tags.length === 0) return useStore.getState().notify('error', 'Add at least one tag');
    const geometry: Geometry | null = draft.area
      ? { type: 'Polygon', coordinates: [draft.area] }
      : (existing?.geometry ?? null);
    const body: AnnotationInput = {
      type: 'Feature',
      geometry,
      properties: {
        dataset_key: draft.datasetKey,
        time_start: draft.time ? iso(draft.time[0]) : null,
        time_end: draft.time ? iso(draft.time[1]) : null,
        note,
        tags,
      },
    };
    setBusy(true);
    try {
      if (existing) await replaceAnnotation(existing.properties.id, body);
      else await createAnnotation(body);
      await reloadAnnotations(draft.dataset, draft.variant);
      useStore.getState().notify('info', existing ? 'Annotation saved' : 'Annotation created');
      onDone();
    } catch (e) {
      useStore.getState().notify('error', `Annotation not saved: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="annotation-editor" data-testid="annotation-editor">
      <div className="muted small">
        {draft.time
          ? `${formatTime(draft.time[0])} – ${formatTime(draft.time[1])}`
          : 'No time range'}
        {draft.area ? ' · with map area' : ''}
      </div>
      <label>
        Note
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          aria-label="Note"
        />
      </label>
      <TagInput value={tags} onChange={setTags} />
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => void save()}>
          {existing ? 'Save annotation' : 'Create annotation'}
        </button>
        <button onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
