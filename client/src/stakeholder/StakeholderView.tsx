/**
 * Stakeholder "how it works" view (D-13), on the mock only and removed at release 1.0.
 *
 * A simplified client across the top and the backend as blocks below. The big button
 * runs the analyst's journey: a synthetic trip generated in the browser is imported, and
 * every block lights from the mock's REAL events (job stages, then real queries), not a
 * scripted animation. Each stage pauses with an explanation, using the mock-only
 * instrumentation hook (mock/README.md). The scientist block is a mock command line that
 * calls the mock's real registration endpoint.
 */
import { useEffect, useRef, useState } from 'react';
import { ORIGIN } from '@embarjo/contracts';
import { execute, getJob, listDatasets, queryObservations } from '../api/api';
import type { MockEvent } from '../backend/backend';
import { getBackend } from '../backend/current';
import { Dialog } from '../shell/Dialog';
import { useUi } from '../shell/ui';

export type BlockId = 'csv' | 'import' | 'store' | 'registry' | 'runner' | 'api' | 'client';

export const BLOCKS: { id: BlockId; title: string; detail: string }[] = [
  { id: 'csv', title: 'CSV files', detail: 'One folder per trip, files per sensor' },
  { id: 'import', title: 'Import and verification', detail: 'Order, check, quarantine, pair' },
  { id: 'registry', title: 'Model registry', detail: "Scientists' registered models" },
  { id: 'runner', title: 'Model runner', detail: 'Chunks of 10 000 rows, in order' },
  { id: 'store', title: 'SQLite store', detail: 'Rows, overview levels, versions' },
  { id: 'api', title: 'Service API', detail: 'OGC API: features, filters, jobs' },
];

/** What each build stage means, and which blocks it lights. */
export const STAGES: Record<string, { blocks: BlockId[]; text: string }> = {
  read: {
    blocks: ['csv', 'import'],
    text: 'Reading the trip CSV files in order and checking every row. Rows that fail are set aside (quarantined) and reported, never silently fixed.',
  },
  pair: {
    blocks: ['import'],
    text: 'Pairing the two sensors: each reading is matched to the nearest reading of the other sensor within half a second.',
  },
  models: {
    blocks: ['registry', 'runner'],
    text: "Running every registered scientist's model over the trip, 10 000 rows at a time, in dependency order. A failing model fails alone.",
  },
  climatology: {
    blocks: ['runner'],
    text: 'Comparing measured values with the monthly climatology along the track, giving an anomaly for each reading.',
  },
  levels: {
    blocks: ['store'],
    text: 'Pre-computing overview levels (10 s, 1 min, 10 min, 1 h) so a long trip can be drawn instantly at any zoom.',
  },
  store: {
    blocks: ['store'],
    text: 'Writing a new dataset version. The previous version stays until this one is complete.',
  },
};

type Lit = Record<BlockId, 'idle' | 'active' | 'done'>;
type Speed = 'step' | 'slow' | 'normal';
const DELAY: Record<Speed, number> = { step: Infinity, slow: 5000, normal: 1200 };
const IDLE: Lit = {
  csv: 'idle',
  import: 'idle',
  store: 'idle',
  registry: 'idle',
  runner: 'idle',
  api: 'idle',
  client: 'idle',
};

/** A small synthetic trip, generated in the browser by the mock's own generator. */
function demoSpec(n: number) {
  return {
    folder: `stakeholder-view/run-${n}`,
    label: `Synthetic: stakeholder view run ${n}`,
    start: '2026-05-04T08:00:00Z',
    durationSeconds: 2 * 3600,
    lat: 47.9,
    lon: -12.4,
    heading: 200,
    speed: 1.4,
    rowsPerFile: 1800,
    seed: 900 + n,
    fronts: [{ kind: 'front', at: 2700, deltaT: -1.4, width: 240 }],
    awkward: {},
  };
}

/** Example scripts the mock command line can register (their descriptors). */
const EXAMPLES: Record<string, unknown> = {
  'models/turn_rate.js': {
    name: 'turn_rate',
    version: '1.0.0',
    inputs: ['nav_heading'],
    outputs: [
      { name: 'rate', unit: '°/s', kind: 'continuous' },
      { name: 'manoeuvre', unit: '', kind: 'categorical' },
    ],
    annotations: [],
    seed: 0,
  },
  'models/bad_crash.js': {
    name: 'bad_crash',
    version: '1.0.0',
    inputs: ['ctd_temperature'],
    outputs: [{ name: 'value', unit: '°C', kind: 'continuous' }],
    annotations: [],
    seed: 0,
  },
};

export function StakeholderView() {
  const open = useUi((s) => s.stakeholderOpen);
  if (!open || !getBackend()?.mock) return null;
  return <View />;
}

