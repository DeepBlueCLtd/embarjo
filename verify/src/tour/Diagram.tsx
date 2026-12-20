/** The system in this tab: three threads and the files they share. Lit by the current step. */
import { openInspector, setTour, tour, useTour } from './state';
import { STEPS, type NodeId } from './steps';

interface Box {
  id: NodeId;
  title: string;
  detail: string;
  open?: () => void;
}

const files =
  (root: string, path: string, file: string | null = null) =>
  () =>
    openInspector({ tab: 'files', root, path, file, line: null });

/** The NetCDF file placed in the user data folder for the tour, if there is one. */
export const climatologyFile = () =>
  tour().host?.manifest.userFiles.find((f) => f.endsWith('.nc')) ?? null;

const GROUPS: { title: string; note: string; boxes: Box[] }[] = [
  {
    title: 'Page thread: client logic',
    note: 'the analyst client’s own store, data layer and API module',
    boxes: [
      {
        id: 'panels',
        title: 'Placeholder panels',
        detail: 'filter · time · plot · table · map',
        open: () => setTour({ pane: 'client' }),
      },
      {
        id: 'data-layer',
        title: 'Data layer',
        detail: 'needs → pump → one query at a time',
        open: () => setTour({ pane: 'client' }),
      },
      {
        id: 'browser-db',
        title: 'Browser storage',
        detail: 'layouts · favourites · last view',
        open: () => openInspector({ tab: 'storage', store: null }),
      },
    ],
  },
  {
    title: 'Web Worker 1: service (Python)',
    note: 'the real FastAPI service, behind its local-request guard',
    boxes: [
      { id: 'api', title: 'Service API', detail: 'OGC routes · guard · CQL2 · Arrow' },
      { id: 'jobs', title: 'Job queue', detail: 'one build at a time · beats' },
      {
        id: 'user-db',
        title: 'user.sqlite',
        detail: 'catalogue · jobs · models',
        open: files('user', '', 'user.sqlite'),
      },
      {
        id: 'datasets',
        title: 'datasets/',
        detail: 'one file per trip, disposable',
        open: files('user', 'datasets'),
      },
      {
        id: 'models',
        title: 'models/',
        detail: 'scientists’ Python',
        open: () => openInspector({ tab: 'model', name: null }),
      },
      {
        id: 'climatology',
        title: 'Climatology',
        detail: 'synthetic NetCDF',
        open: () => files('user', '', climatologyFile())(),
      },
      {
        id: 'trips',
        title: 'Trip folder',
        detail: 'CSV files, never changed',
        open: files('trips-1', ''),
      },
    ],
  },
  {
    title: 'Web Worker 2: build worker (Python)',
    note: 'the real build worker; on the PC a separate process',
    boxes: [
      { id: 'w-read', title: 'Read and check', detail: 'hash · quarantine' },
      { id: 'w-packs', title: 'Packs', detail: 'one row per reading' },
      { id: 'w-models', title: 'Model runner', detail: 'chunks · beats' },
      { id: 'w-climatology', title: 'Climatology', detail: 'compare along track' },
      { id: 'w-levels', title: 'Overview levels', detail: '10 s · 1 min · 10 min · 1 h' },
      { id: 'w-store', title: 'Store', detail: 'write the dataset file' },
    ],
  },
];

export function Diagram() {
  const step = useTour((s) => s.step);
  const busy = useTour((s) => s.busy);
  const ready = useTour((s) => s.boot.state === 'ready');
  const lit = new Set(STEPS[step]!.lights);
  return (
    <section className="ve-diagram" aria-label="System">
      {GROUPS.map((g, i) => (
        <div key={g.title} className={`ve-group${i > 0 && !ready ? ' ve-loading' : ''}`}>
          <h3>
            {g.title} <small>{g.note}</small>
          </h3>
          <div className="ve-boxes">
            {g.boxes.map((b) => (
              <button
                key={b.id}
                type="button"
                data-node={b.id}
                className={`ve-box${lit.has(b.id) ? ' ve-lit' : ''}${lit.has(b.id) && busy ? ' ve-working' : ''}`}
                disabled={!b.open || (!ready && i > 0)}
                onClick={b.open}
              >
                <strong>{b.title}</strong>
                <span>{b.detail}</span>
              </button>
            ))}
          </div>
          {i === 0 && (
            <div className="ve-link">⇅ HTTP requests, with the same headers as on the PC</div>
          )}
          {i === 1 && <div className="ve-link">⇅ JSON lines: job · progress · beat · result</div>}
        </div>
      ))}
      <p className="ve-hint">A box with a border you can press opens in the inspector.</p>
    </section>
  );
}
