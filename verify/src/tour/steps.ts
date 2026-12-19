/**
 * The processes of the verification environment and their steps (decision record 0008):
 * import a trip, add a model and rebuild, a model that hangs, an analyst's query. A step
 * names what it lights up in the diagram and what the reader is told; what it does is in
 * run.ts. Steps are numbered through all processes; step 0 is the introduction, read
 * while Python loads.
 */
export type NodeId =
  | 'panels'
  | 'data-layer'
  | 'api'
  | 'jobs'
  | 'user-db'
  | 'datasets'
  | 'models'
  | 'climatology'
  | 'trips'
  | 'w-read'
  | 'w-packs'
  | 'w-models'
  | 'w-climatology'
  | 'w-levels'
  | 'w-store';

export type ProcessId = 'import' | 'model' | 'hang' | 'query';

export interface Step {
  n: number;
  /** A name for a step of the later processes, so that code need not know its number. */
  id?: string;
  process: ProcessId;
  title: string;
  /** live: the tour makes real requests now. reveal: shows what the running build reported. */
  mode: 'explain' | 'live' | 'reveal';
  lights: NodeId[];
  narration: string;
}

type Draft = Omit<Step, 'n' | 'process'>;

const IMPORT: Draft[] = [
  {
    title: 'What you are looking at',
    mode: 'explain',
    lights: [],
    narration:
      'The real service and the real build worker are starting in this tab, in two Python interpreters compiled for the browser. The client logic on this page is the analyst client’s own state store and data layer. Nothing is mocked, nothing leaves the tab, and all data is synthetic. Next walks through the import of one trip; three further processes then start from the buttons at the top. Every message you will see is a real one.',
  },
  {
    title: 'Choose a folder',
    mode: 'live',
    lights: ['panels', 'api', 'trips'],
    narration:
      'The client asks the service to list the trip folder. The service only reads the folder: trip files are kept in place and never changed. The files of the trip are open in the inspector.',
  },
  {
    title: 'Preview',
    mode: 'live',
    lights: ['panels', 'api', 'trips'],
    narration:
      'Before anything is built, the service reads the files and reports, for each sensor pack, its files, time span and rows, the rows it would set aside, and whether the disk has room for the dataset.',
  },
  {
    title: 'Start the import job',
    mode: 'live',
    lights: ['panels', 'api', 'jobs', 'user-db'],
    narration:
      'The client posts to the import process and gets 201 with a job. The job is queued (one build at a time) and the client polls it. The catalogue row is written to user.sqlite straight away, marked as building; the file is open in the inspector.',
  },
  {
    title: 'The service starts the worker',
    mode: 'reveal',
    lights: ['jobs', 'w-read'],
    narration:
      'The job layer hands the job to a build worker as one JSON line. On the PC the worker is a separate process; here it is the second interpreter, reached over a message pipe. The build runs faster than you can read, so from here Next shows what the real worker reported at each stage.',
  },
  {
    title: 'Read and check rows',
    mode: 'reveal',
    lights: ['trips', 'w-read'],
    narration:
      'The worker reads every file in order and hashes it. A row that cannot be used is quarantined with its reason; it never fails the import and is never silently repaired. The quarantined line is highlighted in the file.',
  },
  {
    title: 'One row per pack reading',
    mode: 'reveal',
    lights: ['w-packs'],
    narration:
      'Each sensor pack keeps its own rows, tagged with its pack. Nothing is paired at import: a model that needs readings from several packs aligns them itself.',
  },
  {
    title: 'Run the models',
    mode: 'reveal',
    lights: ['models', 'w-models', 'jobs'],
    narration:
      'Active models run in dependency order, a chunk of rows at a time. The worker sends a beat before and after every call so that the service can spot a hung model. The inspector shows the model and what went in and out of each chunk.',
  },
  {
    title: 'Compare with climatology',
    mode: 'reveal',
    lights: ['w-climatology', 'api', 'climatology'],
    narration:
      'The worker reads the climatology collection from the service over HTTP, as a model would, and stores the difference beside each mapped parameter. Here that read crosses from one interpreter to the other. The inspector shows the climatology file, with the cell the worker read marked.',
  },
  {
    title: 'Build overview levels',
    mode: 'reveal',
    lights: ['w-levels'],
    narration:
      'Four overview levels are computed, each a table of time buckets holding summaries, so a long window can be drawn without reading every row.',
  },
  {
    title: 'Store and swap',
    mode: 'reveal',
    lights: ['w-store', 'datasets', 'jobs', 'user-db'],
    narration:
      'The dataset is written to a new file, the worker returns its result, and the service swaps the file into place and completes the catalogue row. The job is now successful, and the dataset file is open in the inspector.',
  },
  {
    title: 'The analyst sees the trip',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'The client refreshes its catalogue and gives the trip to context A. Each placeholder panel declares the parameters it needs; the data layer merges them, chooses raw rows or an overview level, and sends one query. The rows arrive as Arrow and every panel draws from the same result.',
  },
];

