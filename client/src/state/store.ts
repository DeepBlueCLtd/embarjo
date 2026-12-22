/**
 * Client state (decision record 0003: Zustand). The "view" part is plain serialisable
 * data, because undo (FR-38), presets (FR-48) and Copy state (FR-54) all depend on it.
 * Server data (catalogue, queryables, jobs) lives in the session part and is not undone.
 */
import type {
  Cql2Expression,
  DatasetProperties,
  Feature,
  JobInfo,
  Queryables,
  SystemStatus,
} from '@embarjo/contracts';
import { create } from 'zustand';

export const CONTEXT_COLOURS = ['#4e9af1', '#f1a34e', '#5cc46b', '#d65db1', '#e0d04f', '#5fd4d4'];

export interface Selection {
  /** Epoch seconds. */
  time: [number, number] | null;
  /** Lon/lat ring, closed. */
  area: [number, number][] | null;
  /** Which panel made it. */
  source: string;
}

export interface Context {
  id: string;
  name: string;
  colour: string;
  dataset: string | null;
  variant: string | null;
  /** Epoch seconds; null until a dataset is chosen. */
  window: [number, number] | null;
  /** Relative contexts follow an absolute parent's window with an offset (FR-29). */
  parent: string | null;
  offset: number;
  selection: Selection | null;
  /** Use exact (raw) filtering on overview levels where offered (FR-34). */
  exactFilter: boolean;
}

export interface FilterChip {
  id: string;
  context: string;
  label: string;
  expr: Cql2Expression;
  enabled: boolean;
  source: 'builder' | 'slider';
}

export interface Slider {
  id: string;
  context: string;
  parameter: string;
  lo: number | null;
  hi: number | null;
}

export interface View {
  contexts: Context[];
  filters: FilterChip[];
  sliders: Slider[];
  /** dockview's serialised layout. */
  layout: unknown;
  panelSettings: Record<string, Record<string, unknown>>;
  replay: { position: number; speed: number; mode: 'upto' | 'whole' };
  dataOfInterest: { id: string; label: string; dataset: string; window: [number, number] }[];
  /** Rails shell prototype: datasets loaded for analysis with the Datasets browser. */
  loaded?: string[];
}

export interface Prefs {
  theme: 'dark' | 'light';
  timeZone: 'UTC' | 'local';
}

export interface Notice {
  id: number;
  kind: 'error' | 'info' | 'attention';
  message: string;
  detail?: string;
}

export interface Session {
  datasets: Feature<DatasetProperties>[];
  queryables: Record<string, Queryables>;
  status: SystemStatus | null;
  serverUp: boolean;
  jobs: Record<string, JobInfo>;
  notices: Notice[];
  /** Footer attention items (FR-50): datasets ready, failed imports, builds awaiting a choice. */
  attention: {
    id: string;
    kind: 'ready' | 'failed' | 'pending';
    dataset: string | null;
    message: string;
  }[];
  playing: boolean;
  preset: string | null;
  conformance: string[];
}

export function newContext(index: number, partial: Partial<Context> = {}): Context {
  return {
    id: `ctx-${Date.now().toString(36)}-${index}`,
    name: `Context ${String.fromCharCode(65 + index)}`,
    colour: CONTEXT_COLOURS[index % CONTEXT_COLOURS.length]!,
    dataset: null,
    variant: null,
    window: null,
    parent: null,
    offset: 0,
    selection: null,
    exactFilter: true,
    ...partial,
  };
}

export const initialView = (): View => ({
  contexts: [{ ...newContext(0), id: 'ctx-a' }],
  filters: [],
  sliders: [],
  layout: null,
  panelSettings: {},
  replay: { position: 0, speed: 60, mode: 'whole' },
  dataOfInterest: [],
});

