/** The tour's own state: where the reader is, what has been observed, what is open. */
import type { JobInfo, TripPreview } from '@embarjo/contracts';
import { useMemo } from 'react';
import { create } from 'zustand';
import type { VerifyHost } from '../host';
import type { Result } from './checks';
import type { Tap, TraceEvent } from './trace';

export interface LogEvent extends TraceEvent {
  /** Unique in the log: trace events and the client probe count separately. */
  id: string;
  step: number;
}

export type Inspector =
  | {
      tab: 'files';
      root: string;
      path: string;
      file: string | null;
      line: number | null;
      /** A statement to run when a SQLite file is opened. */
      sql?: string | null;
    }
  | { tab: 'model'; name: string | null }
  | { tab: 'message'; id: string | null }
  | { tab: 'checks' };

/** The answer to a registration, as the service gave it. */
export interface Registration {
  ok: boolean;
  checks: { check: string; ok: boolean; reason: string | null }[];
  entry?: { name: string; version: string; state: string; code_hash: string };
  stale?: string[];
}

export interface Facts {
  folder: string | null;
  files: string[];
  preview: TripPreview | null;
  /** The job of the process the reader is in. */
  job: JobInfo | null;
  dataset: string | null;
  /** Names in the registry when a process last looked. */
  registry: string[];
  /** The status the service gave a registration sent with a browser's Origin header. */
  refused: { status: number; code: string } | null;
  registration: Registration | null;
  /** Seconds a registration took to answer. */
  registrationSeconds: number | null;
  /** Whether the catalogue flagged the trip stale after a registration, and after the
   * rebuild that followed. */
  flagged: boolean | null;
  cleared: boolean | null;
  /** The hang limit the service was started with, in seconds. */
  hangSeconds: number;
  /** The rows the service told the client matched: for the narrowed window, and for the
   * same window with the filter. */
  matched: { window: number | null; filter: number | null };
  /** What read-only SQL statements counted for the client's last queries: the rows in
   * the window, and those of them the filter keeps. */
  proof: { sql: string; count: number; inWindow: number } | null;
}

interface TourState {
  host: VerifyHost | null;
  boot: { state: 'starting' | 'ready' | 'failed'; text: string };
  step: number;
  /** Every step reached, in order: what was observed on them may be shown. */
  visited: number[];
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
  /** Whether the map placeholder asks for its climatology slice. */
  mapSlice: boolean;
  /** The optional illustration that is open over the page, if any. */
  popup: 'order' | null;
}

export const useTour = create<TourState>(() => ({
  host: null,
  boot: { state: 'starting', text: 'Starting the service: loading Python…' },
  step: 0,
  visited: [0],
  touring: true,
  busy: false,
  error: null,
  events: [],
  taps: { client: true, http: true, pipe: true, worker: true },
  inspector: { tab: 'files', root: '', path: '', file: null, line: null },
  facts: {
    folder: null,
    files: [],
    preview: null,
    job: null,
    dataset: null,
    registry: [],
    refused: null,
    registration: null,
    registrationSeconds: null,
    flagged: null,
    cleared: null,
    hangSeconds: 120,
    matched: { window: null, filter: null },
    proof: null,
  },
  checks: [],
  pane: 'system',
  mapSlice: false,
  popup: null,
}));

export const setTour = useTour.setState;
export const tour = useTour.getState;
export const setFacts = (patch: Partial<Facts>) =>
  setTour((s) => ({ facts: { ...s.facts, ...patch } }));
export const openInspector = (inspector: Inspector) => setTour({ inspector, pane: 'inspect' });

/** What may be shown: what was observed on the steps reached, or everything once the
 * reader has left the tour. */
export function visible(s: Pick<TourState, 'touring' | 'visited' | 'events'>): LogEvent[] {
  if (!s.touring) return s.events;
  const reached = new Set(s.visited);
  return s.events.filter((e) => reached.has(e.step));
}

let ownSeq = 0;
/** A message the page itself observed, placed on a step. */
export function addEvent(
  source: string,
  kind: string,
  text: string,
  step: number,
  data: Record<string, unknown> = {},
): void {
  const event: LogEvent = {
    ...data,
    id: `c${++ownSeq}`,
    seq: ownSeq,
    time: new Date().toISOString(),
    source,
    kind,
    text,
    step,
  };
  setTour((s) => ({ events: [...s.events, event] }));
}

/** A message from the client probe: the first of the four taps. */
export const addClientEvent = (kind: string, text: string, data: Record<string, unknown> = {}) =>
  addEvent('client', kind, text, tour().step, data);

/** The events that may be shown now. */
export function useVisible(): LogEvent[] {
  const events = useTour((s) => s.events);
  const visited = useTour((s) => s.visited);
  const touring = useTour((s) => s.touring);
  return useMemo(() => visible({ events, visited, touring }), [events, visited, touring]);
}
