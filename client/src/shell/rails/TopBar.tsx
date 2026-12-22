/**
 * Rails shell prototype: the top bar holds app and session scope only. Layouts, undo and
 * adding panels on the left; places (workspace, trips, annotations, status) and the app
 * menu on the right. Nothing here belongs to a context or a panel.
 */
import { BACKEND_KIND } from '../../backend/backend';
import { copyState } from '../../persist/copyState';
import { useSavedPresets } from '../../persist/presetsStore';
import { useStore } from '../../state/store';
import { startTour } from '../../tours/tour';
import { AddPanelButton } from '../AddPanel';
import { APP_TOUR } from '../appTour';
import { Menu, resetDemo } from '../Header';
import { PRESETS, applyPreset } from '../presets';
import { useUi } from '../ui';

export function TopBar() {
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const preset = useStore((s) => s.session.preset);
  const trips = useStore((s) => s.session.datasets.length);
  const running = useStore((s) => s.session.status?.running_job);
  const attention = useStore((s) => s.session.attention.length > 0 || !s.session.serverUp);
  const saved = useSavedPresets((s) => s.presets);
  const page = useUi((s) => s.railsPage);
  const drawer = useUi((s) => s.railsDrawer);
  const go = (p: 'workspace' | 'trips') => useUi.setState({ railsPage: p });
  return (
    <header className="app-header rails-top" data-tour="app-header">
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
      <div className="rails-places" role="tablist" aria-label="Places">
        <button
          role="tab"
          aria-selected={page === 'workspace'}
          className={page === 'workspace' ? 'on' : ''}
          onClick={() => go('workspace')}
        >
          Workspace
        </button>
        <button
          role="tab"
          aria-selected={page === 'trips'}
          className={page === 'trips' ? 'on' : ''}
          onClick={() => go('trips')}
          data-tour="app-import"
        >
          Trips · {trips}
        </button>
      </div>
      <button
        className={drawer === 'annotations' ? 'on' : ''}
        aria-pressed={drawer === 'annotations'}
        onClick={() =>
          useUi.setState({ railsDrawer: drawer === 'annotations' ? null : 'annotations' })
        }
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
      <Menu label="⋯" tour="app-help" align="right">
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
