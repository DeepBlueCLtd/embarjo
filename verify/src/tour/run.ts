/**
 * What the tour does: it starts the backend, follows the trace, and performs each live
 * step with the analyst client's own API module, store and catalogue refresh. Steps of
 * the build are not performed here: the real worker runs them, and the tour reveals what
 * it reported.
 */
import { fromIso, ORIGIN, type JobInfo } from '@embarjo/contracts';
import { execute, fsList, getJob, listModels, setTransport, tripPreview } from '@client/api/api';
import { refreshCatalogue } from '@client/app/sync';
import { useData } from '@client/data/dataLayer';
import { loadSaved, savePresetAs, saveQuery, useSavedPresets } from '@client/persist/presetsStore';
import { restoreSession, startSessionSaving } from '@client/persist/session';
import { updateContext, useStore } from '@client/state/store';
import { startHost, type VerifyHost } from '../host';
import { capturing } from './arrow';
import { json, roots, sql } from './backend';
import { BAD_HANG, TURN_RATE, type Registered } from './models';
import { startProbe } from './probe';
import {
  addEvent,
  openInspector,
  setFacts,
  setKept,
  setTour,
  tour,
  type LogEvent,
  type Registration,
} from './state';
import { at, span, STEPS, type ProcessId } from './steps';
import { placer, type TraceEvent } from './trace';
import { installStorageProbe, readRecord, readStores } from './storageProbe';
import {
  applySaved,
  chipSql,
  CONTEXT,
  contextChips,
  forget,
  loadFavourite,
  setChip,
  setWindow,
} from './view';

let ready: Promise<VerifyHost> | null = null;
let finished: Promise<void> = Promise.resolve();

async function follow(host: VerifyHost): Promise<void> {
  let since = 0;
  const place = placer();
  for (;;) {
    const page = await json<{ events: TraceEvent[]; next: number }>(
      host,
      'GET',
      `/_trace?since=${since}&wait=20`,
    );
    since = page.next;
    if (page.events.length === 0) continue;
    const current = tour().step;
    const fresh: LogEvent[] = page.events.map((e) => ({
      ...e,
      id: `t${e.seq}`,
      step: place(e, current),
    }));
    setTour((s) => ({ events: [...s.events, ...fresh] }));
  }
}

/** Start the two interpreters. The tour can be read, and Next pressed, before they answer. */
export function start(options: { pyodide: string; hangSeconds: number }): Promise<VerifyHost> {
  startProbe();
  // Before anything opens the client's browser database.
  void installStorageProbe();
  setFacts({ hangSeconds: options.hangSeconds });
  const began = performance.now();
  const ticker = setInterval(() => {
    const s = ((performance.now() - began) / 1000).toFixed(0);
    setTour({ boot: { state: 'starting', text: `Starting the service: loading Python… ${s} s` } });
  }, 1000);
  ready = startHost({
    ...options,
    onLog: (text) => {
      console.log(text);
      // The page's own part in stopping a worker is a message between service and worker.
      if (text.includes('build worker interpreter ended'))
        addEvent(
          'page',
          'host',
          'the page ended the build worker interpreter and started a fresh one',
          STEPS[tour().step]!.process === 'hang' ? at('hang-kill') : tour().step,
        );
    },
  })
    .then((host) => {
      // The client's requests pass through a listener that keeps each Arrow answer.
      setTransport(
        capturing(host.transport, (c) =>
          setTour((s) => ({ arrow: [...s.arrow, { ...c, step: s.step }] })),
        ),
      );
      setTour({
        host,
        boot: {
          state: 'ready',
          text: `Service and build worker ready in ${((performance.now() - began) / 1000).toFixed(1)} s`,
        },
      });
      void follow(host);
      return host;
    })
    .catch((e: unknown) => {
      setTour({ boot: { state: 'failed', text: `The service did not start: ${String(e)}` } });
      throw e;
    })
    .finally(() => clearInterval(ticker));
  return ready;
}

