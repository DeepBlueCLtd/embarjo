/**
 * The walkthrough's scenarios. Each is an async generator: the presenter's Next asks for
 * the next step, the generator makes the real request behind it, then yields the step.
 *
 * On the mock, builds are paused at every stage with the mock-only instrumentation hook
 * (mock/README.md), so build steps are live. The real service has no such hook: there the
 * build runs at full speed, the job's progress messages are recorded as it runs, and the
 * stages are then shown one per Next, marked "recorded".
 */
import { ORIGIN } from '@embarjo/contracts';
import type { DatasetProperties, JobInfo } from '@embarjo/contracts';
import type { ObservationQuery } from '../api/api';
import {
  execute,
  getJob,
  listDatasets,
  listModels,
  queryObservations,
  tripPreview,
} from '../api/api';
import type { Backend, MockEvent } from '../backend/backend';
import type { Stage, Step } from './steps';
import type { Layout } from './components';
import { LAYOUTS } from './components';
import { BUILD_STAGES, fitStep, plural, stageFromMessage, stageStep } from './steps';

export type ScenarioId = 'import' | 'explore' | 'scientist';

export const SCENARIOS: { id: ScenarioId; title: string; summary: string }[] = [
  {
    id: 'import',
    title: 'A trip is imported',
    summary:
      'CSV files to a ready dataset: checking, tagging sensor packs, models, overview levels.',
  },
  {
    id: 'explore',
    title: 'The analyst explores a trip',
    summary: 'The client asks for data at different zoom levels, then a filtered query.',
  },
  {
    id: 'scientist',
    title: 'A scientist registers a model',
    summary: 'Registration checks, the registry changes, trips go stale and are rebuilt.',
  },
];

export type Scenario = AsyncGenerator<Step, void, void>;

export function startScenario(id: ScenarioId, backend: Backend): Scenario {
  const steps =
    id === 'import'
      ? importScenario(backend)
      : id === 'explore'
        ? exploreScenario()
        : scientistScenario(backend);
  return fitted(steps, LAYOUTS[id]);
}

/** Each step fitted to the process's layout; closing it closes the inner scenario. */
async function* fitted(steps: Scenario, layout: Layout): Scenario {
  try {
    for await (const step of steps) yield fitStep(step, layout);
  } finally {
    await steps.return();
  }
}

// Builds --------------------------------------------------------------------------------

const TERMINAL = ['successful', 'failed', 'dismissed'];

async function pollJob(id: string, onUpdate?: (j: JobInfo) => void, every = 150): Promise<JobInfo> {
  for (;;) {
    const job = await getJob(id);
    onUpdate?.(job);
    if (TERMINAL.includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, every));
  }
}

const activeModelNames = async () =>
  (await listModels()).filter((m) => m.state === 'active').map((m) => m.name);

/**
 * Submits a build and yields one step per stage, then the finished step. `request`
 * describes the submission for the first step.
 */
