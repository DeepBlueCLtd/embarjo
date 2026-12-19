import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { whyCollection } from './probe';
import { horizon, visible, type LogEvent } from './state';
import { LAST, STEPS } from './steps';
import { describe as line, stepOf, tapOf, TAPS, type TraceEvent } from './trace';

const recorded = (
  JSON.parse(readFileSync(new URL('./fixtures/import-trace.json', import.meta.url), 'utf8')) as {
    events: TraceEvent[];
  }
).events;

describe('verification tour', () => {
  test('[VV-14] the import process has an introduction and eleven steps in order', () => {
    expect(STEPS.map((s) => s.n)).toEqual([...Array(12).keys()]);
    expect(LAST).toBe(11);
    for (const s of STEPS) expect(s.narration.length, s.title).toBeGreaterThan(60);
    // Steps of the build are shown from what the worker reported, never performed here.
    expect(STEPS.filter((s) => s.mode === 'reveal').map((s) => s.n)).toEqual([
      4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  test('[VV-14] every event of a recorded import is placed on the step it reports', () => {
    // The reader is still on step 3 while the whole build runs.
    const steps = recorded.map((e) => stepOf(e, 3));
    for (let n = 3; n <= 10; n++) expect(steps, `step ${n}`).toContain(n);
    expect(Math.max(...steps)).toBe(10);
    const placed = (kind: string) => [
      ...new Set(recorded.filter((e) => e.kind === kind).map((e) => stepOf(e, 3))),
    ];
    expect(placed('file')).toEqual([5]);
    expect(placed('quarantine')).toEqual([5]);
    expect(placed('packs')).toEqual([6]);
    expect(placed('model-chunk')).toEqual([7]);
    expect(placed('levels')).toEqual([9]);
    expect(placed('stored')).toEqual([10]);
    const beat = recorded.find((e) => (e.line as { beat?: string } | undefined)?.beat);
    expect(stepOf(beat!, 3)).toBe(7);
    // The worker's own climatology read belongs to the comparison, not to the reader's step.
    const cube = recorded.find((e) => e.path === '/collections/climatology/cube')!;
    expect(stepOf(cube, 3)).toBe(8);
    const done = recorded.find((e) => e.kind === 'job' && e.status === 'successful')!;
    expect(stepOf(done, 3)).toBe(10);
  });

  test('[VV-14] the map panel’s climatology request stays on the reader’s step', () => {
    const cube = recorded.find((e) => e.path === '/collections/climatology/cube')!;
    const fromApp = {
      ...cube,
      request: { headers: { host: '127.0.0.1:8743', origin: 'http://127.0.0.1:8743' } },
    };
    expect(stepOf(fromApp, 11)).toBe(11);
    expect(stepOf(cube, 11)).toBe(11);
  });

  test('[VV-14] every recorded event has a tap and a line of text', () => {
    const taps = new Set(TAPS.map((t) => t.id));
    for (const e of recorded) {
      expect(taps.has(tapOf(e))).toBe(true);
      expect(line(e).length, `${e.kind} ${e.seq}`).toBeGreaterThan(5);
    }
    expect(new Set(recorded.map(tapOf))).toEqual(new Set(['http', 'pipe', 'worker']));
    expect(tapOf({ seq: 1, time: '', source: 'client', kind: 'need' })).toBe('client');
  });

  test('[VV-14] the log shows only what the reader has reached, and everything after the tour', () => {
    const events: LogEvent[] = recorded.map((e) => ({ ...e, id: `t${e.seq}`, step: stepOf(e, 3) }));
    const at = (step: number) => visible({ events, step, touring: true });
    expect(at(2)).toHaveLength(0);
    expect(at(5).every((e) => e.step <= 5)).toBe(true);
    expect(at(5).length).toBeLessThan(at(7).length);
    expect(at(10)).toHaveLength(events.length);
    expect(visible({ events, step: 3, touring: false })).toHaveLength(events.length);
    expect(horizon({ step: 3, touring: false })).toBe(LAST);
  });

  test('[VV-14] [AR-05] the probe explains the raw-or-level choice with the contract’s rule', () => {
    expect(whyCollection(7200, 3)).toBe(
      '7,200 s × 3 packs = 21,600 rows, at most 200,000: raw rows are read',
    );
    expect(whyCollection(86400, 3)).toBe(
      '86,400 s × 3 packs = 259,200 rows, more than 200,000: the 10 s level is read (25,920 buckets)',
    );
    expect(whyCollection(200000, 1)).toContain('raw rows');
  });
});