/** The inspect root that holds a path, and the path inside it. */
async function locate(host: VerifyHost, path: string): Promise<{ root: string; path: string }> {
  const all = await roots(host);
  const held = all
    .filter((r) => path === r.path || path.startsWith(`${r.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!held) throw new Error(`no inspect root holds ${path}`);
  return { root: held.id, path: path.slice(held.path.length + 1) };
}

async function openTripFile(host: VerifyHost, name: string | null, line: number | null) {
  const { folder, files } = tour().facts;
  if (!folder) return;
  const at = await locate(host, folder);
  const first = files.find((f) => f.toLowerCase().endsWith('.csv')) ?? files[0];
  openInspector({ tab: 'files', ...at, file: name ?? first ?? null, line });
}

/** The client waits on a job by polling it, as the app does. */
function watch(job: JobInfo): void {
  setFacts({ job, dataset: job.dataset });
  finished = (async () => {
    for (;;) {
      const now = await getJob(job.jobID);
      setFacts({ job: now });
      if (!['accepted', 'queued', 'running'].includes(now.status)) return;
      await new Promise((r) => setTimeout(r, 400));
    }
  })();
}

/**
 * A process request as the helper's command-line tool sends it: no Origin header. With
 * `asBrowser` it carries one, as any request from a page would.
 */
async function commandLine<T>(
  host: VerifyHost,
  process: string,
  inputs: unknown,
  asBrowser = false,
): Promise<{ status: number; doc: T }> {
  const out = await host.call({
    method: 'POST',
    url: `${ORIGIN}/processes/${process}/execution`,
    headers: [['content-type', 'application/json'], ...(asBrowser ? [['origin', ORIGIN]] : [])] as [
      string,
      string,
    ][],
    body: new TextEncoder().encode(JSON.stringify({ inputs })),
  });
  return { status: out.status, doc: JSON.parse(new TextDecoder().decode(out.body)) as T };
}

async function register(host: VerifyHost, model: Registered): Promise<void> {
  const began = performance.now();
  const { doc } = await commandLine<Registration>(host, 'model-register', model);
  setFacts({ registration: doc, registrationSeconds: (performance.now() - began) / 1000 });
}

const readRegistry = async () => setFacts({ registry: (await listModels()).map((m) => m.name) });
const openScript = (model: Registered) =>
  openInspector({
    tab: 'files',
    root: 'user',
    path: 'models',
    file: model.path.split('/')[1]!,
    line: null,
  });
const datasetFile = (statement: string | null = null) =>
  openInspector({
    tab: 'files',
    root: 'user',
    path: 'datasets',
    file: `${tour().facts.dataset}.sqlite`,
    line: null,
    sql: statement,
  });

/** Reload the catalogue as the client does, and read the trip's stale flag from it. */
async function isStale(): Promise<boolean> {
  const datasets = await refreshCatalogue();
  return datasets.find((f) => f.id === tour().facts.dataset)?.properties.stale === true;
}

/** Wait until the data layer has an answer for what the view now asks; the number of rows
 * the service told the client matched. */
async function settled(): Promise<number | null> {
  // The data layer reacts to a change of view on a later turn of the event loop.
  await new Promise((r) => setTimeout(r, 150));
  for (let i = 0; i < 600; i++) {
    const data = useData.getState().byContext[CONTEXT];
    if (data && !data.loading) return data.result?.matched ?? null;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('the data layer did not answer');
}

/** Wait for an event of the current step, as the trace reports it. */
async function seen(test: (e: LogEvent) => boolean): Promise<void> {
  const step = tour().step;
  for (let i = 0; i < 300; i++) {
    if (tour().events.some((e) => e.step === step && test(e))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

const viewText = () => JSON.stringify(useStore.getState().view);
/** The view is saved for the next start half a second after it last changed: wait until
 * the browser holds the view as it now is. */
async function sessionSaved(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (JSON.stringify((await readRecord('kv', 'session')) ?? null) === viewText()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('the view was not saved to browser storage');
}
let savingSession = false;
const FAVOURITE = 'Warm water';
const LAYOUT = 'First ten minutes';

/** The observation rows of a dataset file, per pack. */
const PER_PACK =
  'SELECT pack, count(*) AS rows, min(time) AS first, max(time) AS last FROM obs GROUP BY pack ORDER BY pack';
/** The moments more than one pack has a row for: how many, and the first. */
const SHARED_MOMENTS =
  'SELECT count(*), min(time) FROM (SELECT time FROM obs GROUP BY time HAVING count(*) > 1)';
/** The first rows from a moment on, in time order and then pack order. */
const sampleRows = (columns: string[], from: number) =>
  `SELECT strftime('%H:%M:%S', time, 'unixepoch') AS utc, ${columns.join(', ')} FROM obs WHERE time >= ${from} ORDER BY time, pack LIMIT 9`;

const ACTIONS: Record<number, (host: VerifyHost) => Promise<void>> = {
  1: async (host) => {
    const top = await fsList(`${host.manifest.tripRoot}/demo-trips`);
    const folder = top.entries.find((e) => e.kind === 'folder')!.path;
    const inside = await fsList(folder);
    setFacts({ folder, files: inside.entries.filter((e) => e.kind === 'file').map((e) => e.name) });
    await openTripFile(host, null, null);
  },
  2: async () => {
    const preview = await tripPreview(tour().facts.folder!);
    if (!('packs' in preview)) throw new Error('the trip is already imported');
    setFacts({ preview });
  },
  3: async () => {
    const started = await execute('trip-import', {
      folder: tour().facts.folder!,
      label: 'Synthetic trip',
    });
    if (!('job' in started)) throw new Error('the import did not start a job');
    watch(started.job);
    openInspector({ tab: 'files', root: 'user', path: '', file: 'user.sqlite', line: null });
  },
  5: async (host) => {
    // The preview no longer reads rows: the line comes from the worker's own report.
    const report = (e: LogEvent) => e.source === 'worker' && e.kind === 'quarantine';
    await seen(report);
    const first = tour().events.find(report)?.first as { file: string; line: number }[] | undefined;
    if (first?.[0]) await openTripFile(host, first[0].file, first[0].line);
  },
  6: async (host) => {
    // The build ran ahead of the reader: its file can be read now, by read-only SQL.
    await finished;
    const file = `datasets/${tour().facts.dataset}.sqlite`;
    const ask = async (text: string) => (await sql(host, 'user', file, text)).rows;
    const packs = (await ask(PER_PACK)) as [string, number, number, number][];
    const shared = (await ask(SHARED_MOMENTS))[0] as [number, number | null];
    // Columns a later stage adds (a model's output, the climatology comparison) carry a
    // double underscore: this stage is shown without them.
    const columns = (await sql(host, 'user', file, 'SELECT * FROM obs LIMIT 0')).columns;
    const statement = sampleRows(
      columns.filter((c) => !c.includes('__')).map((c) => `"${c}"`),
      shared[1] ?? packs[0]?.[2] ?? 0,
    );
    setFacts({
      stored: {
        packs: packs.map(([id, rows, first, last]) => ({ id, rows, first, last })),
        shared: shared[0],
        sql: statement,
      },
    });
    datasetFile(statement);
  },
  7: async () => openInspector({ tab: 'model', name: null }),
  8: async (host) => {
    const file = host.manifest.userFiles.find((f) => f.endsWith('.nc'));
    if (file) openInspector({ tab: 'files', root: 'user', path: '', file, line: null });
  },
  10: async () => {
    await finished;
    datasetFile();
  },
  11: async () => {
    await finished;
    const datasets = await refreshCatalogue();
    const d = datasets.find((f) => f.id === tour().facts.dataset)?.properties;
    if (!d?.time_start || !d.time_end) throw new Error('the imported dataset is not ready');
    updateContext(CONTEXT, { dataset: d.id, window: [fromIso(d.time_start), fromIso(d.time_end)] });
    setTour({ pane: 'client' });
    // The step ends once the panels have their rows, so that what it shows can be judged.
    await settled();
  },
  [at('model-script')]: async () => {
    await readRegistry();
    openScript(TURN_RATE);
  },
  [at('model-register')]: async (host) => {
    const refused = await commandLine<{ code: string }>(host, 'model-register', TURN_RATE, true);
    setFacts({ refused: { status: refused.status, code: refused.doc.code } });
    await register(host, TURN_RATE);
    await readRegistry();
    openInspector({ tab: 'model', name: TURN_RATE.descriptor.name });
  },
  [at('model-stale')]: async () => {
    setFacts({ flagged: await isStale() });
    openInspector({ tab: 'files', root: 'user', path: '', file: 'user.sqlite', line: null });
  },
  [at('model-rebuild')]: async () => {
    const started = await execute('dataset-rebuild', { dataset: tour().facts.dataset! });
    if (!('job' in started)) throw new Error('the rebuild did not start a job');
    watch(started.job);
  },
  [at('model-read')]: async (host) => openTripFile(host, null, null),
  [at('model-run')]: async () => openInspector({ tab: 'model', name: TURN_RATE.descriptor.name }),
  [at('model-store')]: async () => {
    await finished;
    datasetFile();
  },
  [at('model-seen')]: async () => {
    await finished;
    setFacts({ cleared: !(await isStale()) });
    setTour({ pane: 'client' });
  },
  [at('hang-script')]: async () => {
    await readRegistry();
    setFacts({ registration: null, registrationSeconds: null });
    openScript(BAD_HANG);
  },
  [at('hang-register')]: async (host) => register(host, BAD_HANG),
  [at('hang-refused')]: async () => {
    await readRegistry();
    await refreshCatalogue();
    openInspector({ tab: 'model', name: null });
  },
  [at('query-needs')]: async () => {
    setChip(false);
    setTour({ mapSlice: false, pane: 'client' });
    setWindow(null);
    await settled();
  },
  [at('query-window')]: async () => {
    setWindow(600);
    setTour({ pane: 'client' });
    setFacts({ matched: { window: await settled(), filter: null } });
  },
  [at('query-filter')]: async () => {
    setChip(true);
    setTour({ pane: 'client' });
    setFacts({ matched: { window: tour().facts.matched.window, filter: await settled() } });
  },
  [at('query-proof')]: async (host) => {
    const view = useStore.getState().view;
    const window = view.contexts.find((c) => c.id === CONTEXT)?.window;
    if (!window) throw new Error('the context has no window');
    const inWindow = `SELECT count(*) AS rows FROM obs WHERE time >= ${window[0]} AND time <= ${window[1]}`;
    const statement = chipSql() ? `${inWindow} AND ${chipSql()}` : inWindow;
    const file = `datasets/${tour().facts.dataset}.sqlite`;
    const count = async (text: string) =>
      (await sql(host, 'user', file, text)).rows[0]![0] as number;
    setFacts({
      proof: { sql: statement, count: await count(statement), inWindow: await count(inWindow) },
    });
    datasetFile(statement);
  },
  [at('query-map')]: async () => {
    setTour({ mapSlice: true, pane: 'client' });
    await seen((e) => e.kind === 'http' && e.path === '/collections/climatology/cube');
  },
  [at('store-open')]: async () => {
    await installStorageProbe();
    openInspector({ tab: 'storage', store: null });
    // The client's own start-up order: the last view, saving from now on, what was saved.
    await restoreSession();
    if (!savingSession) startSessionSaving();
    savingSession = true;
    await loadSaved();
    setChip(false);
    setTour({ mapSlice: false });
    setWindow(null);
    await settled();
    setKept({
      stores: (await readStores()).map((s) => ({ name: s.name, records: s.records.length })),
    });
  },
  [at('store-favourite')]: async () => {
    setChip(true);
    setTour({ pane: 'client' });
    const matched = await settled();
    await saveQuery(FAVOURITE, CONTEXT);
    const saved = useSavedPresets.getState().queries.find((q) => q.name === FAVOURITE);
    if (!saved) throw new Error('the client does not list the favourite it saved');
    setKept({
      matched,
      chips: JSON.stringify(contextChips()),
      favourite: await readRecord('savedQueries', saved.id),
    });
    openInspector({ tab: 'storage', store: 'savedQueries' });
  },
  [at('store-layout')]: async () => {
    setWindow(600);
    await settled();
    const saved = await savePresetAs(LAYOUT);
    setKept({ layoutView: viewText(), layout: await readRecord('presets', saved.id) });
    openInspector({ tab: 'storage', store: 'presets' });
  },
  [at('store-restart')]: async () => {
    setChip(false);
    setWindow(null);
    await settled();
    await sessionSaved();
    const left = viewText();
    setKept({ left });
    addEvent(
      'client',
      'restart',
      'the page drops the client’s view and its lists of what was saved, as closing the tab does',
      tour().step,
    );
    forget();
    await restoreSession();
    await loadSaved();
    const saved = useSavedPresets.getState();
    setKept({
      restart: {
        view: viewText(),
        queries: saved.queries.map((q) => q.name),
        presets: saved.presets.map((p) => p.name),
      },
    });
    setTour({ pane: 'client' });
    await settled();
    openInspector({ tab: 'storage', store: 'kv' });
  },
  [at('store-load')]: async () => {
    const query = useSavedPresets.getState().queries.find((q) => q.name === FAVOURITE);
    if (!query) throw new Error('the favourite was not offered');
    loadFavourite(query);
    setTour({ pane: 'client' });
    const matched = await settled();
    const chips = contextChips();
    setKept({
      loaded: {
        chips: JSON.stringify(chips.map(({ id: _id, ...rest }) => rest)),
        ids: chips.map((c) => c.id),
        matched,
      },
    });
  },
  [at('store-apply')]: async () => {
    const preset = useSavedPresets.getState().presets.find((p) => p.name === LAYOUT);
    if (!preset) throw new Error('the saved layout was not offered');
    applySaved(preset);
    setTour({ pane: 'client' });
    await settled();
    setKept({
      applied: {
        view: viewText(),
        record: JSON.stringify(await readRecord('presets', preset.id)),
      },
    });
    openInspector({ tab: 'storage', store: 'presets' });
  },
};

async function go(n: number): Promise<void> {
  setTour((s) => ({ step: n, visited: [...s.visited, n], busy: true, error: null }));
  try {
    const host = await ready!;
    await ACTIONS[n]?.(host);
  } catch (e) {
    setTour({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    setTour({ busy: false });
  }
}

/** Step the current process forward. A live step waits for the backend if it is still
 * starting. */
export async function next(): Promise<void> {
  const s = tour();
  if (s.busy || !ready || s.step >= span(STEPS[s.step]!.process).last) return;
  await go(s.step + 1);
}

/** Whether a process can be started: each needs the imported trip, and runs once. */
export function canStart(
  id: ProcessId,
  s: { visited: number[]; step: number; busy: boolean },
): boolean {
  if (s.busy || s.visited.includes(span(id).first)) return false;
  const imported = s.visited.includes(span('import').last);
  return imported && s.step === span(STEPS[s.step]!.process).last;
}

/** Start another process at its first step. */
export async function startProcess(id: ProcessId): Promise<void> {
  if (!ready || !canStart(id, tour())) return;
  await go(span(id).first);
}
