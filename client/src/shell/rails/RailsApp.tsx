/**
 * Rails shell prototype (approach A of the layout review): each scope has one edge of the
 * screen. App and session along the top, contexts down the left, time along the bottom,
 * panels in the middle. Trips are a page, not a panel; annotations open as a drawer.
 */
import { useEffect, useRef } from 'react';
import { panelByType } from '../../panels/registry';
import { useStore } from '../../state/store';
import { EmptyDock } from '../AddPanel';
import { Dock } from '../Dock';
import { StatusFooter } from '../StatusFooter';
import { useUi } from '../ui';
import { Rail } from './Rail';
import { TimeStrip } from './TimeStrip';
import { TopBar } from './TopBar';
import './rails.css';

function TripsPage() {
  const Trips = panelByType('datasets')?.component;
  // Opening a trip in a context is the way back to the workspace.
  const opened = useStore((s) => s.view.contexts.map((c) => `${c.dataset}|${c.window}`).join());
  const first = useRef(opened);
  useEffect(() => {
    if (opened !== first.current) useUi.setState({ railsPage: 'workspace' });
  }, [opened]);
  return (
    <div className="rails-page" data-testid="trips-page">
      <h2>Trips</h2>
      <p className="muted">
        Every imported trip and its state. Open one in a context to work on it; import, rebuild,
        cold start and delete live here.
      </p>
      {Trips && <Trips panelId="page-trips" contextId={null} />}
    </div>
  );
}

function AnnotationsDrawer() {
  const Annotations = panelByType('annotations')?.component;
  const contexts = useStore((s) => s.view.contexts);
  const ctx = useUi((s) => s.annotateContext) ?? contexts[0]?.id ?? null;
  return (
    <aside className="rails-drawer" aria-label="Annotations">
      <header>
        <b>Annotations</b>
        <span className="spacer" />
        <button
          className="icon"
          aria-label="Close annotations"
          onClick={() => useUi.setState({ railsDrawer: null })}
        >
          ×
        </button>
      </header>
      {Annotations && <Annotations panelId="drawer-annotations" contextId={ctx} />}
    </aside>
  );
}

export function RailsShell({ onReady }: { onReady: () => void }) {
  const page = useUi((s) => s.railsPage);
  const drawer = useUi((s) => s.railsDrawer);
  return (
    <>
      <TopBar />
      <div className="rails-body">
        <Rail />
        <div className="rails-main">
          <Dock onReady={onReady} empty={EmptyDock} />
          {page === 'trips' && <TripsPage />}
          {drawer === 'annotations' && <AnnotationsDrawer />}
        </div>
      </div>
      <TimeStrip />
      <StatusFooter />
    </>
  );
}
