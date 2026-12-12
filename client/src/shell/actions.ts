/** Common analyst actions shared by panels and dialogs. */
import { useStore, updateContext } from '../state/store';

/** Open a dataset in a context, with the whole trip as the window. */
export function openDataset(datasetId: string, contextId?: string): void {
  const { view, session } = useStore.getState();
  const d = session.datasets.find((f) => f.id === datasetId)?.properties;
  const ctx = contextId ?? view.contexts[0]?.id;
  if (!d || !ctx || !d.time_start || !d.time_end) return;
  updateContext(ctx, {
    dataset: datasetId,
    variant: null,
    window: [Date.parse(d.time_start) / 1000, Date.parse(d.time_end) / 1000],
    selection: null,
  });
  useStore.getState().setView((v) => ({ ...v, replay: { ...v.replay, position: 0 } }), false);
}

export function download(name: string, text: string, type = 'text/plain'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