interface Store {
  view: View;
  prefs: Prefs;
  session: Session;
  past: View[];
  future: View[];
  /** Change the view. Undoable changes are recorded for FR-38. */
  setView(recipe: (v: View) => View, undoable?: boolean): void;
  undo(): void;
  redo(): void;
  setPrefs(p: Partial<Prefs>): void;
  setSession(recipe: (s: Session) => Session): void;
  notify(kind: Notice['kind'], message: string, detail?: string): void;
  dismiss(id: number): void;
}

const MAX_UNDO = 100;
let noticeSeq = 0;

export const useStore = create<Store>((set, get) => ({
  view: initialView(),
  prefs: { theme: 'dark', timeZone: 'UTC' },
  session: {
    datasets: [],
    queryables: {},
    status: null,
    serverUp: true,
    jobs: {},
    notices: [],
    attention: [],
    playing: false,
    preset: null,
    conformance: [],
  },
  past: [],
  future: [],
  setView(recipe, undoable = true) {
    const before = get().view;
    const after = recipe(before);
    if (after === before) return;
    set(
      undoable
        ? { view: after, past: [...get().past, before].slice(-MAX_UNDO), future: [] }
        : { view: after },
    );
  },
  undo() {
    const { past, view, future } = get();
    const prev = past[past.length - 1];
    if (!prev) return;
    set({ view: prev, past: past.slice(0, -1), future: [view, ...future] });
  },
  redo() {
    const { past, view, future } = get();
    const next = future[0];
    if (!next) return;
    set({ view: next, past: [...past, view], future: future.slice(1) });
  },
  setPrefs(p) {
    set({ prefs: { ...get().prefs, ...p } });
  },
  setSession(recipe) {
    set({ session: recipe(get().session) });
  },
  notify(kind, message, detail) {
    const id = ++noticeSeq;
    const n: Notice = detail === undefined ? { id, kind, message } : { id, kind, message, detail };
    set({ session: { ...get().session, notices: [...get().session.notices, n].slice(-5) } });
    if (kind === 'error') console.error(message, detail ?? '');
  },
  dismiss(id) {
    set({
      session: { ...get().session, notices: get().session.notices.filter((n) => n.id !== id) },
    });
  },
}));

// Helpers -------------------------------------------------------------------------------

export function updateContext(id: string, patch: Partial<Context>, undoable = true): void {
  useStore
    .getState()
    .setView(
      (v) => ({ ...v, contexts: v.contexts.map((c) => (c.id === id ? { ...c, ...patch } : c)) }),
      undoable,
    );
}

/** The effective window of a context: relative contexts follow their parent (FR-29). */
export function effectiveWindow(view: View, ctx: Context): [number, number] | null {
  if (!ctx.parent) return ctx.window;
  const parent = view.contexts.find((c) => c.id === ctx.parent);
  if (!parent?.window) return null;
  return [parent.window[0] + ctx.offset, parent.window[1] + ctx.offset];
}

/** The context's filter: the AND of its enabled chips (FR-32, FR-33). */
export function contextFilter(view: View, contextId: string): Cql2Expression | null {
  const exprs = view.filters.filter((f) => f.context === contextId && f.enabled).map((f) => f.expr);
  if (exprs.length === 0) return null;
  if (exprs.length === 1) return exprs[0]!;
  return { op: 'and', args: exprs };
}

export function panelSetting<T>(view: View, panelId: string, key: string, fallback: T): T {
  return (view.panelSettings[panelId]?.[key] as T | undefined) ?? fallback;
}

export function setPanelSetting(
  panelId: string,
  key: string,
  value: unknown,
  undoable = true,
): void {
  useStore.getState().setView(
    (v) => ({
      ...v,
      panelSettings: {
        ...v.panelSettings,
        [panelId]: { ...v.panelSettings[panelId], [key]: value },
      },
    }),
    undoable,
  );
}

/** Rails shell prototype: the loaded datasets, and any a context already shows. */
export function loadedDatasets(view: View): string[] {
  const ids = new Set(view.loaded ?? []);
  for (const c of view.contexts) if (c.dataset) ids.add(c.dataset);
  return [...ids];
}
