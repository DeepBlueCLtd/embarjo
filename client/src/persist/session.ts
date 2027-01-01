/** Session restore and preferences (AR-06): the view and prefs survive a reload. */
import { useStore } from '../state/store';
import { dbGet, dbPut } from './db';
import { withoutOutOfDate } from './outOfDate';

let timer: ReturnType<typeof setTimeout> | null = null;

export async function restoreSession(): Promise<boolean> {
  try {
    const prefs = await dbGet<ReturnType<typeof useStore.getState>['prefs']>('kv', 'prefs');
    if (prefs) useStore.getState().setPrefs(prefs);
    const view = await dbGet<ReturnType<typeof useStore.getState>['view']>('kv', 'session');
    if (view?.contexts?.length) {
      useStore.setState({ view, past: [], future: [] });
      return true;
    }
  } catch {
    /* fresh start */
  }
  return false;
}

/**
 * Once the catalogue and queryables are loaded: remove what the restored view names that
 * its data no longer has, and say so once. Not undoable; the tidied view is what is kept.
 */
export function tidyRestoredSession(): void {
  const view = useStore.getState().view;
  const tidy = withoutOutOfDate(view);
  if (tidy !== view) useStore.setState({ view: tidy });
}

export function startSessionSaving(): void {
  useStore.subscribe((s, prev) => {
    if (s.prefs !== prev.prefs) void dbPut('kv', s.prefs, 'prefs').catch(() => undefined);
    if (s.view === prev.view) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(
      () => void dbPut('kv', useStore.getState().view, 'session').catch(() => undefined),
      500,
    );
  });
}