async function* buildSteps(
  backend: Backend,
  request: { process: string; inputs: Record<string, unknown>; what: string },
): Scenario {
  const models = await activeModelNames();
  const mock = backend.mock;
  const held: MockEvent[] = [];
  let wake: (() => void) | null = null;
  const off = mock?.onEvent((e) => {
    if (e.type !== 'held') return;
    held.push(e);
    wake?.();
  });
  if (mock) await mock.holdStages(true);
  try {
    const r = await execute(request.process, request.inputs);
    if (!('job' in r)) throw new Error(`${request.process} did not start a job`);
    const jobId = r.job.jobID;
    yield {
      title: `The client asks for ${request.what}`,
      source: 'live',
      narration:
        'The request goes to the service API, which checks it and starts a background job. The client gets a job number straight away and keeps working; it follows the job by asking for its status.',
      active: {
        client: `Requested ${request.what}`,
        api: 'Checks the request, starts a job',
        jobs: `Job ${jobId}: ${r.job.status}`,
      },
      messages: [
        { from: 'client', to: 'api', label: `POST /processes/${request.process}/execution` },
        { from: 'api', to: 'jobs', label: 'Queue the build' },
        { from: 'api', to: 'client', label: `201 Created · job ${jobId}` },
      ],
    };

    let final: JobInfo;
    if (mock) {
      // Live: the mock holds the job at each stage until the presenter presses Next.
      const done = pollJob(jobId);
      for (;;) {
        const next = held.shift();
        if (!next) {
          const finished = await Promise.race([
            done.then(() => true),
            new Promise<false>((res) => (wake = () => res(false))),
          ]);
          wake = null;
          if (finished && !held.length) break;
          continue;
        }
        if (next.job?.jobID !== jobId || !next.stage) {
          await mock.releaseStage();
          continue;
        }
        const job = await getJob(jobId);
        yield stageStep(next.stage as Stage, job.message, job.progress, 'live', models);
        await mock.releaseStage();
      }
      final = await done;
    } else {
      // Recorded: poll quickly and keep each stage the job reported.
      const seen: { stage: Stage; message: string; progress: number }[] = [];
      final = await pollJob(
        jobId,
        (j) => {
          const stage = stageFromMessage(j.message);
          if (stage && seen.at(-1)?.stage !== stage)
            seen.push({ stage, message: j.message, progress: j.progress });
        },
        40,
      );
      // A small build can finish between two polls. Stages the job did not show while
      // it ran are still explained, marked as explanation only.
      for (const b of BUILD_STAGES) {
        const s = seen.find((x) => x.stage === b.stage);
        yield s
          ? stageStep(s.stage, s.message, s.progress, 'recorded', models)
          : stageStep(b.stage, b.message, b.progress, 'scripted', models);
      }
    }

    const ok = final.status === 'successful';
    yield {
      title: ok ? 'The build is finished' : `The build ended: ${final.status}`,
      source: mock ? 'live' : 'recorded',
      narration: ok
        ? 'The job reports success. The catalogue now lists the dataset as ready, and the client, which has been asking for the job status, shows it to the analyst.'
        : `The job did not succeed, and says why: "${final.message}". Nothing is silently patched: the analyst sees this message.`,
      active: {
        jobs: `${final.status} · ${final.message}`,
        catalogue: ok ? `Dataset ${final.dataset ?? ''} ready` : 'Unchanged',
        client: ok ? 'Shows the trip as ready' : 'Shows the failure',
      },
      messages: [
        { from: 'jobs', to: 'catalogue', label: ok ? 'Dataset ready' : 'Build failed' },
        { from: 'client', to: 'api', label: `GET /jobs/${final.jobID}` },
        { from: 'api', to: 'client', label: `status: ${final.status}` },
      ],
    };
  } finally {
    off?.();
    if (mock) await mock.holdStages(false);
  }
}

// Scenario: a trip is imported ------------------------------------------------------------

function demoSpec(run: string, seed: number) {
  return {
    folder: `walkthrough/run-${run}`,
    label: `Synthetic: walkthrough run ${run}`,
    start: '2026-05-04T08:00:00Z',
    durationSeconds: 2 * 3600,
    lat: 47.9,
    lon: -12.4,
    heading: 200,
    speed: 1.4,
    rowsPerFile: 1800,
    packs: 2,
    seed,
    fronts: [{ kind: 'front', at: 2700, deltaT: -1.4, width: 240 }],
    awkward: {},
  };
}

async function* importScenario(backend: Backend): Scenario {
  if (backend.mock) {
    // A new folder every time: earlier runs are kept in this preview's browser storage.
    const run = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    const folder = await backend.mock.addTrip(demoSpec(run, Date.now() % 1000));
    const preview = await tripPreview(folder);
    if (!('packs' in preview)) throw new Error(`${folder} is already imported`);
    const files = preview.packs.reduce((n, s) => n + s.files.length, 0);
    yield {
      title: 'A trip arrives as CSV files',
      source: 'live',
      narration: `A synthetic trip has just been generated in this browser: ${files} CSV files from ${preview.packs.length} sensor packs, in the folder "${folder}". The service previews the folder before anything is imported: which files belong to which sensor pack, each pack's time span, and gaps or overlaps between files. It reads only the start and end of each file; rows are checked by the import.`,
      active: {
        csv: `${files} files · ${preview.packs.map((s) => s.id).join(', ')}`,
        api: 'Previews the folder',
      },
      messages: [
        { from: 'client', to: 'api', label: 'POST /processes/trip-preview' },
        { from: 'csv', to: 'api', label: `${files} files listed` },
        {
          from: 'api',
          to: 'client',
          label: `about ${preview.packs.reduce((n, s) => n + s.estimated_rows, 0)} rows`,
        },
      ],
    };
    yield* buildSteps(backend, {
      process: 'trip-import',
      inputs: { folder, label: `Synthetic: walkthrough run ${run}` },
      what: 'an import',
    });
  } else {
    const ready = (await listDatasets()).filter((d) => d.properties.status === 'ready');
    const d = ready[0]?.properties;
    if (!d) {
      yield noTrip();
      return;
    }
    yield {
      title: 'A trip already on this PC',
      source: 'live',
      narration: `On the real service the walkthrough cannot create CSV files on this PC, so it rebuilds a trip that is already imported: "${d.label}". A rebuild runs exactly the same steps as an import, from the CSV files kept in place.`,
      active: { catalogue: `${plural(ready.length, 'trip')} ready`, csv: d.source_folder },
      messages: [
        { from: 'client', to: 'api', label: 'GET /collections/datasets/items' },
        { from: 'api', to: 'catalogue', label: 'Read the catalogue' },
        { from: 'api', to: 'client', label: plural(ready.length, 'trip') },
      ],
    };
    yield* buildSteps(backend, {
      process: 'dataset-rebuild',
      inputs: { dataset: d.id },
      what: 'a rebuild',
    });
  }
}

