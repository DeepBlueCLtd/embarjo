/**
 * Process 1 of the verification environment: import a trip, in eleven steps (decision
 * record 0008). A step names what it lights up in the diagram and what the reader is
 * told; what it does is in run.ts. Step 0 is the introduction, read while Python loads.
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

export interface Step {
  n: number;
  title: string;
  /** live: the tour makes real requests now. reveal: shows what the running build reported. */
  mode: 'explain' | 'live' | 'reveal';
  lights: NodeId[];
  narration: string;
}

export const STEPS: Step[] = [
  {
    n: 0,
    title: 'What you are looking at',
    mode: 'explain',
    lights: [],
    narration:
      'The real service and the real build worker are starting in this tab, in two Python interpreters compiled for the browser. The client logic on this page is the analyst client’s own state store and data layer. Nothing is mocked, nothing leaves the tab, and all data is synthetic. Next walks through the import of one trip; every message you will see is a real one.',
  },
  {
    n: 1,
    title: 'Choose a folder',
    mode: 'live',
    lights: ['panels', 'api', 'trips'],
    narration:
      'The client asks the service to list the trip folder. The service only reads the folder: trip files are kept in place and never changed. The files of the trip are open in the inspector.',
  },
  {
    n: 2,
    title: 'Preview',
    mode: 'live',
    lights: ['panels', 'api', 'trips'],
    narration:
      'Before anything is built, the service reads the files and reports, for each sensor pack, its files, time span and rows, the rows it would set aside, and whether the disk has room for the dataset.',
  },
  {
    n: 3,
    title: 'Start the import job',
    mode: 'live',
    lights: ['panels', 'api', 'jobs', 'user-db'],
    narration:
      'The client posts to the import process and gets 201 with a job. The job is queued (one build at a time) and the client polls it. The catalogue row is written to user.sqlite straight away, marked as building; the file is open in the inspector.',
  },
  {
    n: 4,
    title: 'The service starts the worker',
    mode: 'reveal',
    lights: ['jobs', 'w-read'],
    narration:
      'The job layer hands the job to a build worker as one JSON line. On the PC the worker is a separate process; here it is the second interpreter, reached over a message pipe. The build runs faster than you can read, so from here Next shows what the real worker reported at each stage.',
  },
  {
    n: 5,
    title: 'Read and check rows',
    mode: 'reveal',
    lights: ['trips', 'w-read'],
    narration:
      'The worker reads every file in order and hashes it. A row that cannot be used is quarantined with its reason; it never fails the import and is never silently repaired. The quarantined line is highlighted in the file.',
  },
  {
    n: 6,
    title: 'One row per pack reading',
    mode: 'reveal',
    lights: ['w-packs'],
    narration:
      'Each sensor pack keeps its own rows, tagged with its pack. Nothing is paired at import: a model that needs readings from several packs aligns them itself.',
  },
  {
    n: 7,
    title: 'Run the models',
    mode: 'reveal',
    lights: ['models', 'w-models', 'jobs'],
    narration:
      'Active models run in dependency order, a chunk of rows at a time. The worker sends a beat before and after every call so that the service can spot a hung model. The inspector shows the model and what went in and out of each chunk.',
  },
  {
    n: 8,
    title: 'Compare with climatology',
    mode: 'reveal',
    lights: ['w-climatology', 'api', 'climatology'],
    narration:
      'The worker reads the climatology collection from the service over HTTP, as a model would, and stores the difference beside each mapped parameter. Here that read crosses from one interpreter to the other. The inspector shows the climatology file, with the cell the worker read marked.',
  },
  {
    n: 9,
    title: 'Build overview levels',
    mode: 'reveal',
    lights: ['w-levels'],
    narration:
      'Four overview levels are computed, each a table of time buckets holding summaries, so a long window can be drawn without reading every row.',
  },
  {
    n: 10,
    title: 'Store and swap',
    mode: 'reveal',
    lights: ['w-store', 'datasets', 'jobs', 'user-db'],
    narration:
      'The dataset is written to a new file, the worker returns its result, and the service swaps the file into place and completes the catalogue row. The job is now successful, and the dataset file is open in the inspector.',
  },
  {
    n: 11,
    title: 'The analyst sees the trip',
    mode: 'live',
    lights: ['panels', 'data-layer', 'api', 'datasets'],
    narration:
      'The client refreshes its catalogue and gives the trip to context A. Each placeholder panel declares the parameters it needs; the data layer merges them, chooses raw rows or an overview level, and sends one query. The rows arrive as Arrow and every panel draws from the same result.',
  },
];

export const LAST = STEPS.length - 1;
