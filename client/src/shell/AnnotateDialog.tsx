/** Annotate the current selection of a context, from any panel (FR-45). */
import { AnnotationEditor } from '../panels/common/AnnotationEditor';
import { datasetKeyOf } from '../panels/common/annotations';
import { useStore } from '../state/store';
import { Dialog } from './Dialog';
import { useUi } from './ui';

export function annotateSelection(contextId: string): void {
  const ctx = useStore.getState().view.contexts.find((c) => c.id === contextId);
  if (!ctx?.dataset)
    return useStore.getState().notify('error', 'Open a trip in this context first');
  if (!ctx.selection?.time && !ctx.selection?.area)
    return useStore
      .getState()
      .notify(
        'error',
        'Select a time range on a plot or the time bar, or draw an area on the map, first',
      );
  useUi.setState({ annotateContext: contextId });
}

export function AnnotateDialog() {
  const id = useUi((s) => s.annotateContext);
  const ctx = useStore((s) => s.view.contexts.find((c) => c.id === id));
  if (!id || !ctx?.dataset) return null;
  const key = datasetKeyOf(ctx.dataset);
  const close = () => useUi.setState({ annotateContext: null });
  if (!key) return null;
  return (
    <Dialog title="New annotation" onClose={close} testId="annotate-dialog">
      <AnnotationEditor
        draft={{
          dataset: ctx.dataset,
          datasetKey: key,
          variant: ctx.variant,
          time: ctx.selection?.time ?? null,
          area: ctx.selection?.area ?? null,
        }}
        onDone={close}
      />
    </Dialog>
  );
}