function View() {
  const mock = getBackend()!.mock!;
  const [lit, setLit] = useState<Lit>(IDLE);
  const [order, setOrder] = useState<BlockId[]>([]);
  const [running, setRunning] = useState(false);
  const [explain, setExplain] = useState('Press start to follow one trip through the system.');
  const [waiting, setWaiting] = useState(false);
  const [speed, setSpeed] = useState<Speed>('normal');
  const [clientView, setClientView] = useState<string[]>([]);
  const [stale, setStale] = useState<string[]>([]);
  const speedRef = useRef(speed);
  const proceed = useRef<(() => void) | null>(null);
  const runs = useRef(0);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const light = (ids: BlockId[]) => {
    setLit((l) => {
      const next = { ...l };
      for (const k of Object.keys(next) as BlockId[])
        if (next[k] === 'active') next[k] = ids.includes(k) ? 'active' : 'done';
      for (const id of ids) next[id] = 'active';
      return next;
    });
    setOrder((o) => [...o, ...ids.filter((id) => !o.includes(id))]);
  };

  /** Show an explanation and wait: a click on Continue, or the speed's delay. */
  const pause = (text: string) =>
    new Promise<void>((resolve) => {
      setExplain(text);
      setWaiting(true);
      const done = () => {
        proceed.current = null;
        setWaiting(false);
        resolve();
      };
      proceed.current = done;
      const ms = DELAY[speedRef.current];
      if (Number.isFinite(ms)) setTimeout(() => proceed.current === done && done(), ms);
    });

  // Real mock events drive the backend blocks; held stages wait for the pause.
  useEffect(() => {
    const off = mock.onEvent((e: MockEvent) => {
      if (e.type !== 'held' || !e.stage) return;
      const stage = STAGES[e.stage];
      if (!stage) {
        void mock.releaseStage();
        return;
      }
      light(stage.blocks);
      void pause(stage.text).then(() => mock.releaseStage());
    });
    return () => {
      off();
      void mock.holdStages(false);
    };
  }, [mock]);

  const waitJob = async (id: string) => {
    for (;;) {
      const job = await getJob(id);
      if (['successful', 'failed', 'dismissed'].includes(job.status)) return job;
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  const runBuild = async (submit: () => Promise<string | null>) => {
    await mock.holdStages(true);
    try {
      const jobId = await submit();
      if (!jobId) return null;
      return await waitJob(jobId);
    } finally {
      await mock.holdStages(false);
    }
  };

  const start = async () => {
    setRunning(true);
    setLit(IDLE);
    setOrder([]);
    setClientView([]);
    try {
      runs.current += 1;
      const folder = await mock.addTrip(demoSpec(runs.current));
      light(['csv']);
      await pause(
        'A synthetic trip has just been generated in this browser: CSV files for two sensors, with some awkward rows planted on purpose.',
      );
      const job = await runBuild(async () => {
        const r = await execute('trip-import', {
          folder,
          label: `Synthetic: stakeholder view run ${runs.current}`,
        });
        return 'job' in r ? r.job.jobID : null;
      });
      if (!job || job.status !== 'successful') {
        setExplain(`The import did not finish: ${job?.message ?? 'no job'}`);
        return;
      }
      light(['api']);
      await pause('The dataset is ready. The service API now answers the client.');
      await clientJourney(job.dataset!);
      light([]);
      setExplain('Journey complete. Try the scientist command line, or press start again.');
    } catch (e) {
      setExplain(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  const clientJourney = async (dataset: string) => {
    const d = (await listDatasets()).find((f) => f.id === dataset)!.properties;
    const t0 = Date.parse(d.time_start!) / 1000;
    const t1 = Date.parse(d.time_end!) / 1000;
    const steps: [string, string, Parameters<typeof queryObservations>[0]][] = [
      [
        'observations-10m',
        'Whole trip at a glance: the client asks for the 10-minute overview level, a handful of rows instead of thousands.',
        base('observations-10m'),
      ],
      [
        'observations-10s',
        'Zooming in: the client asks a finer level for a shorter window.',
        { ...base('observations-10s'), end: t0 + 1800 },
      ],
      [
        'observations',
        'A filtered query: only readings warmer than 13 °C, as raw rows, filtered by the service.',
        {
          ...base('observations'),
          end: t0 + 3600,
          filter: { op: '>', args: [{ property: 'ctd_temperature' }, 13] },
        },
      ],
    ];
    function base(collection: string) {
      return {
        collection,
        dataset,
        variant: null,
        start: t0,
        end: t1,
        properties: ['ctd_temperature'],
        filter: null,
        rawFilter: false,
      };
    }
    for (const [collection, text, q] of steps) {
      light(['client', 'api', 'store']);
      const r = await queryObservations(q);
      setClientView((v) => [
        ...v,
        `${collection}: ${r.columns.length} rows${q.filter ? ' (filtered)' : ''}`,
      ]);
      await pause(text);
    }
  };

  const rebuild = async (ids: string[]) => {
    setStale([]);
    setRunning(true);
    try {
      for (const id of ids) {
        const job = await runBuild(async () => {
          const r = await execute('dataset-rebuild', { dataset: id });
          return 'job' in r ? r.job.jobID : null;
        });
        setExplain(`Rebuild of ${id}: ${job?.message ?? 'not started'}`);
      }
    } finally {
      setRunning(false);
    }
  };

  const close = () => useUi.setState({ stakeholderOpen: false });
  return (
    <Dialog title="How it works (stakeholder view, synthetic data)" onClose={close} wide>
      <div className="sv" data-testid="stakeholder-view" data-order={order.join(',')}>
        <section
          className={`sv-client sv-${lit.client}`}
          data-block="client"
          data-state={lit.client}
        >
          <strong>Analyst client</strong>
          <div className="sv-client-rows">
            {clientView.length ? (
              clientView.map((line) => <span key={line}>{line}</span>)
            ) : (
              <span className="muted">Waiting for data</span>
            )}
          </div>
        </section>
        <div className="sv-controls">
          <button
            className={`sv-start ${running ? 'on' : 'off'}`}
            onClick={() => void start()}
            disabled={running}
            data-testid="sv-start"
            aria-label={running ? 'Running' : 'Start'}
          >
            {running ? 'Running' : 'Start'}
          </button>
          <div className="sv-explain" data-testid="sv-explain">
            <p>{explain}</p>
            {waiting && (
              <button className="primary" onClick={() => proceed.current?.()}>
                Continue
              </button>
            )}
          </div>
          <label>
            Speed{' '}
            <select value={speed} onChange={(e) => setSpeed(e.target.value as Speed)}>
              <option value="normal">Normal</option>
              <option value="slow">Slow motion</option>
              <option value="step">Step by step</option>
            </select>
          </label>
        </div>
        <div className="sv-backend">
          {BLOCKS.map((b) => (
            <div
              key={b.id}
              className={`sv-block sv-${lit[b.id]}`}
              data-block={b.id}
              data-state={lit[b.id]}
            >
              <strong>{b.title}</strong>
              <span className="small muted">{b.detail}</span>
            </div>
          ))}
        </div>
        <ScientistConsole
          cli={mock.cli}
          busy={running}
          onStale={setStale}
          onRegistry={() => light(['registry'])}
        />
        {stale.length > 0 && (
          <div className="sv-stale" data-testid="sv-stale">
            {stale.length} dataset{stale.length > 1 ? 's are' : ' is'} now stale: built with an
            older set of models.
            <button className="primary" onClick={() => void rebuild(stale)}>
              Rebuild now
            </button>
            <button onClick={() => setStale([])}>Later</button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ScientistConsole({
  cli,
  busy,
  onStale,
  onRegistry,
}: {
  cli: (r: Request) => Promise<Response>;
  busy: boolean;
  onStale: (ids: string[]) => void;
  onRegistry: () => void;
}) {
  const [lines, setLines] = useState<string[]>(['Scientist command line (mock). Type "help".']);
  const [input, setInput] = useState('');
  const call = async (process: string, inputs: unknown) => {
    const r = await cli(
      new Request(`${ORIGIN}/processes/${process}/execution`, {
        method: 'POST',
        body: JSON.stringify({ inputs }),
      }),
    );
    return (await r.json()) as Record<string, unknown>;
  };
  const run = async (cmd: string) => {
    const out: string[] = [`$ ${cmd}`];
    const [tool, verb, arg] = cmd.trim().split(/\s+/);
    if (tool !== 'embarjo-model' || !verb || verb === 'help') {
      out.push(
        'embarjo-model list',
        'embarjo-model register models/turn_rate.js',
        'embarjo-model register models/bad_crash.js',
        'embarjo-model disable <name> | enable <name> | remove <name>',
      );
    } else if (verb === 'list') {
      const r = await cli(new Request(`${ORIGIN}/collections/models/items`));
      const body = (await r.json()) as { features: { properties: Record<string, string> }[] };
      for (const f of body.features)
        out.push(`${f.properties.name} ${f.properties.version} ${f.properties.state}`);
    } else if (verb === 'register' && arg) {
      const descriptor = EXAMPLES[arg];
      if (!descriptor) out.push(`error: no example script ${arg}`);
      else {
        onRegistry();
        const body = await call('model-register', { path: arg, descriptor });
        for (const c of (body.checks ?? []) as { check: string; ok: boolean; reason: string }[])
          out.push(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.check}${c.ok ? '' : `: ${c.reason}`}`);
        out.push(body.ok ? 'registered' : 'not registered');
        if (body.ok) onStale((body.stale as string[]) ?? []);
      }
    } else if (['disable', 'enable', 'remove'].includes(verb) && arg) {
      onRegistry();
      const body = await call(`model-${verb}`, { name: arg });
      out.push(body.code ? `error: ${String(body.description)}` : `${verb}d ${arg}`);
      if (!body.code) onStale((body.stale as string[]) ?? []);
    } else out.push('error: unknown command; type "help"');
    setLines((l) => [...l, ...out].slice(-200));
  };
  return (
    <section className="sv-console" data-block="scientist">
      <strong>Scientist</strong>
      <pre data-testid="sv-console">{lines.join('\n')}</pre>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const cmd = input;
          setInput('');
          void run(cmd);
        }}
      >
        <input
          aria-label="Scientist command"
          value={input}
          disabled={busy}
          placeholder="embarjo-model register models/turn_rate.js"
          onChange={(e) => setInput(e.target.value)}
        />
      </form>
    </section>
  );
}
