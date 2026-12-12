/**
 * Filter Builder (FR-32), part two: the popup where a filter is built or edited. It
 * offers only what /conformance and the queryables declare (contract §6.1). Saving adds a
 * chip to the line across the top, or replaces the chip being edited.
 */
import { useState } from 'react';
import type { FilterChip } from '../state/store';
import { useStore } from '../state/store';
import { Dialog } from './Dialog';
import type { Condition, Query } from './filterQuery';
import {
  ADVANCED,
  NUMERIC_OPS,
  TEXT_OPS,
  conditionProblem,
  exprToQuery,
  opLabel,
  queryExpr,
  queryLabel,
} from './filterQuery';
import { useUi } from './ui';
import { QueryTokens } from './FilterBar';

let seq = 0;
const newFilterId = () => `f-${Date.now().toString(36)}-${++seq}`;

export function FilterDialog() {
  const edit = useUi((s) => s.filterEdit);
  if (!edit) return null;
  // Keyed so each opening starts from the chip (or a blank filter), not from last time.
  return <FilterEditor key={edit.id ?? 'new'} chipId={edit.id} />;
}

function FilterEditor({ chipId }: { chipId: string | null }) {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const conformance = useStore((s) => s.session.conformance.join(' '));
  const allQueryables = useStore((s) => s.session.queryables);
  const chip = chipId ? view.filters.find((f) => f.id === chipId) : undefined;
  const close = () => useUi.setState({ filterEdit: null });

  const [contextId, setContextId] = useState(chip?.context ?? view.contexts[0]?.id ?? '');
  const ctx = view.contexts.find((c) => c.id === contextId) ?? view.contexts[0];
  const props = (ctx?.dataset ? allQueryables[ctx.dataset]?.properties : undefined) ?? {};
  const params = Object.entries(props).filter(([k]) => k !== 'time' && k !== 'geometry');
  const numeric = (p: string) => props[p]?.type === 'number' || props[p]?.type === 'integer';
  const title = (p: string) => props[p]?.title ?? p;
  const blank = (): Condition => ({
    parameter: params[0]?.[0] ?? '',
    op: numeric(params[0]?.[0] ?? '') ? '>' : '=',
    value: '',
    value2: '',
  });
  const [draft, setQuery] = useState<Query>(
    () =>
      (chip && exprToQuery(chip.expr)) ?? {
        conditions: [blank()],
        combinator: 'and',
        negate: false,
      },
  );
  // The trip's queryables can arrive after the popup opens: unset parameters take the first.
  const first = params[0]?.[0] ?? '';
  const query: Query = {
    ...draft,
    conditions: draft.conditions.map((c) =>
      c.parameter ? c : { ...c, parameter: first, op: numeric(first) ? '>' : '=' },
    ),
  };
  const advanced = conformance.includes('advanced-comparison-operators');
  const problems = query.conditions.map((c) => conditionProblem(c, numeric(c.parameter)));
  const ready = query.conditions.length > 0 && problems.every((p) => p === null);
  const setConditions = (conditions: Condition[]) => setQuery({ ...query, conditions });

  const apply = () => {
    if (!ctx || !ready) return;
    const next: FilterChip = {
      id: chip?.id ?? newFilterId(),
      context: ctx.id,
      label: queryLabel(query, title),
      expr: queryExpr(query, numeric),
      enabled: chip?.enabled ?? true,
      source: 'builder',
    };
    setView((v) => ({
      ...v,
      filters: chip ? v.filters.map((f) => (f.id === chip.id ? next : f)) : [...v.filters, next],
    }));
    close();
  };

  return (
    <Dialog title={chip ? 'Edit filter' : 'Add filter'} onClose={close} testId="filter-dialog" wide>
      <div className="filter-editor">
        <div className="filter-editor-row">
          <label>
            Context{' '}
            <select
              value={ctx?.id ?? ''}
              onChange={(e) => setContextId(e.target.value)}
              aria-label="Filter context"
            >
              {view.contexts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <span className="segmented" role="group" aria-label="Combine conditions">
            <button
              className={query.combinator === 'and' ? 'active' : ''}
              onClick={() => setQuery({ ...query, combinator: 'and' })}
              aria-pressed={query.combinator === 'and'}
            >
              Match all (AND)
            </button>
            <button
              className={query.combinator === 'or' ? 'active' : ''}
              onClick={() => setQuery({ ...query, combinator: 'or' })}
              aria-pressed={query.combinator === 'or'}
            >
              Match any (OR)
            </button>
          </span>
          <label title="Keep the rows that do NOT match">
            <input
              type="checkbox"
              checked={query.negate}
              onChange={(e) => setQuery({ ...query, negate: e.target.checked })}
            />{' '}
            NOT (exclude matches)
          </label>
        </div>
        {params.length === 0 && (
          <p className="muted">
            Open a trip in {ctx?.name ?? 'a context'} to filter its parameters.
          </p>
        )}
        <ol className="conditions">
          {query.conditions.map((c, i) => {
            const ops = (numeric(c.parameter) ? NUMERIC_OPS : TEXT_OPS).filter(
              (o) => advanced || !ADVANCED.has(o),
            );
            const update = (patch: Partial<Condition>) =>
              setConditions(query.conditions.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <li key={i} className="condition-row">
                <span className="combinator">
                  {i === 0 ? 'Where' : query.combinator.toUpperCase()}
                </span>
                <select
                  value={c.parameter}
                  onChange={(e) => {
                    const p = e.target.value;
                    const okOps = numeric(p) ? NUMERIC_OPS : TEXT_OPS;
                    update({ parameter: p, op: okOps.includes(c.op) ? c.op : okOps[0]! });
                  }}
                  aria-label="Parameter"
                >
                  {params.map(([k, p]) => (
                    <option key={k} value={k}>
                      {p.title}
                    </option>
                  ))}
                </select>
                <select
                  value={c.op}
                  onChange={(e) => update({ op: e.target.value })}
                  aria-label="Operator"
                >
                  {ops.map((o) => (
                    <option key={o} value={o}>
                      {opLabel(o)}
                    </option>
                  ))}
                </select>
                {c.op !== 'isNull' && (
                  <input
                    value={c.value}
                    onChange={(e) => update({ value: e.target.value })}
                    aria-label={c.op === 'between' ? 'Lower value' : 'Value'}
                    placeholder={
                      c.op === 'in' ? 'a, b, c' : (props[c.parameter]?.['x-uuv-unit'] ?? '')
                    }
                    size={10}
                    autoFocus={i === query.conditions.length - 1}
                    onKeyDown={(e) => e.key === 'Enter' && apply()}
                  />
                )}
                {c.op === 'between' && (
                  <>
                    <span className="muted">and</span>
                    <input
                      value={c.value2}
                      onChange={(e) => update({ value2: e.target.value })}
                      aria-label="Upper value"
                      size={10}
                      onKeyDown={(e) => e.key === 'Enter' && apply()}
                    />
                  </>
                )}
                <button
                  className="icon"
                  aria-label="Remove condition"
                  title="Remove condition"
                  disabled={query.conditions.length === 1}
                  onClick={() => setConditions(query.conditions.filter((_x, j) => j !== i))}
                >
                  ×
                </button>
                {problems[i] && c.value !== '' && <span className="problem">{problems[i]}</span>}
              </li>
            );
          })}
        </ol>
        <button
          disabled={params.length === 0}
          onClick={() => setConditions([...query.conditions, blank()])}
        >
          + Condition
        </button>
        <div className="filter-preview">
          <span className="muted">Filter:</span>{' '}
          <span className="filter-chip-preview" data-testid="filter-preview">
            {ready ? (
              <QueryTokens q={query} title={title} />
            ) : (
              <span className="muted">incomplete</span>
            )}
          </span>
        </div>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!ready || !ctx} onClick={apply}>
            {chip ? 'Save changes' : 'Add filter'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
