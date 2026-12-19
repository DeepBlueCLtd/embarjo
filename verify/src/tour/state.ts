/** The tour's own state: where the reader is, what has been observed, what is open. */
import type { JobInfo, TripPreview } from '@embarjo/contracts';
import { create } from 'zustand';
import type { VerifyHost } from '../host';
import type { Result } from './checks';
import { LAST } from './steps';
import type { Tap, TraceEvent } from './trace';

export interface LogEvent extends TraceEvent {
  /** Unique in the log: trace events and the client probe count separately. */
  id: string;
  step: number;
}

export type Inspector =
  | { tab: 'files'; root: string; path: string; file: string | null; line: number | null }
  | { tab: 'model'; name: string | null }
  | { tab: 'message'; id: string | null }
  | { tab: 'checks' };

export interface Facts {
  folder: string | null;
  files: string[];
  preview: TripPreview | null;
  job: JobInfo | null;
  dataset: string | null;
}

interface TourState {
  host: VerifyHost | null;
  boot: { state: 'starting' | 'ready' | 'failed'; text: string };
  step: number;
  /** False once the reader leaves the tour: everything observed is then shown. */
  touring: boolean;
  busy: boolean;
  error: string | null;
  events: LogEvent[];
  taps: Record<Tap, boolean>;
  inspector: Inspector;
  facts: Facts;
  /** The live specification checks reached so far, with their outcomes. */
  checks: Result[];
  /** Which part a narrow screen shows. */
  pane: 'system' | 'client' | 'inspect' | 'messages';
}

export const useTour = create<TourState>(() => ({
  host: null,
  boot: { state: 'starting', text: 'Starting the service: loading Python…' },
  step: 0,
  touring: true,
  busy: false,
  error: null,
  events: [],
  taps: { client: true, http: true, pipe: true, worker: true },
  inspector: { tab: 'files', root: '', path: '', file: null, line: null },
  facts: { folder: null, files: [], preview: null, job: null, dataset: null },
  checks: [],
  pane: 'system',
}));

export const setTour = useTour.setState;
export const tour = useTour.getState;
export const setFacts = (patch: Partial<Facts>) =>
  setTour((s) => ({ facts: { ...s.facts, ...patch } }));
export const openInspector = (inspector: Inspector) => setTour({ inspector, pane: 'inspect' });

/** The step whose events may be shown: all of them once the reader has left the tour. */
export const horizon = (s: Pick<TourState, 'touring' | 'step'>) => (s.touring ? s.step : LAST);

export function visible(s: Pick<TourState, 'touring' | 'step' | 'events'>): LogEvent[] {
  const limit = horizon(s);
  return s.events.filter((e) => e.step <= limit);
}

let clientSeq = 0;
/** A message from the client probe: the first of the four taps. */
export function addClientEvent(kind: string, text: string, data: Record<string, unknown> = {}) {
  const event: LogEvent = {
    ...data,
    id: `c${++clientSeq}`,
    seq: clientSeq,
    time: new Date().toISOString(),
    source: 'client',
    kind,
    text,
    step: tour().step,
  };
  setTour((s) => ({ events: [...s.events, event] }));
}
