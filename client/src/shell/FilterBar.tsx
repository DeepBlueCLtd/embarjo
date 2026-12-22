/**
 * Filter Builder (FR-32), part one: the line of filter chips fixed across the top. Each
 * chip shows its filter as tokens (parameter, operator, value, AND/OR), coloured by its
 * context, with small controls to switch it off, edit it (also by double-click) and
 * remove it. Building and editing happen in the popup (FilterDialog.tsx). Results are a
 * mask: panels never draw lines across excluded data.
 */
import type { FilterChip } from '../state/store';
import { useStore } from '../state/store';
import { deleteQuery, saveQuery, useSavedPresets } from '../persist/presetsStore';
import { askText } from './Ask';
import type { Condition, Query } from './filterQuery';
import { exprToQuery, isGroup, opLabel, queryLabel } from './filterQuery';
import { useUi } from './ui';

function Tokens({ f, title }: { f: FilterChip; title: (p: string) => string }) {
  const q = f.source === 'builder' ? exprToQuery(f.expr) : null;
  if (!q) return <span className="token text">{f.label}</span>;
  return <QueryTokens q={q} title={title} />;
}

/** One condition as tokens: parameter, operator, value. */
export function ConditionTokens({ c, title }: { c: Condition; title: (p: string) => string }) {
  return (
    <>
      <span className="token param">{title(c.parameter)}</span>
      <span className="token op">{opLabel(c.op)}</span>
      {c.op === 'between' ? (
        <span className="token value">
          {c.value} … {c.value2}
        </span>
      ) : c.op === 'in' ? (
        <span className="token value">{`{${c.value}}`}</span>
      ) : c.op !== 'isNull' ? (
        <span className="token value">{c.value}</span>
      ) : null}
    </>
  );
}

/**
 * A query as tokens: parameter, operator, value, with AND/OR and NOT between them. A
 * nested group is drawn bracketed, with NOT in front when negated; a group inside that is
 * folded as "(…n)" and opened in the builder, one level at a time (decision record 0005).
 */
export function QueryTokens({
  q,
  title,
  depth = 0,
}: {
  q: Query;
  title: (p: string) => string;
  depth?: number;
}) {
  return (
    <>
      {q.negate && <span className="token logic">NOT</span>}
      {q.negate && q.conditions.length > 1 && <span className="token paren">(</span>}
      {q.conditions.map((c, i) => (
        <span key={i} className="cond-tokens">
          {i > 0 && <span className="token logic">{q.combinator.toUpperCase()}</span>}
          {!isGroup(c) ? (
            <ConditionTokens c={c} title={title} />
          ) : depth >= 1 ? (
            <span className="token fold" title={queryLabel(c, title)}>
              {c.negate ? 'NOT ' : ''}(…{c.conditions.length})
            </span>
          ) : (
            <span className="group-tokens">
              {c.negate && <span className="token logic">NOT</span>}
              <span className="token paren">(</span>
              <QueryTokens q={{ ...c, negate: false }} title={title} depth={depth + 1} />
              <span className="token paren">)</span>
            </span>
          )}
        </span>
      ))}
      {q.negate && q.conditions.length > 1 && <span className="token paren">)</span>}
    </>
  );
}

