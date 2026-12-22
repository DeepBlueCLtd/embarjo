/**
 * The top bar holds app and session scope only. Layouts, undo and
 * adding panels on the left; annotations, status and the app
 * menu on the right. Nothing here belongs to a context or a panel.
 */
import { useState } from 'react';
import { BACKEND_KIND } from '../backend/backend';
import { copyState } from '../persist/copyState';
import { useSavedPresets } from '../persist/presetsStore';
import { useStore } from '../state/store';
import { startTour } from '../tours/tour';
import { AddPanelButton } from './AddPanel';
import { APP_TOUR } from './appTour';
import { PRESETS, applyPreset } from './presets';
import { askConfirm } from './Ask';
import { getBackend } from '../backend/current';
import { useUi } from './ui';

export function Menu({
  label,
  children,
  tour,
  align,
  ariaLabel,
}: {
  label: string;
  children: React.ReactNode;
  tour?: string;
  align?: 'right';
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu" data-tour={tour} onMouseLeave={() => setOpen(false)}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={ariaLabel}>
        {label} ▾
      </button>
      {open && (
        <div
          className={`menu-items ${align === 'right' ? 'align-right' : ''}`}
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** D-12: clear this preview's visitor state (mock store and browser data), then reload. */
export async function resetDemo(): Promise<void> {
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

export function TopBar() {
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const preset = useStore((s) => s.session.preset);
  const running = useStore((s) => s.session.status?.running_job);
  const attention = useStore((s) => s.session.attention.length > 0 || !s.session.serverUp);
  const saved = useSavedPresets((s) => s.presets);
  const page = useUi((s) => s.page);
  const drawer = useUi((s) => s.drawer);
  const go = (p: 'workspace' | 'datasets') => useUi.setState({ page: p });
  return (
    <header className="app-header top-bar" data-tour="app-header">
      <div className="brand">
        UUV Display Retrofit
        {BACKEND_KIND === 'mock' && (
          <span className="synthetic" title="Mock backend with synthetic demo data">
            SYNTHETIC
          </span>
        )}
      </div>
      <Menu label={`Layout: ${preset?.replace(' (provisional)', '') ?? 'none'}`} tour="app-presets">
        {[...PRESETS, ...saved].map((p) => (
          <button
            key={p.id}
            onClick={() => {
              applyPreset(p);
              go('workspace');
            }}
            title={p.description}
          >
            {p.name}
          </button>
        ))}
        <hr />
        <button onClick={() => useUi.setState({ presetsOpen: true })}>Save as… / manage</button>
      </Menu>
      <button onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
        ↶
      </button>
      <button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
        ↷
      </button>
      {page === 'workspace' && <AddPanelButton />}
      <span className="spacer" />
      <button
        className={drawer === 'annotations' ? 'on' : ''}
        aria-pressed={drawer === 'annotations'}
        onClick={() => useUi.setState({ drawer: drawer === 'annotations' ? null : 'annotations' })}
      >
        Annotations
      </button>
      <button
        className={attention ? 'attention' : ''}
        onClick={() => useUi.setState({ statusOpen: true })}
        title="Server, jobs and import summaries"
      >
        {running ? `Job ${running.progress}%` : 'Status'} {attention ? '●' : ''}
      </button>
      <Menu label="⋯" tour="app-help" align="right" ariaLabel="Menu">
        <button onClick={() => setPrefs({ timeZone: prefs.timeZone === 'UTC' ? 'local' : 'UTC' })}>
          Times: {prefs.timeZone} (switch)
        </button>
        <button onClick={() => setPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' })}>
          Theme: {prefs.theme} (switch)
        </button>
        <hr />
        <button onClick={() => startTour('app', APP_TOUR)}>App tour</button>
        <button onClick={() => useUi.setState({ helpOpen: true })}>Guide and shortcuts</button>
        <button onClick={() => void copyState()}>Copy state</button>
        <button onClick={() => useUi.setState({ dataOpen: true })}>
          Export all / import browser data
        </button>
        <button onClick={() => window.open('walkthrough.html', '_blank', 'noopener')}>
          How it works (walkthrough for stakeholders)
        </button>
        {BACKEND_KIND === 'mock' && (
          <>
            <hr />
            <button data-testid="reset-demo" onClick={() => void resetDemo()}>
              Reset demo
            </button>
          </>
        )}
      </Menu>
    </header>
  );
}
