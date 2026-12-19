/**
 * What the tour does: it starts the backend, follows the trace, and performs each live
 * step with the analyst client's own API module, store and catalogue refresh. Steps of
 * the build are not performed here: the real worker runs them, and the tour reveals what
 * it reported.
 */
import { fromIso } from '@embarjo/contracts';
import { execute, fsList, getJob, setTransport, tripPreview } from '@client/api/api';
import { refreshCatalogue } from '@client/app/sync';
import { updateContext } from '@client/state/store';
import { startHost, type VerifyHost } from '../host';
import { json, roots } from './backend';
import { startProbe } from './probe';
import { openInspector, setFacts, setTour, tour, type LogEvent } from './state';
import { LAST } from './steps';
import { stepOf, type TraceEvent } from './trace';

export const CONTEXT = 'ctx-a';

let ready: Promise<VerifyHost> | null = null;
let finished: Promise<void> = Promise.resolve();

async function follow(host: VerifyHost): Promise<void> {
  let since = 0;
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
      step: stepOf(e, current),
    }));
    setTour((s) => ({ events: [...s.events, ...fresh] }));
  }
}

/** Start the two interpreters. The tour can be read, and Next pressed, before they answer. */
export function start(options: { pyodide: string; hangSeconds: number }): Promise<VerifyHost> {
  startProbe();
  const began = performance.now();
  const ticker = setInterval(() => {
    const s = ((performance.now() - began) / 1000).toFixed(0);
    setTour({ boot: { state: 'starting', text: `Starting the service: loading Python… ${s} s` } });
  }, 1000);
  ready = startHost({ ...options, onLog: (text) => console.log(text) })
    .then((host) => {
      setTransport(host.transport);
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

const ACTIONS: Record<number, (host: VerifyHost) => Promise<void>> = {
  1: async (host) => {
    const top = await fsList(`${host.manifest.tripRoot}/demo-trips`);
    const folder = top.entries.find((e) => e.kind === 'folder')!.path;
    const inside = await fsList(folder);
    setFacts({ folder, files: inside.entries.filter((e) => e.kind === 'file').map((e) => e.name) });
    await openTripFile(host, null, null);
  },
  2: async () => {
    setFacts({ preview: await tripPreview(tour().facts.folder!) });
  },
  3: async () => {
    const started = await execute('trip-import', {
      folder: tour().facts.folder!,
      label: 'Synthetic trip',
    });
    if (!('job' in started)) throw new Error('the import did not start a job');
    setFacts({ job: started.job, dataset: started.job.dataset });
    // The client waits on the job by polling it, as the app does.
    finished = (async () => {
      for (;;) {
        const job = await getJob(started.job.jobID);
        setFacts({ job });
        if (!['accepted', 'queued', 'running'].includes(job.status)) return;
        await new Promise((r) => setTimeout(r, 400));
      }
    })();
    openInspector({ tab: 'files', root: 'user', path: '', file: 'user.sqlite', line: null });
  },
  5: async (host) => {
    const bad = tour().facts.preview?.quarantined[0];
    if (bad) await openTripFile(host, bad.file, bad.line);
  },
  7: async () => openInspector({ tab: 'model', name: null }),
  8: async (host) => {
    const file = host.manifest.userFiles.find((f) => f.endsWith('.nc'));
    if (file) openInspector({ tab: 'files', root: 'user', path: '', file, line: null });
  },
  10: async () => {
    await finished;
    openInspector({
      tab: 'files',
      root: 'user',
      path: 'datasets',
      file: `${tour().facts.dataset}.sqlite`,
      line: null,
    });
  },
  11: async () => {
    await finished;
    const datasets = await refreshCatalogue();
    const d = datasets.find((f) => f.id === tour().facts.dataset)?.properties;
    if (!d?.time_start || !d.time_end) throw new Error('the imported dataset is not ready');
    updateContext(CONTEXT, { dataset: d.id, window: [fromIso(d.time_start), fromIso(d.time_end)] });
    setTour({ pane: 'client' });
  },
};

/** Step the process forward. A live step waits for the backend if it is still starting. */
export async function next(): Promise<void> {
  const s = tour();
  if (s.busy || s.step >= LAST || !ready) return;
  const n = s.step + 1;
  setTour({ step: n, busy: true, error: null });
  try {
    const host = await ready;
    await ACTIONS[n]?.(host);
  } catch (e) {
    setTour({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    setTour({ busy: false });
  }
}
