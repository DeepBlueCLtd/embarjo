/**
 * The client probe: it listens to the analyst client's own state store and data layer and
 * reports what they do, as the first of the four message taps. It only listens; it never
 * changes the view or asks for data.
 */
import { chooseCollection, ROW_LIMIT } from '@embarjo/contracts';
import { useData } from '@client/data/dataLayer';
import type { ContextData } from '@client/data/dataLayer';
import { effectiveWindow, useStore } from '@client/state/store';
import { addClientEvent } from './state';

const count = (n: number) => n.toLocaleString('en-GB');

/** Why the data layer reads raw rows or an overview level for a window (contract §6.3). */
export function whyCollection(windowSeconds: number, packs: number): string {
  const { collection, bucketSeconds } = chooseCollection(windowSeconds, packs);
  const rows = Math.round(windowSeconds) * packs;
  const sum = `${count(Math.round(windowSeconds))} s × ${packs} pack${packs === 1 ? '' : 's'} = ${count(rows)} rows`;
  if (collection === 'observations')
    return `${sum}, at most ${count(ROW_LIMIT)}: raw rows are read`;
  const buckets = Math.ceil(windowSeconds / bucketSeconds) * packs;
  return `${sum}, more than ${count(ROW_LIMIT)}: the ${bucketSeconds} s level is read (${count(buckets)} buckets)`;
}

/** The packs of a context's dataset, as the data layer counts them. */
export function packCount(dataset: string | null): number {
  if (!dataset) return 1;
  const packs = useStore.getState().session.queryables[dataset]?.properties.pack?.enum;
  return Math.max(1, packs?.length ?? 1);
}

const contextName = (id: string) =>
  useStore.getState().view.contexts.find((c) => c.id === id)?.name ?? id;

function reportData(id: string, now: ContextData, before: ContextData | undefined): void {
  const name = contextName(id);
  if (now.loading && (!before || before.key !== now.key || !before.loading)) {
    const view = useStore.getState().view;
    const ctx = view.contexts.find((c) => c.id === id);
    const window = ctx ? effectiveWindow(view, ctx) : null;
    const why = window ? whyCollection(window[1] - window[0], packCount(ctx!.dataset)) : '';
    addClientEvent('pump', `pump: ${name} is out of date. ${why}. One query joins the queue`, {
      context: id,
      collection: now.collection,
      parameters: now.params,
      overInclusive: now.overInclusive,
    });
  } else if (!now.loading && before?.loading) {
    if (now.error) addClientEvent('result', `query for ${name} failed: ${now.error}`);
    else
      addClientEvent(
        'result',
        `result stored for ${name}: ${count(now.result?.columns.length ?? 0)} rows from ${now.collection}`,
        { context: id, rows: now.result?.columns.length ?? 0, filterMode: now.result?.filterMode },
      );
  }
}

/** Start listening to the data layer. Returns the function that stops it. */
export function startProbe(): () => void {
  const stopData = useData.subscribe((now, before) => {
    for (const [panel, need] of Object.entries(now.needs)) {
      const old = before.needs[panel];
      if (!old || old.context !== need.context || old.params.join() !== need.params.join())
        addClientEvent(
          'need',
          `panel ${panel} needs ${need.params.join(', ') || 'nothing'} in ${contextName(need.context)}`,
          { panel, ...need },
        );
    }
    for (const [id, data] of Object.entries(now.byContext))
      if (data !== before.byContext[id]) reportData(id, data, before.byContext[id]);
  });
  return stopData;
}
