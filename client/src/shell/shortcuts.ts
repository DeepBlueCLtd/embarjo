/** Keyboard shortcuts (FR-39), listed in the in-app help's cheat sheet. */
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { startTour } from '../tours/tour';
import { APP_TOUR } from './appTour';
import { nextAnnotation } from './annotationNav';
import { stepCursor, togglePlay } from './TimeBar';
import { useUi } from './ui';

export interface Shortcut {
  keys: string;
  action: string;
  run: () => void;
  match: (e: KeyboardEvent) => boolean;
}

const ctrl = (e: KeyboardEvent) => e.ctrlKey || e.metaKey;

export const SHORTCUTS: Shortcut[] = [
  { keys: 'Space', action: 'Play or pause replay', run: togglePlay, match: (e) => e.key === ' ' },
  {
    keys: '← / →',
    action: 'Step the cursor back or forward by one replay step',
    run: () => undefined,
    match: () => false,
  },
  {
    keys: 'N / Shift+N',
    action: 'Next or previous annotation',
    run: () => nextAnnotation(1),
    match: (e) => e.key.toLowerCase() === 'n' && !ctrl(e),
  },
  {
    keys: 'Ctrl+Z',
    action: 'Undo (browser-held changes only)',
    run: () => useStore.getState().undo(),
    match: (e) => ctrl(e) && e.key.toLowerCase() === 'z' && !e.shiftKey,
  },
  {
    keys: 'Ctrl+Y / Ctrl+Shift+Z',
    action: 'Redo',
    run: () => useStore.getState().redo(),
    match: (e) =>
      ctrl(e) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)),
  },
  {
    keys: 'F',
    action: 'Collapse or expand the Filter Builder',
    run: () =>
      useStore
        .getState()
        .setPrefs({ filterBarCollapsed: !useStore.getState().prefs.filterBarCollapsed }),
    match: (e) => e.key.toLowerCase() === 'f' && !ctrl(e),
  },
  {
    keys: 'I',
    action: 'Import a trip',
    run: () => useUi.setState({ importOpen: true }),
    match: (e) => e.key.toLowerCase() === 'i' && !ctrl(e),
  },
  {
    keys: 'S',
    action: 'Open the status panel',
    run: () => useUi.setState({ statusOpen: true }),
    match: (e) => e.key.toLowerCase() === 's' && !ctrl(e),
  },
  {
    keys: '?',
    action: 'Guide and shortcuts',
    run: () => useUi.setState({ helpOpen: true }),
    match: (e) => e.key === '?',
  },
  {
    keys: 'T',
    action: 'Start the app tour',
    run: () => startTour('app', APP_TOUR),
    match: (e) => e.key.toLowerCase() === 't' && !ctrl(e),
  },
];

export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'SELECT' ||
          t.tagName === 'TEXTAREA' ||
          t.isContentEditable)
      )
        return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = useStore.getState().view.replay.speed;
        stepCursor(e.key === 'ArrowLeft' ? -step : step);
        e.preventDefault();
        return;
      }
      if (e.key.toLowerCase() === 'n' && e.shiftKey && !ctrl(e)) {
        nextAnnotation(-1);
        return;
      }
      const s = SHORTCUTS.find((x) => x.match(e));
      if (s) {
        e.preventDefault();
        s.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
