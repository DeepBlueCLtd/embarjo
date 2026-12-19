/**
 * What one step of the walkthrough shows. A step is produced only after the real request
 * behind it has been made, so its labels and messages carry real values.
 */
import type { Layout, NodeId } from './components';
import { shown } from './components';

/** A message travelling from one component to another, with what it carries. */
export interface Msg {
  from: NodeId;
  to: NodeId;
  label: string;
}

/**
 * Where a step's content comes from:
 * - live: made from a request to the backend at the moment the presenter pressed Next;
 * - recorded: observed from a real job on the backend, shown at the presenter's pace;
 * - scripted: an explanation only, with no request behind it.
 */
export type Source = 'live' | 'recorded' | 'scripted';

export interface Step {
  title: string;
  narration: string;
  source: Source;
  /** Components doing work in this step, each with a label saying what it is doing. */
  active: Partial<Record<NodeId, string>>;
  messages: Msg[];
}

/** Build stages: the names the build reports (contract §4 job message) and what they show. */
export type Stage = 'read' | 'packs' | 'models' | 'climatology' | 'levels' | 'store';

/**
 * The stage a job's progress message belongs to. Both the service and the mock send these
 * messages (service/src/embarjo_service/build_worker.py, mock/src/build.ts).
 */
export function stageFromMessage(message: string): Stage | null {
  const m = message.toLowerCase();
  if (m.startsWith('reading') || m.startsWith('selecting window')) return 'read';
  if (m.startsWith('storing one row per pack')) return 'packs';
  if (m.startsWith('running models') || m.startsWith('models:')) return 'models';
  if (m.startsWith('comparing with climatology')) return 'climatology';
  if (m.startsWith('building overview levels')) return 'levels';
  if (m.startsWith('writing dataset')) return 'store';
  return null;
}

/** The stages of an import or rebuild in order, with the message and progress each reports. */
export const BUILD_STAGES: { stage: Stage; message: string; progress: number }[] = [
  { stage: 'read', message: 'Reading and checking trip files', progress: 2 },
  { stage: 'packs', message: 'Storing one row per pack reading', progress: 15 },
  { stage: 'models', message: 'Running models', progress: 25 },
  { stage: 'climatology', message: 'Comparing with climatology', progress: 72 },
  { stage: 'levels', message: 'Building overview levels', progress: 80 },
  { stage: 'store', message: 'Writing dataset', progress: 95 },
];

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const STAGE_TITLES: Record<Stage, string> = {
  read: 'Reading and checking the trip files',
  packs: 'One row per sensor pack reading',
  models: "Running the scientists' models",
  climatology: 'Comparing with climatology',
  levels: 'Building overview levels',
  store: 'Writing a new dataset version',
};

/** The step for one build stage, labelled with the job's own message and progress. */
export function stageStep(
  stage: Stage,
  message: string,
  progress: number,
  source: Source,
  models: string[],
): Step {
  const doing = `${message} · ${progress}%`;
  const title = STAGE_TITLES[stage];
  switch (stage) {
    case 'read':
      return {
        title,
        source,
        narration:
          'The build worker reads the trip CSV files in time order and checks every row. Rows that fail are set aside (quarantined) and reported, never silently fixed. The CSV files themselves are never changed.',
        active: { csv: 'Files read in order', import: doing },
        messages: [
          { from: 'jobs', to: 'import', label: 'Start: read the trip' },
          { from: 'csv', to: 'import', label: 'CSV rows, file by file' },
        ],
      };
    case 'packs':
      return {
        title,
        source,
        narration:
          'Every sensor pack carries the same instruments. Each pack reading is kept as its own row, tagged with its pack, ordered by time and then pack. Nothing is matched or paired at import: a model that needs several packs lines them up itself.',
        active: { import: doing },
        messages: [],
      };
    case 'models':
      return {
        title,
        source,
        narration:
          'Every active model from the registry runs over the rows, a time span at a time (at most 10 000 rows of any one pack), once per pack unless it asks for all packs, in dependency order. A failing model fails alone; the rest of the build carries on. Models run only here, during a build, never while the analyst is looking at data.',
        active: { catalogue: `Active models: ${models.join(', ') || 'none'}`, runner: doing },
        messages: [
          {
            from: 'catalogue',
            to: 'runner',
            label: plural(models.length, 'active model'),
          },
          { from: 'import', to: 'runner', label: 'Pack rows, in time chunks' },
        ],
      };
    case 'climatology':
      return {
        title,
        source,
        narration:
          'Measured values are compared with the monthly climatology along the track, giving an anomaly for every reading.',
        active: { edr: 'Monthly climatology along the track', runner: doing },
        messages: [{ from: 'edr', to: 'runner', label: 'Climatology values' }],
      };
    case 'levels':
      return {
        title,
        source,
        narration:
          'Overview levels are pre-computed (10 s, 1 min, 10 min, 1 h), so a long trip can be drawn instantly at any zoom.',
        active: { levels: doing },
        messages: [{ from: 'runner', to: 'levels', label: 'Rows with model outputs' }],
      };
    case 'store':
      return {
        title,
        source,
        narration:
          'The rows and overview levels are written as a new dataset version. The previous version stays until this one is complete. Dataset files are disposable: they can always be rebuilt from the CSV files.',
        active: { store: doing },
        messages: [{ from: 'levels', to: 'store', label: 'New dataset version' }],
      };
  }
}

/**
 * Fits a step to a layout: work on a hidden component is shown on the layout's fold
 * component instead, and a message to or from a hidden component travels to or from it.
 * A message that would start and end on the same component is dropped.
 */
export function fitStep(step: Step, layout: Layout): Step {
  const to = (id: NodeId) => (shown(layout, id) ? id : layout.fold);
  const active: Step['active'] = {};
  for (const [id, label] of Object.entries(step.active) as [NodeId, string][]) {
    const target = to(id);
    const had = active[target];
    // Prefer the label that reports progress when two land on one component.
    if (!had || (!had.includes('%') && label.includes('%'))) active[target] = label;
  }
  const messages = step.messages
    .map((m) => ({ ...m, from: to(m.from), to: to(m.to) }))
    .filter((m) => m.from !== m.to);
  return { ...step, active, messages };
}