/** The filter chips, all of them or one context's (the rails shell lists them per context). */
export function FilterChips({ contextId }: { contextId?: string }) {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const queryables = useStore((s) => s.session.queryables);
  const multi = view.contexts.length > 1 && !contextId;
  const filters = contextId ? view.filters.filter((f) => f.context === contextId) : view.filters;

  const edit = (f: FilterChip) => {
    if (f.source === 'builder' && exprToQuery(f.expr)) useUi.setState({ filterEdit: { id: f.id } });
  };
  const remove = (f: FilterChip) =>
    setView((v) => ({
      ...v,
      filters: v.filters.filter((x) => x.id !== f.id),
      sliders:
        f.source === 'slider' ? v.sliders.filter((s) => `slider-${s.id}` !== f.id) : v.sliders,
    }));
  const toggle = (f: FilterChip) =>
    setView((v) => ({
      ...v,
      filters: v.filters.map((x) => (x.id === f.id ? { ...x, enabled: !x.enabled } : x)),
    }));

  return (
    <div className="chips" data-testid="filter-chips">
      {filters.map((f) => {
        const c = view.contexts.find((x) => x.id === f.context);
        const props = c?.dataset ? queryables[c.dataset]?.properties : undefined;
        const title = (p: string) => props?.[p]?.title ?? p;
        const editable = f.source === 'builder' && exprToQuery(f.expr) !== null;
        return (
          <span
            key={f.id}
            className={`chip filter-chip ${f.enabled ? '' : 'disabled'}`}
            style={{ borderColor: c?.colour, background: `${c?.colour ?? '#888'}1a` }}
            title={
              `${c?.name}: ${f.label}` +
              (editable
                ? ' (double-click to edit)'
                : f.source === 'slider'
                  ? ' (adjust it in the Sliders panel)'
                  : '')
            }
            onDoubleClick={() => edit(f)}
          >
            <input
              type="checkbox"
              checked={f.enabled}
              aria-label={`Enable filter ${f.label}`}
              onChange={() => toggle(f)}
            />
            {multi && <span className="token ctx">{c?.name}</span>}
            {f.source === 'slider' && (
              <span className="token logic" aria-label="Slider filter">
                ⇕
              </span>
            )}
            <Tokens f={f} title={title} />
            <span className="chip-actions">
              {editable && (
                <button
                  className="icon"
                  aria-label={`Edit filter ${f.label}`}
                  title="Edit"
                  onClick={() => edit(f)}
                >
                  ✎
                </button>
              )}
              <button
                className="icon"
                aria-label={`Remove filter ${f.label}`}
                title="Remove"
                onClick={() => remove(f)}
              >
                ×
              </button>
            </span>
          </span>
        );
      })}
      {filters.length === 0 && <span className="muted">No filters: all data shown</span>}
    </div>
  );
}

/** Load, save and delete saved queries (FR-49). */
export function SavedQueries() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const queries = useSavedPresets((s) => s.queries);
  const multi = view.contexts.length > 1;
  return (
    <select
      value=""
      aria-label="Saved queries"
      onChange={(e) => {
        // "__save" saves the first context's filters (kept for existing journeys).
        const value = e.target.value === '__save' ? `save|${view.contexts[0]?.id}` : e.target.value;
        const [kind, ctxId, queryId] = value.split('|');
        if (kind === 'save' && ctxId) {
          void askText('Save query', 'Name for this saved query').then((name) => {
            if (name) void saveQuery(name, ctxId);
          });
        } else if (kind === 'del' && queryId) void deleteQuery(queryId);
        else if (kind === 'load' && ctxId) {
          const q = queries.find((x) => x.id === queryId);
          if (q)
            setView((vw) => ({
              ...vw,
              filters: [
                ...vw.filters.filter((f) => f.context !== ctxId),
                ...q.filters.map((f) => ({
                  ...f,
                  id: `${f.id}-${Date.now().toString(36)}`,
                  context: ctxId,
                })),
              ],
            }));
        }
      }}
    >
      <option value="">Saved queries…</option>
      {view.contexts.map((c, i) => (
        <optgroup key={c.id} label={multi ? c.name : 'Load into this view'}>
          {queries.map((q) => (
            <option key={q.id} value={`load|${c.id}|${q.id}`}>
              {q.name}
            </option>
          ))}
          <option value={i === 0 ? '__save' : `save|${c.id}`}>Save {c.name}’s filters…</option>
        </optgroup>
      ))}
      {queries.length > 0 && (
        <optgroup label="Delete">
          {queries.map((q) => (
            <option key={`d${q.id}`} value={`del||${q.id}`}>
              Delete “{q.name}”
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

export function FilterBar() {
  return (
    <div className="filterbar" data-tour="app-filters">
      <b className="filterbar-title">Filters</b>
      <FilterChips />
      <button
        className="add-filter"
        data-tour="app-add-filter"
        onClick={() => useUi.setState({ filterEdit: { id: null } })}
        title="Build a filter (F)"
      >
        + Filter
      </button>
      <span className="spacer" />
      <SavedQueries />
    </div>
  );
}
