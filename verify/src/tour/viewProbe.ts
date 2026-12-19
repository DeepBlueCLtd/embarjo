/**
 * The part of the client probe that reports changes to the view. It subscribes when this
 * module is loaded, and the page loads it before the data layer, so that a change to the
 * view is reported before the data layer's reaction to it. It only listens.
 */
import { contextFilter, useStore } from '@client/state/store';
import { addClientEvent } from './state';

useStore.subscribe((now, before) => {
  if (now.view === before.view) return;
  for (const ctx of now.view.contexts) {
    const old = before.view.contexts.find((c) => c.id === ctx.id);
    if (ctx.dataset !== old?.dataset)
      addClientEvent('view', `view: ${ctx.name} shows dataset ${ctx.dataset ?? 'none'}`);
    if (JSON.stringify(ctx.window) !== JSON.stringify(old?.window) && ctx.window)
      addClientEvent(
        'view',
        `view: ${ctx.name} window is ${new Date(ctx.window[0] * 1000).toISOString().slice(11, 19)} to ${new Date(ctx.window[1] * 1000).toISOString().slice(11, 19)} UTC`,
        { window: ctx.window },
      );
    const filter = contextFilter(now.view, ctx.id);
    if (JSON.stringify(filter) !== JSON.stringify(contextFilter(before.view, ctx.id)))
      addClientEvent('view', `view: ${ctx.name} filter ${filter ? 'changed' : 'cleared'}`, {
        cql2: filter,
      });
  }
});