function noTrip(): Step {
  return {
    title: 'No trip to show',
    source: 'live',
    narration: 'The catalogue has no ready trip. Import one in the app first, then start again.',
    active: { catalogue: 'No ready trips' },
    messages: [],
  };
}

// Scenario: the analyst explores a trip ---------------------------------------------------

async function* exploreScenario(): Scenario {
  const all = await listDatasets();
  const ready = all.filter((d) => d.properties.status === 'ready' && d.properties.time_start);
  yield {
    title: 'The analyst opens the catalogue',
    source: 'live',
    narration:
      'The client asks the service for the list of trips. The catalogue lives in one small file, user.sqlite, which is the only file the service keeps and migrates; everything else can be rebuilt.',
    active: {
      client: 'Shows the trip list',
      api: 'Reads the catalogue',
      catalogue: `${all.length} trips`,
    },
    messages: [
      { from: 'client', to: 'api', label: 'GET /collections/datasets/items' },
      { from: 'api', to: 'catalogue', label: 'Read the catalogue' },
      { from: 'catalogue', to: 'api', label: plural(all.length, 'trip') },
      { from: 'api', to: 'client', label: `${ready.length} ready` },
    ],
  };
  const d = ready.at(-1)?.properties;
  if (!d) {
    yield noTrip();
    return;
  }
  yield* querySteps(d);
}

async function* querySteps(d: DatasetProperties): Scenario {
  const t0 = Date.parse(d.time_start!) / 1000;
  const t1 = Date.parse(d.time_end!) / 1000;
  const base = {
    dataset: d.id,
    variant: null,
    start: t0,
    end: t1,
    properties: ['temperature'],
    filter: null,
    rawFilter: false,
  };
  const hours = ((t1 - t0) / 3600).toFixed(1);
  const steps: {
    title: string;
    q: ObservationQuery;
    what: string;
    narration: string;
    store: string;
  }[] = [
    {
      title: 'The whole trip at a glance',
      q: { ...base, collection: 'observations-10m' },
      what: `whole trip (${hours} h)`,
      narration: `The analyst opens "${d.label}". To draw the whole trip, the client asks for the 10-minute overview level: a handful of pre-computed rows instead of every reading. The service answers in a compact columnar format (Arrow).`,
      store: 'Reads 10-minute overview rows',
    },
    {
      title: 'Zooming in',
      q: { ...base, collection: 'observations-10s', end: t0 + 1800 },
      what: 'first 30 minutes',
      narration:
        'The analyst zooms in to half an hour. The client now asks for the finer 10-second level, for the shorter window only, so the amount of data stays small at every zoom.',
      store: 'Reads 10-second overview rows',
    },
    {
      title: 'A filtered query',
      q: {
        ...base,
        collection: 'observations',
        end: t0 + 3600,
        filter: { op: '>', args: [{ property: 'temperature' }, 13] },
      },
      what: 'first hour, warmer than 13 °C',
      narration:
        'The analyst asks for readings warmer than 13 °C in the first hour. The filter is sent as a standard OGC filter (CQL2); the service applies it and returns only the matching raw readings.',
      store: 'Reads raw rows; filter applied',
    },
  ];
  for (const s of steps) {
    const r = await queryObservations(s.q);
    const rows = r.columns.length;
    const filtered = s.q.filter !== null;
    yield {
      title: s.title,
      source: 'live',
      narration: s.narration,
      active: {
        client: `Draws ${rows} rows`,
        api: filtered ? 'Applies the filter (CQL2)' : `Serves ${s.q.collection}`,
        store: s.store,
      },
      messages: [
        {
          from: 'client',
          to: 'api',
          label: `${filtered ? 'POST' : 'GET'} ${s.q.collection} · ${s.what}`,
        },
        { from: 'api', to: 'store', label: `Read ${s.q.collection}` },
        { from: 'store', to: 'api', label: filtered ? `${r.matched} matched` : `${rows} rows` },
        { from: 'api', to: 'client', label: `Arrow · ${rows} rows` },
      ],
    };
  }
}

