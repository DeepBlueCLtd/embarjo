/**
 * Rails shell prototype: the left rail holds context scope. One card per context carries
 * everything that belongs to it: trip, run, time window, filters and range sliders.
 */
import { useState } from 'react';
import { panelByType } from '../../panels/registry';
import type { Context } from '../../state/store';
import { loadedDatasets, newContext, updateContext, useStore } from '../../state/store';
import { FilterChips, SavedQueries } from '../FilterBar';
import { DataOfInterestSelect, OverviewParameterSelect, WindowInput, WindowZoom } from '../TimeBar';
import { useUi } from '../ui';

/** A, B, C… from "Context A": shown beside titles so colour is never the only cue. */
export const contextLetter = (c: Context | undefined) => c?.name.replace(/^Context\s+/, '') ?? '';

function ContextCard({ c }: { c: Context }) {
  const contexts = useStore((s) => s.view.contexts);
  const datasets = useStore((s) => s.session.datasets);
  const setView = useStore((s) => s.setView);
  const sliders = useStore((s) => s.view.sliders.filter((x) => x.context === c.id).length);
  const [showSliders, setShowSliders] = useState(false);
  const loadedKey = useStore((s) => loadedDatasets(s.view).join());
  const loaded = loadedKey ? loadedKey.split(',') : [];
  const d = datasets.find((x) => x.id === c.dataset)?.properties;
  const parent = contexts.find((p) => p.id === c.parent);
  const Sliders = panelByType('sliders')?.component;
  return (
    <section className="ctx-card" style={{ borderLeftColor: c.colour }} aria-label={c.name}>
      <header>
        <span className="swatch" style={{ background: c.colour }} />
        <b>{c.name}</b>
        {parent && (
          <label className="offset muted" title="Offset from the parent context's window">
            {contextLetter(parent)} +
            <input
              type="number"
              value={c.offset / 60}
              step={10}
              onChange={(e) => updateContext(c.id, { offset: Number(e.target.value) * 60 })}
              aria-label={`${c.name} offset in minutes`}
            />
            min
          </label>
        )}
        <span className="spacer" />
        {contexts.length > 1 && (
          <button
            className="icon"
            aria-label={`Remove ${c.name}`}
            onClick={() =>
              setView((v) => ({
                ...v,
                contexts: v.contexts.filter((x) => x.id !== c.id && x.parent !== c.id),
                filters: v.filters.filter((f) => f.context !== c.id),
              }))
            }
          >
            ×
          </button>
        )}
      </header>
      <select
        aria-label={`${c.name} dataset`}
        value={c.dataset ?? ''}
        onChange={(e) => {
          const ds = datasets.find((x) => x.id === e.target.value)?.properties;
          updateContext(c.id, {
            dataset: e.target.value || null,
            variant: null,
            window:
              ds?.time_start && ds.time_end && !c.parent
                ? [Date.parse(ds.time_start) / 1000, Date.parse(ds.time_end) / 1000]
                : c.window,
          });
        }}
      >
        <option value="">{loaded.length ? '— choose a dataset —' : '— load data first —'}</option>
        {datasets
          .filter((x) => loaded.includes(x.id))
          .filter((x) => x.properties.status === 'ready' || x.properties.status === 'partial')
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.properties.label}
              {x.properties.stale ? ' (stale)' : ''}
            </option>
          ))}
      </select>
      {d && d.variants.length > 0 && (
        <select
          aria-label={`${c.name} run variant`}
          value={c.variant ?? ''}
          onChange={(e) => updateContext(c.id, { variant: e.target.value || null })}
        >
          <option value="">Full run</option>
          {d.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      )}
      {d && (
        <>
          <h4>Window</h4>
          <div className="ctx-window">
            <WindowInput ctx={c} edge={0} />
            <WindowInput ctx={c} edge={1} />
          </div>
          <div className="ctx-row">
            <WindowZoom ctx={c} />
          </div>
          <DataOfInterestSelect ctx={c} />
          <h4>Filters</h4>
          <FilterChips contextId={c.id} />
          <div className="ctx-row">
            <button
              className="add-filter"
              data-tour="app-add-filter"
              onClick={() => useUi.setState({ filterEdit: { id: null, context: c.id } })}
              title="Build a filter (F)"
            >
              + Filter
            </button>
            <button aria-expanded={showSliders} onClick={() => setShowSliders(!showSliders)}>
              Range sliders{sliders ? ` · ${sliders}` : ''} {showSliders ? '▴' : '▾'}
            </button>
          </div>
          {showSliders && Sliders && (
            <div className="ctx-sliders">
              <Sliders panelId={`rail-sliders-${c.id}`} contextId={c.id} />
            </div>
          )}
          <details>
            <summary className="muted">Time strip shows</summary>
            <OverviewParameterSelect ctx={c} />
          </details>
        </>
      )}
    </section>
  );
}

export function Rail() {
  const contexts = useStore((s) => s.view.contexts);
  const setView = useStore((s) => s.setView);
  const [open, setOpen] = useState(true);
  const page = useUi((s) => s.railsPage);
  const total = useStore((s) => s.session.datasets.length);
  const loadedCount = useStore((s) => loadedDatasets(s.view).length);
  if (!open)
    return (
      <aside className="rail collapsed" data-tour="app-contexts">
        <button
          className="icon"
          onClick={() => setOpen(true)}
          aria-label="Show contexts"
          title="Show contexts"
        >
          »
        </button>
        {contexts.map((c) => (
          <button
            key={c.id}
            className="rail-dot"
            style={{ borderColor: c.colour, color: c.colour }}
            title={c.name}
            onClick={() => setOpen(true)}
          >
            {contextLetter(c)}
          </button>
        ))}
      </aside>
    );
  return (
    <aside className="rail" data-tour="app-contexts">
      <div className="rail-head">
        <b>Contexts</b>
        <span className="spacer" />
        <button
          className="icon"
          onClick={() => setOpen(false)}
          aria-label="Hide contexts"
          title="Hide contexts"
        >
          «
        </button>
      </div>
      <button
        className="primary load-data"
        data-tour="app-import"
        aria-pressed={page === 'datasets'}
        onClick={() =>
          useUi.setState({ railsPage: page === 'datasets' ? 'workspace' : 'datasets' })
        }
      >
        <span aria-hidden="true">⤓</span> Load data
        <small>
          {loadedCount} of {total} datasets loaded
        </small>
      </button>
      <div className="rail-scroll" data-tour="app-filters">
        {contexts.map((c) => (
          <ContextCard key={c.id} c={c} />
        ))}
        <div className="ctx-row">
          <button
            onClick={() =>
              setView((v) => ({ ...v, contexts: [...v.contexts, newContext(v.contexts.length)] }))
            }
          >
            + Context
          </button>
          {contexts
            .filter((c) => !c.parent)
            .slice(0, 1)
            .map((c) => (
              <button
                key={c.id}
                title={`A context that follows ${c.name}'s window with a time offset`}
                onClick={() =>
                  setView((v) => ({
                    ...v,
                    contexts: [
                      ...v.contexts,
                      newContext(v.contexts.length, {
                        parent: c.id,
                        dataset: c.dataset,
                        offset: 3600,
                      }),
                    ],
                  }))
                }
              >
                + Relative to {contextLetter(c)}
              </button>
            ))}
        </div>
      </div>
      <div className="rail-foot">
        <SavedQueries />
      </div>
    </aside>
  );
}
