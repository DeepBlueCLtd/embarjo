/**
 * Filter Builder (FR-32): a graphical CQL2 builder fixed across the top, collapsible to a
 * line of filter chips, each coloured by its context. It offers only what /conformance
 * and the queryables declare (contract §6.1). Results are a mask: panels never draw lines
 * across excluded data.
 */
import { useState } from 'react';
import type { Cql2Expression, QueryableProperty } from '@embarjo/contracts';
import type { FilterChip } from '../state/store';
import { useStore } from '../state/store';
import { deleteQuery, saveQuery, useSavedPresets } from '../persist/presetsStore';
import { formatNumber } from '../util/format';
import { askText } from './Ask';

interface Condition {
  parameter: string;
  op: string;
  value: string;
  value2: string;
}

const NUMERIC_OPS = ['>', '>=', '<', '<=', '=', '<>', 'between', 'isNull'];
const TEXT_OPS = ['=', '<>', 'in', 'like', 'isNull'];
const ADVANCED = new Set(['between', 'in', 'like']);

export function conditionExpr(c: Condition, numeric: boolean): Cql2Expression {
  const prop = { property: c.parameter };
  const lit = (v: string) => (numeric ? Number(v) : v);
  if (c.op === 'isNull') return { op: 'isNull', args: [prop] };
  if (c.op === 'between') return { op: 'between', args: [prop, Number(c.value), Number(c.value2)] };
  if (c.op === 'in')
    return { op: 'in', args: [prop, c.value.split(',').map((s) => lit(s.trim()))] };
  return { op: c.op, args: [prop, lit(c.value)] };
}

export function conditionLabel(c: Condition, title: string): string {
  if (c.op === 'isNull') return `${title} is empty`;
  if (c.op === 'between') return `${title} ${c.value}…${c.value2}`;
  if (c.op === 'in') return `${title} in {${c.value}}`;
  return `${title} ${c.op} ${c.value}`;
}

function isNumeric(q: QueryableProperty | undefined): boolean {
  return q?.type === 'number' || q?.type === 'integer';
}

