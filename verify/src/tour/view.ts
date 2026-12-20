/**
 * The changes the tour and the placeholder panels make to the analyst client's view.
 * Each is one change to the client's own store, as a real panel would make it.
 */
import { useData } from '@client/data/dataLayer';
import { conditionExpr } from '@client/shell/filterQuery';
import type { SavedQuery } from '@client/persist/presetsStore';
import { useSavedPresets } from '@client/persist/presetsStore';
import type { Preset } from '@client/shell/presets';
import { initialView, updateContext, useStore } from '@client/state/store';

/** The context the placeholder panels belong to. */
export const CONTEXT = 'ctx-a';
const CHIP = 'tour-chip';

const chip = () =>
  useStore.getState().view.filters.find((f) => f.id === CHIP && f.context === CONTEXT);
export const chipOn = () => chip() !== undefined;

/**
 * The value the tour's one filter chip compares the temperature with: half way between
 * the lowest and highest in the result the panels now show, so that it keeps some rows
 * and drops others whichever synthetic trip is loaded.
 */
export function chipValue(): number {
  const column = useData.getState().byContext[CONTEXT]?.result?.columns.numeric.temperature;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of column ?? []) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo === Infinity ? 10 : Math.round(((lo + hi) / 2) * 10) / 10;
}
export const chipLabel = (value: number) => `Temperature > ${value}`;
/** The chip that is on, as a condition for a SQL statement over the dataset file. */
export const chipSql = () => (chip() ? chip()!.label.replace('Temperature', 'temperature') : null);

/** Add or remove the chip, as the filter builder would. */
export function setChip(on: boolean): void {
  if (on === chipOn()) return;
  const value = chipValue();
  useStore.getState().setView((v) => ({
    ...v,
    filters: on
      ? [
          ...v.filters,
          {
            id: CHIP,
            context: CONTEXT,
            label: chipLabel(value),
            expr: conditionExpr(
              { parameter: 'temperature', op: '>', value: String(value), value2: '' },
              true,
            ),
            enabled: true,
            source: 'builder',
          },
        ]
      : v.filters.filter((f) => f.id !== CHIP),
  }));
}

/** The whole span of the context's dataset, in seconds since 1970, once it is known. */
export function tripSpan(): [number, number] | null {
  const { view, session } = useStore.getState();
  const id = view.contexts.find((c) => c.id === CONTEXT)?.dataset;
  const d = session.datasets.find((f) => f.id === id)?.properties;
  if (!d?.time_start || !d.time_end) return null;
  return [Date.parse(d.time_start) / 1000, Date.parse(d.time_end) / 1000];
}

/** Set the window to the first `seconds` of the trip, or to all of it. */
export function setWindow(seconds: number | null): void {
  const whole = tripSpan();
  if (!whole) return;
  updateContext(CONTEXT, { window: [whole[0], seconds === null ? whole[1] : whole[0] + seconds] });
}

/** The chips of the tour's context without their context: what a favourite keeps. */
export const contextChips = () =>
  useStore
    .getState()
    .view.filters.filter((f) => f.context === CONTEXT)
    .map(({ context: _c, ...rest }) => rest);

/**
 * Load a favourite into the tour's context, as the filter bar's "Saved queries" menu
 * does: the context's chips are replaced by copies of the saved ones under new ids.
 */
export function loadFavourite(query: SavedQuery): void {
  useStore.getState().setView((v) => ({
    ...v,
    filters: [
      ...v.filters.filter((f) => f.context !== CONTEXT),
      ...query.filters.map((f) => ({
        ...f,
        id: `${f.id}-${Date.now().toString(36)}`,
        context: CONTEXT,
      })),
    ],
  }));
}

/** Apply one of the analyst's own layouts, as the app does: its view replaces this one. */
export function applySaved(preset: Preset): void {
  const view = preset.view;
  if (view) useStore.getState().setView(() => structuredClone(view));
}

/** Drop what the client holds in memory of the view and of what was saved, as closing
 * the tab does. The catalogue is left: the client would simply read it again. */
export function forget(): void {
  useSavedPresets.setState({ presets: [], queries: [], records: [] });
  useStore.setState({ view: initialView(), past: [], future: [] });
}
