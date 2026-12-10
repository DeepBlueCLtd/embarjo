/** Session restore and preferences (AR-06): the view and prefs survive a reload. */
import { useStore } from '../state/store';
import { dbGet, dbPut } from './db';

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
