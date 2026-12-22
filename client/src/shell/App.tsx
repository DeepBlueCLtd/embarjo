/**
 * The analyst app's shell (C-01, decision record 0009). Each scope has one edge of the
 * screen: app and session along the top, contexts down the left, time along the bottom,
 * panels in the middle. Datasets are chosen in a browser, not a panel; annotations also
 * open as a drawer.
 */
import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { startTour, tourDone } from '../tours/tour';
import { APP_TOUR } from './appTour';
import { Dock, applyLayout } from './Dock';
import { Notices } from './Notices';
import { StatusFooter } from './StatusFooter';
import { StatusPanel } from './StatusPanel';
import { useReplayClock } from './TimeBar';
import { TimeStrip } from './TimeStrip';
import { TopBar } from './TopBar';
import { Rail } from './Rail';
import { DatasetsBrowser } from './DatasetsBrowser';
import { panelByType } from '../panels/registry';
import { useUi } from './ui';
import './layout.css';
import { TourOverlay } from './TourOverlay';
import { useShortcuts } from './shortcuts';
import { ImportDialog } from './ImportDialog';
import { HelpDialog } from './HelpDialog';
import { PresetsDialog } from './PresetsDialog';
import { DataDialog } from './DataDialog';
import { AnnotateDialog } from './AnnotateDialog';
import { AskDialog } from './Ask';
import { EmptyDock } from './AddPanel';
import { FilterDialog } from './FilterDialog';

function AnnotationsDrawer() {
  const Annotations = panelByType('annotations')?.component;
  const contexts = useStore((s) => s.view.contexts);
  const ctx = useUi((s) => s.annotateContext) ?? contexts[0]?.id ?? null;
  return (
    <aside className="app-drawer" aria-label="Annotations">
      <header>
        <b>Annotations</b>
        <span className="spacer" />
        <button
          className="icon"
          aria-label="Close annotations"
          onClick={() => useUi.setState({ drawer: null })}
        >
          ×
        </button>
      </header>
      {Annotations && <Annotations panelId="drawer-annotations" contextId={ctx} />}
    </aside>
  );
}

export function App() {
  const theme = useStore((s) => s.prefs.theme);
  const [ready, setReady] = useState(false);
  const page = useUi((s) => s.page);
  const drawer = useUi((s) => s.drawer);
  useReplayClock();
  useShortcuts();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  // Undo, presets and Copy state change the view's layout: mirror it into the dock.
  const layout = useStore((s) => s.view.layout);
  useEffect(() => {
    if (ready && layout) applyLayout(layout);
  }, [layout, ready]);
  const onReady = () => {
    const saved = useStore.getState().view.layout;
    if (saved) applyLayout(saved);
    setReady(true);
    const empty = useStore.getState().session.datasets.length === 0;
    if (!tourDone('app'))
      setTimeout(
        () =>
          startTour(
            'app',
            empty
              ? [
                  APP_TOUR[0]!,
                  ...APP_TOUR.filter((s) => s.target === 'app-import'),
                  ...APP_TOUR.slice(1).filter((s) => s.target !== 'app-import'),
                ]
              : APP_TOUR,
          ),
        600,
      );
  };
  return (
    <div className="app">
      <TopBar />
      <div className="app-body">
        <Rail />
        <div className="app-main">
          <Dock onReady={onReady} empty={EmptyDock} />
          {page === 'datasets' && <DatasetsBrowser />}
          {drawer === 'annotations' && <AnnotationsDrawer />}
        </div>
      </div>
      <TimeStrip />
      <StatusFooter />
      <StatusPanel />
      <ImportDialog />
      <HelpDialog />
      <PresetsDialog />
      <DataDialog />
      <AnnotateDialog />
      <FilterDialog />
      <AskDialog />
      <Notices />
      <TourOverlay />
    </div>
  );
}
