/** The analyst app's shell (C-01). */
import { useEffect, useState } from 'react';
import type { DockviewApi } from 'dockview-react';
import { useStore } from '../state/store';
import { startTour, tourDone } from '../tours/tour';
import { APP_TOUR } from './appTour';
import { Dock, applyLayout } from './Dock';
import { FilterBar } from './FilterBar';
import { Header } from './Header';
import { Notices } from './Notices';
import { StatusFooter } from './StatusFooter';
import { StatusPanel } from './StatusPanel';
import { TimeBar, useReplayClock } from './TimeBar';
import { TourOverlay } from './TourOverlay';
import { defaultLayout } from './presets';
import { useShortcuts } from './shortcuts';
import { ImportDialog } from './ImportDialog';
import { HelpDialog } from './HelpDialog';
import { PresetsDialog } from './PresetsDialog';
import { DataDialog } from './DataDialog';
import { AnnotateDialog } from './AnnotateDialog';
import { StakeholderView } from '../stakeholder/StakeholderView';
import { AskDialog } from './Ask';

export function App() {
  const theme = useStore((s) => s.prefs.theme);
  const [ready, setReady] = useState(false);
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
  const onReady = (api: DockviewApi) => {
    const saved = useStore.getState().view.layout;
    if (saved) applyLayout(saved);
    if (api.panels.length === 0) defaultLayout();
    setReady(true);
    const empty = useStore.getState().session.datasets.length === 0;
    if (!tourDone('app'))
      setTimeout(
        () =>
          startTour(
            'app',
            empty
              ? [
                  ...APP_TOUR.slice(0, 1),
                  APP_TOUR.find((s) => s.target === 'app-import')!,
                  ...APP_TOUR.slice(1),
                ]
              : APP_TOUR,
          ),
        600,
      );
  };
  return (
    <div className="app">
      <Header />
      <FilterBar />
      <TimeBar />
      <Dock onReady={onReady} />
      <StatusFooter />
      <StatusPanel />
      <ImportDialog />
      <HelpDialog />
      <PresetsDialog />
      <DataDialog />
      <AnnotateDialog />
      <StakeholderView />
      <AskDialog />
      <Notices />
      <TourOverlay />
    </div>
  );
}
