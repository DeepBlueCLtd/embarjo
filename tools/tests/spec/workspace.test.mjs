// Workspace conformance fixtures (docs/spec/workspace/fixtures/) against the client's
// view state, undo, copy state and annotation navigation. Client only: no service runner.
import { decodeState, encodeState } from '../../../client/src/persist/copyState.ts';
import { describeDropped, dropOutOfDate } from '../../../client/src/persist/outOfDate.ts';
import { nextAnnotation, useAnnotations } from '../../../client/src/shell/annotationNav.ts';
import {
  effectiveWindow,
  initialView,
  newContext,
  setPanelSetting,
  useStore,
} from '../../../client/src/state/store.ts';
import { runSlice } from '../../spec/run.mjs';

function reset(view = initialView()) {
  useStore.setState({ view, past: [], future: [] });
}

runSlice(
  'workspace',
  '[FR-29] [FR-38] [FR-39] [FR-53] [FR-54] [FR-61]',
  {
    effectiveWindow: ({ contexts, context }) => {
      const view = { ...initialView(), contexts };
      return effectiveWindow(
        view,
        contexts.find((c) => c.id === context),
      );
    },
    contextDefaults: ({ index }) => {
      const c = newContext(index);
      return { name: c.name, colour: c.colour };
    },
    undoRedo: ({ steps }) => {
      reset();
      const { undo, redo } = useStore.getState();
      const value = () => useStore.getState().view.panelSettings.p?.v ?? null;
      return steps.map((s) => {
        if (s === 'undo') undo();
        else if (s === 'redo') redo();
        else setPanelSetting('p', 'v', s.set, s.undoable ?? true);
        return value();
      });
    },
    encodeState: ({ view }) => ({ result: encodeState(view) }),
    decodeState: ({ text }) => {
      try {
        return { result: decodeState(text) };
      } catch (e) {
        return {
          error: /not a copied state/.test(e.message) ? 'NotAStateString' : 'DamagedStateString',
        };
      }
    },
    dropOutOfDate: ({ contexts, filters, sliders, parameters }) => {
      const view = {
        ...initialView(),
        contexts: contexts.map((c, i) => ({ ...newContext(i), ...c })),
        filters: filters.map((f) => ({ ...f, label: f.id, enabled: true })),
        sliders: sliders.map((s) => ({ ...s, lo: null, hi: null })),
      };
      const known = Object.fromEntries(
        Object.entries(parameters).map(([dataset, names]) => [dataset, new Set(names)]),
      );
      const { view: tidy, dropped } = dropOutOfDate(view, known);
      return {
        filters: tidy.filters.map((f) => f.id),
        sliders: tidy.sliders.map((s) => s.id),
        notice: describeDropped(dropped),
      };
    },
    nextAnnotation: ({ windowStart, position, starts, direction }) => {
      const ctx = { ...newContext(0), dataset: 'ds-1', window: [windowStart, windowStart + 500] };
      reset({ ...initialView(), contexts: [ctx], replay: { position, speed: 60, mode: 'whole' } });
      useAnnotations.setState({
        byDataset: {
          'ds-1': starts.map((t) => ({
            properties: { time_start: new Date(t * 1000).toISOString() },
          })),
        },
      });
      nextAnnotation(direction);
      return useStore.getState().view.replay.position;
    },
  },
  { whole: ['encodeState', 'decodeState'] },
);