// Scenario: a scientist registers a model -------------------------------------------------

const TURN_RATE = {
  name: 'turn_rate',
  version: '1.0.0',
  inputs: ['heading'],
  outputs: [
    { name: 'rate', unit: '°/s', kind: 'continuous' },
    { name: 'manoeuvre', unit: '', kind: 'categorical' },
  ],
  annotations: [],
  seed: 0,
};

interface RegisterResult {
  ok: boolean;
  checks?: { check: string; ok: boolean; reason: string | null }[];
  stale?: string[];
}

async function* scientistScenario(backend: Backend): Scenario {
  const command = 'embarjo-model register models/turn_rate.py';
  const before = await listModels();
  let result: RegisterResult | null = null;
  if (backend.mock) {
    // The mock's command-line transport sends no Origin, as the real helper CLI does.
    const res = await backend.mock.cli(
      new Request(`${ORIGIN}/processes/model-register/execution`, {
        method: 'POST',
        body: JSON.stringify({ inputs: { path: 'models/turn_rate.js', descriptor: TURN_RATE } }),
      }),
    );
    result = (await res.json()) as RegisterResult;
  }
  yield {
    title: 'A scientist registers a model',
    source: backend.mock ? 'live' : 'scripted',
    narration: backend.mock
      ? 'A scientist has written a model that works out the turn rate from the heading. They register it from the command line on this PC. The command line talks to the same service API as the client; only requests from this PC are accepted.'
      : 'A scientist registers a model from the command line on this PC. Registration changes the registry, so on the real service only the helper command line does it: this step is described, not run.',
    active: { cli: `$ ${command}`, api: 'Accepts a request from this PC only' },
    messages: [{ from: 'cli', to: 'api', label: 'POST /processes/model-register' }],
  };

  const checks = result?.checks ?? [];
  yield {
    title: 'Checks and a trial run',
    source: backend.mock ? 'live' : 'scripted',
    narration:
      'Before the model is accepted, the service checks it: the script exists, its description is complete, its inputs exist, its units are known, its outputs do not clash, and models do not depend on each other in a loop. Then it runs the model once on 10 000 synthetic rows.',
    active: {
      runner: 'Trial run on 10 000 synthetic rows',
      api: checks.length
        ? `${checks.filter((c) => c.ok).length} of ${checks.length} checks passed`
        : 'Runs the registration checks',
      cli: checks.length ? (result?.ok ? 'registered' : 'not registered') : 'Waits for the result',
    },
    messages: [
      { from: 'api', to: 'runner', label: 'Trial run' },
      {
        from: 'runner',
        to: 'api',
        label: checks.find((c) => !c.ok)?.reason ?? 'Outputs look right',
      },
      {
        from: 'api',
        to: 'cli',
        label: result ? (result.ok ? 'registered' : 'not registered') : 'Result',
      },
    ],
  };

  const after = await listModels();
  const active = after.filter((m) => m.state === 'active');
  const datasets = await listDatasets();
  const stale = backend.mock
    ? (result?.stale ?? [])
    : datasets.filter((d) => d.properties.stale).map((d) => d.properties.id);
  yield {
    title: 'The registry changes; trips go stale',
    source: 'live',
    narration: `${
      backend.mock
        ? `The registry now lists ${after.length} models (it listed ${before.length} before).`
        : `The registry on this PC lists ${after.length} models.`
    } Every trip built with an older set of models is stale: it is flagged, not rebuilt behind the analyst's back. ${stale.length} trip${stale.length === 1 ? ' is' : 's are'} stale now.`,
    active: {
      catalogue: plural(active.length, 'active model'),
      client: stale.length ? `${stale.length} stale: rebuild now or later?` : 'Nothing stale',
    },
    messages: [
      ...(backend.mock
        ? [{ from: 'api', to: 'catalogue', label: 'Register turn_rate 1.0.0' } as const]
        : []),
      { from: 'client', to: 'api', label: 'GET /collections/datasets/items' },
      { from: 'api', to: 'client', label: `${stale.length} stale` },
    ],
  };

  const first = stale[0];
  if (!first) return;
  const label = datasets.find((d) => d.properties.id === first)?.properties.label ?? first;
  yield {
    title: 'The analyst chooses "Rebuild now"',
    source: 'scripted',
    narration: `The analyst rebuilds "${label}". A rebuild reads the CSV files again and runs every active model, including the new one.`,
    active: { client: `Rebuild ${label}` },
    messages: [],
  };
  yield* buildSteps(backend, {
    process: 'dataset-rebuild',
    inputs: { dataset: first },
    what: 'a rebuild',
  });
}