export function FilterBar() {
  const view = useStore((s) => s.view);
  const collapsed = useStore((s) => s.prefs.filterBarCollapsed);
  const setPrefs = useStore((s) => s.setPrefs);
  const setView = useStore((s) => s.setView);
  const conformance = useStore((s) => s.session.conformance.join(' '));
  const queries = useSavedPresets((s) => s.queries);
  const [contextId, setContextId] = useState(view.contexts[0]?.id ?? '');
  const ctx = view.contexts.find((c) => c.id === contextId) ?? view.contexts[0];
  const queryables = useStore((s) =>
    ctx?.dataset ? s.session.queryables[ctx.dataset] : undefined,
  );
  const params = Object.entries(queryables?.properties ?? {}).filter(
    ([k]) => k !== 'time' && k !== 'geometry',
  );
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [combinator, setCombinator] = useState<'and' | 'or'>('and');
  const [negate, setNegate] = useState(false);
  const advanced = conformance.includes('advanced-comparison-operators');

  const add = () => {
    if (!ctx || conditions.length === 0) return;
    const parts = conditions.map((c) =>
      conditionExpr(c, isNumeric(queryables?.properties[c.parameter])),
    );
    let expr: Cql2Expression = parts.length === 1 ? parts[0]! : { op: combinator, args: parts };
    if (negate) expr = { op: 'not', args: [expr] };
    const labels = conditions.map((c) =>
      conditionLabel(c, queryables?.properties[c.parameter]?.title ?? c.parameter),
    );
    const label = (negate ? 'NOT ' : '') + labels.join(combinator === 'and' ? ' AND ' : ' OR ');
    const chip: FilterChip = {
      id: `f-${Date.now().toString(36)}`,
      context: ctx.id,
      label,
      expr,
      enabled: true,
      source: 'builder',
    };
    setView((v) => ({ ...v, filters: [...v.filters, chip] }));
    setConditions([]);
    setNegate(false);
  };

  const chips = (
    <div className="chips" data-testid="filter-chips">
      {view.filters.map((f) => {
        const c = view.contexts.find((x) => x.id === f.context);
        return (
          <span
            key={f.id}
            className={`chip ${f.enabled ? '' : 'disabled'}`}
            style={{ borderColor: c?.colour, background: `${c?.colour ?? '#888'}22` }}
            title={`${c?.name}: ${f.label}`}
          >
            <input
              type="checkbox"
              checked={f.enabled}
              aria-label={`Enable filter ${f.label}`}
              onChange={() =>
                setView((v) => ({
                  ...v,
                  filters: v.filters.map((x) =>
                    x.id === f.id ? { ...x, enabled: !x.enabled } : x,
                  ),
                }))
              }
            />
            {f.source === 'slider' ? '⇕ ' : ''}
            {f.label}
            <button
              className="icon"
              aria-label={`Remove filter ${f.label}`}
              onClick={() =>
                setView((v) => ({
                  ...v,
                  filters: v.filters.filter((x) => x.id !== f.id),
                  sliders:
                    f.source === 'slider'
                      ? v.sliders.filter((s) => `slider-${s.id}` !== f.id)
                      : v.sliders,
                }))
              }
            >
              ×
            </button>
          </span>
        );
      })}
      {view.filters.length === 0 && <span className="muted">No filters</span>}
    </div>
  );

  return (
    <div className={`filterbar ${collapsed ? 'collapsed' : ''}`} data-tour="app-filters">
      <button
        className="icon"
        onClick={() => setPrefs({ filterBarCollapsed: !collapsed })}
        aria-label={collapsed ? 'Expand Filter Builder' : 'Collapse Filter Builder'}
        title="Collapse or expand the Filter Builder"
      >
        {collapsed ? '▸' : '▾'}
      </button>
      <b>Filters</b>
      {chips}
      {!collapsed && (
        <div className="builder">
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
          <label>
            <input type="checkbox" checked={negate} onChange={(e) => setNegate(e.target.checked)} />{' '}
            NOT
          </label>
          {conditions.map((c, i) => {
            const q = queryables?.properties[c.parameter];
            const ops = (isNumeric(q) ? NUMERIC_OPS : TEXT_OPS).filter(
              (o) => advanced || !ADVANCED.has(o),
            );
            const update = (patch: Partial<Condition>) =>
              setConditions(conditions.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <span key={i} className="condition">
                {i > 0 && (
                  <select
                    value={combinator}
                    onChange={(e) => setCombinator(e.target.value as 'and' | 'or')}
                    aria-label="Combine with"
                  >
                    <option value="and">AND</option>
                    <option value="or">OR</option>
                  </select>
                )}
                <select
                  value={c.parameter}
                  onChange={(e) => update({ parameter: e.target.value })}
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
                      {o === 'isNull' ? 'is empty' : o}
                    </option>
                  ))}
                </select>
                {c.op !== 'isNull' && (
                  <input
                    value={c.value}
                    onChange={(e) => update({ value: e.target.value })}
                    aria-label="Value"
                    placeholder={c.op === 'in' ? 'a, b, c' : (q?.['x-uuv-unit'] ?? '')}
                    size={8}
                  />
                )}
                {c.op === 'between' && (
                  <input
                    value={c.value2}
                    onChange={(e) => update({ value2: e.target.value })}
                    aria-label="Upper value"
                    size={8}
                  />
                )}
                <button
                  className="icon"
                  aria-label="Remove condition"
                  onClick={() => setConditions(conditions.filter((_x, j) => j !== i))}
                >
                  ×
                </button>
              </span>
            );
          })}
          <button
            disabled={params.length === 0}
            onClick={() =>
              setConditions([
                ...conditions,
                { parameter: params[0]?.[0] ?? '', op: '>', value: '', value2: '' },
              ])
            }
          >
            + Condition
          </button>
          <button className="primary" disabled={conditions.length === 0} onClick={add}>
            Add filter
          </button>
          <select
            value=""
            aria-label="Saved queries"
            onChange={(e) => {
              const v = e.target.value;
              if (v === '__save') {
                const id = ctx?.id;
                void askText('Save query', 'Name for this saved query').then((name) => {
                  if (name && id) void saveQuery(name, id);
                });
              } else if (v.startsWith('del:')) void deleteQuery(v.slice(4));
              else {
                const q = queries.find((x) => x.id === v);
                if (q && ctx)
                  setView((vw) => ({
                    ...vw,
                    filters: [
                      ...vw.filters.filter((f) => f.context !== ctx.id),
                      ...q.filters.map((f) => ({
                        ...f,
                        id: `${f.id}-${Date.now().toString(36)}`,
                        context: ctx.id,
                      })),
                    ],
                  }));
              }
            }}
          >
            <option value="">Saved queries…</option>
            {queries.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
            <option value="__save">Save this context’s filters…</option>
            {queries.map((q) => (
              <option key={`d${q.id}`} value={`del:${q.id}`}>
                Delete “{q.name}”
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

export { formatNumber };
