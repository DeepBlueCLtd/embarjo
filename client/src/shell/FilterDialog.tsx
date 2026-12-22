/**
 * Filter Builder (FR-32), part two: the popup where a filter is built or edited. It
 * offers only what /conformance and the queryables declare (contract §6.1). Saving adds a
 * chip to the line across the top, or replaces the chip being edited.
 *
 * The filter is edited as chips too (decision record 0005): a line of chips for one level
 * of the query, with that level's AND/OR and NOT; a condition chip is edited in a small
 * card below the line; a group is one bracketed chip that opens its own line, one level
 * at a time, with a breadcrumb back.
 */
import { Fragment, useState } from 'react';
import type { FilterChip } from '../state/store';
import { useStore } from '../state/store';
import { Dialog } from './Dialog';
import type { Condition, Item, Query } from './filterQuery';
import {
  ADVANCED,
  NUMERIC_OPS,
  TEXT_OPS,
  allConditions,
  conditionProblem,
  exprToQuery,
  groupAt,
  isGroup,
  mapConditions,
  opLabel,
  queryExpr,
  queryLabel,
  updateGroupAt,
} from './filterQuery';
import { useUi } from './ui';
import { ConditionTokens, QueryTokens } from './FilterBar';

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

  const [contextId, setContextId] = useState(
    chip?.context ?? useUi.getState().filterEdit?.context ?? view.contexts[0]?.id ?? '',
  );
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
  const query: Query = mapConditions(draft, (c) =>
    c.parameter ? c : { ...c, parameter: first, op: numeric(first) ? '>' : '=' },
  );
  // Which group is open (indices from the top), and which of its conditions is in the card.
  const [path, setPath] = useState<number[]>([]);
  const level = groupAt(query, path);
  const [selected, setSelected] = useState<number | null>(() =>
    level.conditions[0] && !isGroup(level.conditions[0]) ? 0 : null,
  );
  const current = selected === null ? undefined : level.conditions[selected];
  const card = current && !isGroup(current) ? current : null;

  const advanced = conformance.includes('advanced-comparison-operators');
  const problemOf = (c: Condition) => conditionProblem(c, numeric(c.parameter));
  const firstProblem =
    allConditions(query)
      .map(problemOf)
      .find((p) => p !== null) ?? null;
  const ready = query.conditions.length > 0 && firstProblem === null;
  const setLevel = (fn: (g: Query) => Query) => setQuery(updateGroupAt(query, path, fn));
  const setItems = (conditions: Item[]) => setLevel((g) => ({ ...g, conditions }));

  const add = (item: Item) => {
    const at = level.conditions.length;
    setItems([...level.conditions, item]);
    if (isGroup(item)) {
      setPath([...path, at]);
      setSelected(0);
    } else setSelected(at);
  };
  const remove = (i: number) => {
    setItems(level.conditions.filter((_x, j) => j !== i));
    setSelected(null);
  };
  const open = (i: number) => {
    const g = level.conditions[i];
    if (!g || !isGroup(g)) return;
    setPath([...path, i]);
    setSelected(g.conditions[0] && !isGroup(g.conditions[0]) ? 0 : null);
  };
  const updateCard = (patch: Partial<Condition>) => {
    if (selected === null || !card) return;
    setItems(level.conditions.map((x, j) => (j === selected ? { ...card, ...patch } : x)));
  };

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

  const ops = card
    ? (numeric(card.parameter) ? NUMERIC_OPS : TEXT_OPS).filter((o) => advanced || !ADVANCED.has(o))
    : [];
  const cardProblem = card ? problemOf(card) : null;
  const inGroup = path.length > 0;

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
          <span
            className="segmented"
            role="group"
            aria-label={inGroup ? 'Combine this group' : 'Combine conditions'}
          >
            <button
              className={level.combinator === 'and' ? 'active' : ''}
              onClick={() => setLevel((g) => ({ ...g, combinator: 'and' }))}
              aria-pressed={level.combinator === 'and'}
            >
              Match all (AND)
            </button>
            <button
              className={level.combinator === 'or' ? 'active' : ''}
              onClick={() => setLevel((g) => ({ ...g, combinator: 'or' }))}
              aria-pressed={level.combinator === 'or'}
            >
              Match any (OR)
            </button>
          </span>
          <label
            title={
              inGroup ? 'Keep what this group does NOT match' : 'Keep the rows that do NOT match'
            }
          >
            <input
              type="checkbox"
              checked={level.negate}
              onChange={(e) => setLevel((g) => ({ ...g, negate: e.target.checked }))}
            />{' '}
            {inGroup ? 'NOT (this group)' : 'NOT (exclude matches)'}
          </label>
        </div>
        {params.length === 0 && (
          <p className="muted">
            Open a trip in {ctx?.name ?? 'a context'} to filter its parameters.
          </p>
        )}
        {inGroup && (
          <nav className="filter-crumbs" aria-label="Open group">
            {[[], ...path.map((_x, k) => path.slice(0, k + 1))].map((p, k) => (
              <Fragment key={k}>
                {k > 0 && <span className="muted">›</span>}
                <button
                  className="link"
                  aria-current={k === path.length ? 'true' : undefined}
                  disabled={k === path.length}
                  onClick={() => {
                    setPath(p);
                    setSelected(null);
                  }}
                >
                  {k === 0 ? 'Whole filter' : `Group ${k}`}
                </button>
              </Fragment>
            ))}
          </nav>
        )}
        <div className="builder-chips" data-testid="builder-chips">
          {level.negate && <span className="token logic">NOT (</span>}
          {level.conditions.map((c, i) => {
            const problem = !isGroup(c) && problemOf(c);
            const shownProblem = problem && (selected !== i || c.value !== '');
            return (
              <Fragment key={i}>
                {i > 0 && <span className="token logic">{level.combinator.toUpperCase()}</span>}
                <span
                  className={`chip builder-chip ${isGroup(c) ? 'group' : ''} ${selected === i ? 'active' : ''} ${shownProblem ? 'problem' : ''}`}
                >
                  <button
                    className="builder-chip-body"
                    onClick={() => (isGroup(c) ? open(i) : setSelected(selected === i ? null : i))}
                    aria-label={isGroup(c) ? `Open group ${queryLabel(c, title)}` : undefined}
                    title={
                      isGroup(c)
                        ? 'Open this group'
                        : shownProblem
                          ? String(problem)
                          : 'Edit this condition'
                    }
                  >
                    {isGroup(c) ? (
                      <>
                        <QueryTokens
                          q={{ conditions: [c], combinator: 'and', negate: false }}
                          title={title}
                        />
                        <span className="token edit" aria-hidden="true">
                          ✎
                        </span>
                      </>
                    ) : (
                      <ConditionTokens c={c} title={title} />
                    )}
                  </button>
                  <button
                    className="icon"
                    aria-label={isGroup(c) ? 'Remove group' : 'Remove condition'}
                    title={isGroup(c) ? 'Remove group' : 'Remove condition'}
                    disabled={level.conditions.length === 1}
                    onClick={() => remove(i)}
                  >
                    ×
                  </button>
                </span>
              </Fragment>
            );
          })}
          {level.negate && <span className="token logic">)</span>}
          <button className="add-chip" disabled={params.length === 0} onClick={() => add(blank())}>
            + Condition
          </button>
          <button
            className="add-chip"
            disabled={params.length === 0}
            title="Add a group with its own AND/OR, such as (a OR b)"
            onClick={() =>
              add({
                conditions: [blank()],
                combinator: level.combinator === 'and' ? 'or' : 'and',
                negate: false,
              })
            }
          >
            + Group
          </button>
        </div>
        {card && (
          <div className="condition-card" data-testid="condition-card">
            <select
              value={card.parameter}
              onChange={(e) => {
                const p = e.target.value;
                const okOps = numeric(p) ? NUMERIC_OPS : TEXT_OPS;
                updateCard({ parameter: p, op: okOps.includes(card.op) ? card.op : okOps[0]! });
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
              value={card.op}
              onChange={(e) => updateCard({ op: e.target.value })}
              aria-label="Operator"
            >
              {ops.map((o) => (
                <option key={o} value={o}>
                  {opLabel(o)}
                </option>
              ))}
            </select>
            {card.op !== 'isNull' && (
              <input
                key={`${path.join('.')}-${selected}`}
                value={card.value}
                onChange={(e) => updateCard({ value: e.target.value })}
                aria-label={card.op === 'between' ? 'Lower value' : 'Value'}
                placeholder={
                  card.op === 'in' ? 'a, b, c' : (props[card.parameter]?.['x-uuv-unit'] ?? '')
                }
                size={10}
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && apply()}
              />
            )}
            {card.op === 'between' && (
              <>
                <span className="muted">and</span>
                <input
                  value={card.value2}
                  onChange={(e) => updateCard({ value2: e.target.value })}
                  aria-label="Upper value"
                  size={10}
                  onKeyDown={(e) => e.key === 'Enter' && apply()}
                />
              </>
            )}
            {cardProblem && card.value !== '' && <span className="problem">{cardProblem}</span>}
            <span className="spacer" />
            <button onClick={() => setSelected(null)}>Done</button>
          </div>
        )}
        <div className="filter-preview">
          <span className="muted">Filter:</span>{' '}
          <span className="filter-chip-preview" data-testid="filter-preview">
            {ready ? (
              <QueryTokens q={query} title={title} />
            ) : (
              <span className="muted">incomplete{firstProblem ? `: ${firstProblem}` : ''}</span>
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