const MODEL: Draft[] = [
  {
    id: 'model-script',
    title: 'A scientist’s script',
    mode: 'live',
    lights: ['models', 'api', 'user-db'],
    narration:
      'A model is a Python script with a descriptor (name, version, inputs, outputs) and a process function. This one derives a turn rate from the heading. It is in the models folder but not yet in the registry, so no build runs it. The script is open in the inspector.',
  },
  {
    id: 'model-register',
    title: 'Register it from the command line',
    mode: 'live',
    lights: ['api', 'jobs', 'models', 'w-models', 'user-db'],
    narration:
      'Only the helper’s command-line tool may change the registry. The page first sends the request as a browser would, with an Origin header, and is refused. It then sends it as the tool does. The service checks the descriptor and gives the model a trial run on synthetic rows, in the worker, before it records it.',
  },
  {
    id: 'model-stale',
    title: 'The trip is flagged stale',
    mode: 'live',
    lights: ['panels', 'api', 'user-db'],
    narration:
      'The new model’s input is a parameter of the imported trip, so the trip no longer matches the registry. The client reloads the catalogue and sees the flag. Staleness is shown, never acted on: no build has started.',
  },
  {
    id: 'model-rebuild',
    title: 'The analyst asks for a rebuild',
    mode: 'live',
    lights: ['panels', 'api', 'jobs'],
    narration:
      'The client posts to the rebuild process and gets a job, exactly as for an import. The dataset the analyst has been reading stays in place until the new one is complete.',
  },
  {
    id: 'model-read',
    title: 'The source files are read again',
    mode: 'reveal',
    lights: ['jobs', 'trips', 'w-read', 'w-packs'],
    narration:
      'A rebuild starts from the trip’s own files, not from the dataset: the worker reads and hashes every file again. Had a file changed since the import, the build would stop here and say which.',
  },
  {
    id: 'model-run',
    title: 'The new model runs with the others',
    mode: 'reveal',
    lights: ['models', 'w-models', 'jobs'],
    narration:
      'Every active model runs again, the new one among them, a chunk at a time and in dependency order. The inspector shows the new model and what went in and out of each of its chunks.',
  },
  {
    id: 'model-store',
    title: 'Store and swap',
    mode: 'reveal',
    lights: ['w-climatology', 'w-levels', 'w-store', 'datasets', 'jobs', 'user-db'],
    narration:
      'The comparison with climatology and the overview levels are computed again, the new file is written beside the old one, and the service swaps it into place once the worker has returned its result.',
  },
  {
    id: 'model-seen',
    title: 'The analyst sees the new parameters',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'The client reloads the catalogue and the trip’s parameters. The flag has gone, and the model’s outputs can now be chosen in a panel or a filter like any measured parameter.',
  },
];

