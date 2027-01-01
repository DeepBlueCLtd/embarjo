/**
 * Copy state (FR-54): a string that restores the full session (datasets, contexts,
 * windows, filters, layout and replay position) on any installation holding the same
 * datasets. Dataset ids derive from file hashes (FR-03), so they match across machines.
 */
import { applyLayout } from '../shell/Dock';
import type { View } from '../state/store';
import { useStore } from '../state/store';
import { withoutOutOfDate } from './outOfDate';

const PREFIX = 'embarjo-state:1:';

export function encodeState(view: View): string {
  const json = JSON.stringify(view);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return PREFIX + btoa(bin);
}

export function decodeState(text: string): View {
  const t = text.trim();
  if (!t.startsWith(PREFIX)) throw new Error('not a copied state string');
  const bin = atob(t.slice(PREFIX.length));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const view = JSON.parse(new TextDecoder().decode(bytes)) as View;
  if (!Array.isArray(view.contexts)) throw new Error('state string is damaged');
  return view;
}

export async function copyState(): Promise<string> {
  const s = encodeState(useStore.getState().view);
  try {
    await navigator.clipboard.writeText(s);
    useStore.getState().notify('info', 'State copied to the clipboard');
  } catch {
    useStore
      .getState()
      .notify('info', 'Clipboard unavailable; the state string is in the browser console');
    console.info(s);
  }
  return s;
}

export function restoreState(text: string): void {
  const view = withoutOutOfDate(decodeState(text));
  const missing = view.contexts.filter(
    (c) => c.dataset && !useStore.getState().session.datasets.some((d) => d.id === c.dataset),
  );
  useStore.getState().setView(() => view);
  applyLayout(view.layout);
  if (missing.length)
    useStore
      .getState()
      .notify(
        'error',
        `This installation lacks ${missing.length} dataset(s) named in the state: ${missing.map((c) => c.dataset).join(', ')}`,
      );
}
