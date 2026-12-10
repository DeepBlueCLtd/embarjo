/** Top bar: contexts, panels, presets, import, undo, view options and help. */
import { useState } from 'react';
import { useStore, newContext, updateContext } from '../state/store';
import { startTour } from '../tours/tour';
import { APP_TOUR } from './appTour';
import { addPanel, PANEL_TYPES } from './Dock';
import { PRESETS, applyPreset } from './presets';
import { useUi } from './ui';
import { askConfirm } from './Ask';
import { getBackend } from '../backend/current';
import { useSavedPresets } from '../persist/presetsStore';
import { BACKEND_KIND } from '../backend/backend';
import { copyState } from '../persist/copyState';

function Menu({
  label,
  children,
  tour,
}: {
  label: string;
  children: React.ReactNode;
  tour?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu" data-tour={tour} onMouseLeave={() => setOpen(false)}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        {label} ▾
      </button>
      {open && (
        <div className="menu-items" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

function Contexts() {
  const contexts = useStore((s) => s.view.contexts);
  const datasets = useStore((s) => s.session.datasets);
  const setView = useStore((s) => s.setView);
  return (
    <div className="contexts" data-tour="app-contexts">
      {contexts.map((c) => {
        const d = datasets.find((x) => x.id === c.dataset)?.properties;
        return (
          <div
            key={c.id}
            className="context-chip"
            style={{ borderColor: c.colour }}
            title={
              c.parent
                ? `Relative to ${contexts.find((p) => p.id === c.parent)?.name}`
                : 'Absolute context'
            }
          >
            <span className="swatch" style={{ background: c.colour }} />
            <b>{c.name}</b>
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
              <option value="">— dataset —</option>
              {datasets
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
            {c.parent && (
              <label className="offset" title="Offset from the parent context's window">
                +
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
          </div>
        );
      })}
      <Menu label="+ Context">
        <button
          onClick={() =>
            setView((v) => ({ ...v, contexts: [...v.contexts, newContext(v.contexts.length)] }))
          }
        >
          Absolute context
        </button>
        {contexts
          .filter((c) => !c.parent)
          .map((c) => (
            <button
              key={c.id}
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
              Relative to {c.name}
            </button>
          ))}
      </Menu>
    </div>
  );
}

export function Header() {
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const saved = useSavedPresets((s) => s.presets);
  return (
    <header className="app-header" data-tour="app-header">
      <div className="brand">
        UUV Display Retrofit
        {BACKEND_KIND === 'mock' && (
          <span className="synthetic" title="Mock backend with synthetic demo data">
            SYNTHETIC DATA · mock backend
          </span>
        )}
      </div>
      <Contexts />
      <span className="spacer" />
      <button data-tour="app-import" onClick={() => useUi.setState({ importOpen: true })}>
        Import trip…
      </button>
      <Menu label="Panels">
        {PANEL_TYPES.map((p) => (
          <button key={p.type} onClick={() => addPanel(p.type)} title={p.description}>
            {p.title}
          </button>
        ))}
      </Menu>
      <Menu label="Presets" tour="app-presets">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => applyPreset(p)} title={p.description}>
            {p.name}
          </button>
        ))}
        {saved.map((p) => (
          <button key={p.id} onClick={() => applyPreset(p)}>
            {p.name}
          </button>
        ))}
        <hr />
        <button onClick={() => useUi.setState({ presetsOpen: true })}>Save as… / manage</button>
      </Menu>
      <button
        onClick={undo}
        disabled={!canUndo}
        title="Undo (Ctrl+Z): browser-held changes only"
        aria-label="Undo"
      >
        ↶
      </button>
      <button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
        ↷
      </button>
      <button
        onClick={() => setPrefs({ timeZone: prefs.timeZone === 'UTC' ? 'local' : 'UTC' })}
        title="Switch between UTC and local time"
      >
        {prefs.timeZone}
      </button>
      <button
        onClick={() => setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}
        title="Light or dark theme"
        aria-label="Toggle theme"
      >
        {prefs.theme === 'dark' ? '☾' : '☀'}
      </button>
      <Menu label="Help" tour="app-help">
        <button onClick={() => startTour('app', APP_TOUR)}>App tour</button>
        <button onClick={() => useUi.setState({ helpOpen: true })}>Guide and shortcuts</button>
        <button onClick={() => void copyState()}>Copy state</button>
        <button onClick={() => useUi.setState({ dataOpen: true })}>
          Export all / import browser data
        </button>
        {BACKEND_KIND === 'mock' && (
          <button onClick={() => useUi.setState({ stakeholderOpen: true })}>
            How it works (stakeholder view)
          </button>
        )}
      </Menu>
      {BACKEND_KIND === 'mock' && (
        <button
          data-testid="reset-demo"
          title="Clear everything you changed in this preview and start again with the demo trips"
          onClick={() => void resetDemo()}
        >
          Reset demo
        </button>
      )}
    </header>
  );
}

/** D-12: clear this preview's visitor state (mock store and browser data), then reload. */
async function resetDemo(): Promise<void> {
  const ok = await askConfirm(
    'Reset demo',
    'Clear everything you changed in this preview (imports, annotations, layouts) and start again with the demo trips?',
    'Reset',
  );
  if (!ok) return;
  await getBackend()?.mock?.reset();
  const url = new URL(window.location.href);
  url.searchParams.set('reset-browser-data', '1');
  window.location.replace(url.toString());
}

export { updateContext };
