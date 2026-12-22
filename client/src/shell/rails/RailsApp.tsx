/**
 * Rails shell prototype (approach A of the layout review): each scope has one edge of the
 * screen. App and session along the top, contexts down the left, time along the bottom,
 * panels in the middle. Datasets are chosen in a browser, not a panel; annotations open as a
 * drawer.
 */
import { panelByType } from '../../panels/registry';
import { useStore } from '../../state/store';
import { EmptyDock } from '../AddPanel';
import { Dock } from '../Dock';
import { StatusFooter } from '../StatusFooter';
import { useUi } from '../ui';
import { DatasetsBrowser } from './DatasetsBrowser';
import { Rail } from './Rail';
import { TimeStrip } from './TimeStrip';
import { TopBar } from './TopBar';
import './rails.css';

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
          {page === 'datasets' && <DatasetsBrowser />}
          {drawer === 'annotations' && <AnnotationsDrawer />}
        </div>
      </div>
      <TimeStrip />
      <StatusFooter />
    </>
  );
}