const HANG: Draft[] = [
  {
    id: 'hang-script',
    title: 'A script that never returns',
    mode: 'live',
    lights: ['models'],
    narration:
      'This example model is deliberately bad: its process function never returns. A scientist’s script can do this by accident, and it must not take the service with it. The script is open in the inspector.',
  },
  {
    id: 'hang-register',
    title: 'Register it: the trial run stops answering',
    mode: 'live',
    lights: ['api', 'jobs', 'w-models'],
    narration:
      'The page sends the registration as the command-line tool does. The descriptor passes its checks, so the service gives the model its trial run in the worker. The worker reports that the model has started and then nothing more. This step waits for the hang limit, which this page sets to a few seconds (120 on the PC).',
  },
  {
    id: 'hang-kill',
    title: 'The service ends the worker',
    mode: 'reveal',
    lights: ['jobs', 'w-models', 'models'],
    narration:
      'With no progress for the hang limit, the job layer stops the worker. On the PC that kills a process; here the page ends the second interpreter and starts a fresh one. The service then runs the trial again without the hung model, so that the other models’ outcomes are still known.',
  },
  {
    id: 'hang-refused',
    title: 'The registration is refused',
    mode: 'live',
    lights: ['api', 'user-db', 'panels'],
    narration:
      'The answer lists every check; the trial run failed and names the reason. Nothing was recorded: the registry is as it was, the trip is not flagged, and the service went on answering throughout.',
  },
];

const QUERY: Draft[] = [
  {
    id: 'query-needs',
    title: 'Panels declare what they need',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'The view is set to the whole trip with no filter. No panel asks the service for anything: each declares the parameters it needs, and the data layer merges them into one request for the context. The rows come back as Arrow and every panel draws from the same result.',
  },
  {
    id: 'query-window',
    title: 'The analyst narrows the time window',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'The time controller changes one thing, the window in the view. The data layer sees that its result is out of date, decides again between raw rows and an overview level from the window’s length and the number of packs, and sends one new request.',
  },
  {
    id: 'query-filter',
    title: 'The analyst adds a filter',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'A filter chip is part of the view. The client turns the chips of a context into one CQL2 expression and posts it with the same query; the service applies it after the time window and reports how many rows matched.',
  },
  {
    id: 'query-proof',
    title: 'The same question, asked of the file',
    mode: 'live',
    lights: ['api', 'datasets'],
    narration:
      'To show that the answer is what the dataset file holds, the page counts the same rows with a read-only SQL statement through the inspect route, and compares. The statement is open in the inspector and can be edited and run again.',
  },
  {
    id: 'query-map',
    title: 'The map asks for climatology',
    mode: 'live',
    lights: ['panels', 'api', 'climatology'],
    narration:
      'The map is the only panel with a second source: a horizontal slice of the climatology for the area of the track, in the month of the window. It asks the climatology collection directly, as an EDR cube, and gets CoverageJSON.',
  },
];

export const PROCESSES: { id: ProcessId; title: string; steps: Draft[] }[] = [
  { id: 'import', title: 'Import a trip', steps: IMPORT },
  { id: 'model', title: 'Add a model and rebuild', steps: MODEL },
  { id: 'hang', title: 'A model that hangs', steps: HANG },
  { id: 'query', title: 'An analyst’s query', steps: QUERY },
];

export const STEPS: Step[] = PROCESSES.flatMap((p) =>
  p.steps.map((s) => ({ ...s, process: p.id })),
).map((s, n) => ({ ...s, n }));

/** The first and last step of a process. The introduction (step 0) belongs to the import. */
export function span(id: ProcessId): { first: number; last: number } {
  const own = STEPS.filter((s) => s.process === id);
  return { first: own[0]!.n, last: own.at(-1)!.n };
}

/** The number of a named step. */
export function at(id: string): number {
  const step = STEPS.find((s) => s.id === id);
  if (!step) throw new Error(`no step ${id}`);
  return step.n;
}

/** A step's place in its own process, as the reader is told it: "Step 3 of 8". */
export function place(n: number): { index: number; of: number } {
  const { first, last } = span(STEPS[n]!.process);
  // The introduction is not counted among the import's steps.
  const lead = first === 0 ? 0 : first - 1;
  return { index: n - lead, of: last - lead };
}
