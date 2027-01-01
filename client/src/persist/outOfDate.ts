/**
 * Out-of-date views (FR-53, FR-61). A view kept in the browser (the last session, an
 * analyst's preset, a saved query, a state string) can name parameters its dataset no
 * longer has: names change between versions of the app, and a model can be withdrawn.
 * Every such name would fail a query, so what uses it is removed when the view is opened
 * and the analyst is told once. Nothing is removed for a dataset whose parameters are not
 * known (absent, still building, or the service is down).
 */
import { referencedProperties } from '@embarjo/contracts';
import type { View } from '../state/store';
import { useStore } from '../state/store';

export interface Dropped {
  filters: number;
  sliders: number;
  /** Parameter choices removed from panels: a lane, an axis, a column and so on. */
  choices: number;
  /** The names that are gone, sorted. */
  names: string[];
}

/** The parameter names of each dataset whose queryables are loaded. */
export type KnownParameters = Record<string, ReadonlySet<string> | undefined>;

type Settings = Record<string, unknown>;
type Keep = (name: unknown) => boolean;

const isRecord = (x: unknown): x is Settings =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Keep the listed names that still exist. */
function list(s: Settings, key: string, keep: Keep): boolean {
  const v = s[key];
  if (!Array.isArray(v)) return false;
  const kept = v.filter(keep);
  if (kept.length === v.length) return false;
  s[key] = kept;
  return true;
}

/** Clear one chosen name that no longer exists. */
function one(s: Settings, key: string, keep: Keep, cleared: unknown = null): boolean {
  const v = s[key];
  if (typeof v !== 'string' || v === '' || keep(v)) return false;
  s[key] = cleared;
  return true;
}

/**
 * One panel's settings without the names that are gone. The shapes are each panel's own
 * (`panels/*`); a setting that is not a parameter name is never touched.
 */
function tidySettings(saved: Settings, keep: Keep, has: Keep): Settings {
  const out: Settings = { ...saved };
  // Table columns; the time strip's overview parameter.
  list(out, 'columns', keep);
  one(out, 'parameter', keep, '');
  // Timeline (and the track stack older views hold).
  for (const key of ['timeline', 'tracks']) {
    if (!isRecord(out[key])) continue;
    const t: Settings = { ...out[key] };
    list(t, 'params', keep);
    if (one(t, 'z', keep) && t.colourBy === 'z') t.colourBy = 'pack';
    if (isRecord(t.yRanges))
      t.yRanges = Object.fromEntries(Object.entries(t.yRanges).filter(([k]) => has(k)));
    out[key] = t;
  }
  if (isRecord(out.plot)) {
    const p: Settings = { ...out.plot };
    const y = list(p, 'y', keep);
    const x = one(p, 'x', keep);
    const z = one(p, 'z', keep);
    if (z && p.colourBy === 'z') p.colourBy = 'none';
    // Saved cluster centres are in the space of the chosen parameters.
    if ((y || x || z) && p.centroids) p.centroids = null;
    out.plot = p;
  }
  if (isRecord(out.map)) {
    const m: Settings = { ...out.map };
    one(m, 'colourBy', keep);
    out.map = m;
  }
  if (isRecord(out.stats)) {
    const s: Settings = { ...out.stats };
    if (list(s, 'params', keep) && s.centroids) s.centroids = null;
    out.stats = s;
  }
  return out;
}

/** The context each panel shows, from the dock's serialised layout. */
function panelContexts(layout: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const panels = isRecord(layout) && isRecord(layout.panels) ? layout.panels : {};
  for (const [id, p] of Object.entries(panels)) {
    const context = isRecord(p) && isRecord(p.params) ? p.params.context : null;
    if (typeof context === 'string') out[id] = context;
  }
  return out;
}

/**
 * The view without the filters, sliders and panel choices that name a parameter their
 * context's dataset does not have. Returns the same view when nothing is out of date.
 */
export function dropOutOfDate(
  view: View,
  known: KnownParameters,
): { view: View; dropped: Dropped } {
  const gone = new Set<string>();
  const dropped: Dropped = { filters: 0, sliders: 0, choices: 0, names: [] };
  const knownFor = (contextId: string): ReadonlySet<string> | undefined => {
    const dataset = view.contexts.find((c) => c.id === contextId)?.dataset;
    return dataset ? known[dataset] : undefined;
  };
  /** A test for names in this context that also records the ones it refuses. */
  const keeper = (contextId: string, count?: () => void): Keep | null => {
    const names = knownFor(contextId);
    if (!names) return null;
    return (name) => {
      if (typeof name !== 'string' || names.has(name)) return true;
      gone.add(name);
      count?.();
      return false;
    };
  };

  const sliders = view.sliders.filter((s) => {
    const keep = keeper(s.context);
    if (!keep || keep(s.parameter)) return true;
    dropped.sliders++;
    return false;
  });
  const sliderChips = new Set(sliders.map((s) => `slider-${s.id}`));
  const filters = view.filters.filter((f) => {
    // A slider's chip goes with its slider, and is not counted twice.
    if (f.source === 'slider' || f.id.startsWith('slider-')) {
      if (sliderChips.has(f.id)) return true;
      if (view.sliders.some((s) => `slider-${s.id}` === f.id)) return false;
    }
    const keep = keeper(f.context);
    if (!keep) return true;
    // Every name is tested, so that each one that is gone is reported.
    const ok = [...referencedProperties(f.expr)].map(keep).every(Boolean);
    if (!ok) dropped.filters++;
    return ok;
  });

  const contexts = panelContexts(view.layout);
  const panelSettings: View['panelSettings'] = {};
  for (const [panelId, saved] of Object.entries(view.panelSettings)) {
    const contextId =
      contexts[panelId] ?? (panelId.startsWith('timebar-') ? panelId.slice(8) : null);
    const keep = contextId ? keeper(contextId, () => dropped.choices++) : null;
    const names = contextId ? knownFor(contextId) : undefined;
    // A lane's kept range goes with its lane; it is not a choice of its own.
    const has: Keep = (name) => typeof name !== 'string' || !names || names.has(name);
    panelSettings[panelId] = keep ? tidySettings(saved, keep, has) : saved;
  }

  dropped.names = [...gone].sort();
  if (dropped.names.length === 0) return { view, dropped };
  return { view: { ...view, filters, sliders, panelSettings }, dropped };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** One plain sentence saying what was removed, or null when nothing was. */
export function describeDropped(d: Dropped): string | null {
  const parts = [
    d.filters ? count(d.filters, 'filter') : '',
    d.sliders ? count(d.sliders, 'slider') : '',
    d.choices ? count(d.choices, 'panel choice') : '',
  ].filter(Boolean);
  if (parts.length === 0) return null;
  const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  const names = d.names.length === 1 ? 'a name' : 'names';
  return `Removed ${what} that used ${names} this data no longer has: ${d.names.join(', ')}`;
}

/** The names the service declares for each dataset whose queryables are loaded. */
export function knownParameters(): KnownParameters {
  return Object.fromEntries(
    Object.entries(useStore.getState().session.queryables).map(([dataset, q]) => [
      dataset,
      new Set(Object.keys(q.properties)),
    ]),
  );
}

/**
 * A view about to be opened, without what is out of date; tells the analyst once what
 * was removed. Used wherever a kept view comes back: session restore, an analyst's
 * preset, a saved query, a pasted state string.
 */
export function withoutOutOfDate(view: View): View {
  const { view: tidy, dropped } = dropOutOfDate(view, knownParameters());
  const message = describeDropped(dropped);
  if (message) useStore.getState().notify('info', message);
  return tidy;
}
