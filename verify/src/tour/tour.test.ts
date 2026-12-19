import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CHECKS, judge, ruleLink, type Observed } from './checks';
import { whyCollection } from './probe';
import { horizon, visible, type LogEvent } from './state';
import { LAST, STEPS } from './steps';
import { existsSync } from 'node:fs';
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

describe('live specification checks', () => {
  const events: LogEvent[] = recorded.map((e) => ({ ...e, id: `t${e.seq}`, step: stepOf(e, 3) }));
  const packs = recorded.find((e) => e.kind === 'packs')!;
  const job = recorded.find((e) => e.kind === 'job' && e.status === 'successful')!;
  const observed = (matched: number): Observed => ({
    events,
    preview: {
      folder: '/data/trips/demo-trips/north-atlantic-short',
      packs: (
        packs.packs as { id: string; time_start: string; time_end: string; rows: number }[]
      ).map((p) => ({ ...p, files: [`${p.id.toUpperCase()}_0001.csv`] })),
      boundaries: [],
      dropped_repeats: [],
      quarantined: [{ file: 'PACK3_0002.csv', line: 502, reason: 'time does not increase' }],
      estimated_size_bytes: 4_094_933,
      free_disk_bytes: 2_048_000_000,
      low_disk_warning: false,
      existing_dataset: null,
    } as Observed['preview'],
    job: {
      jobID: job.job as string,
      processID: 'trip-import',
      status: 'successful',
      progress: 100,
      message: 'dataset ready',
      created: '',
      started: '',
      finished: '',
      dataset: job.dataset as string,
    },
    client: {
      queryables: {
        properties: {
          pack: { enum: ['pack1', 'pack2', 'pack3'] },
          climatology__temperature: {},
          climatology__temperature_anomaly: {},
        },
      } as unknown as Observed['client']['queryables'],
      datasetStatus: 'ready',
      window: [1772431200, 1772438400.4],
      span: [1772431200, 1772438400.4],
      filtered: false,
      needs: ['temperature', 'depth', 'speed'],
      matched,
    },
  });

  test('[VV-14] every check cites one rule of a specification slice that states it', () => {
    expect(new Set(CHECKS.map((c) => c.rule)).size).toBe(CHECKS.length);
    for (const c of CHECKS) {
      const slice = new URL(`../../../docs/spec/${c.slice}/README.md`, import.meta.url);
      expect(existsSync(slice), c.slice).toBe(true);
      // The rule is defined in that slice: a list item that starts with its ID in bold.
      expect(readFileSync(slice, 'utf8'), c.rule).toContain(`- **${c.rule} [`);
      expect(ruleLink(c)).toBe(`../docs/spec/${c.slice}/README.html#${c.rule}`);
      expect(c.step).toBeGreaterThan(0);
      expect(c.step).toBeLessThanOrEqual(LAST);
    }
  });

  test('[VV-14] a check is not judged before its step, nor before its evidence is shown', async () => {
    expect(await judge(observed(21507), 0)).toHaveLength(0);
    const early = await judge({ ...observed(21507), events: [] }, 5);
    expect(early.map((r) => r.check.rule)).toContain('IMP-03');
    expect(early.find((r) => r.check.rule === 'IMP-03')!.outcome).toBeNull();
    expect(early.every((r) => r.check.step <= 5)).toBe(true);
  });

  test('[VV-14] the checks pass on the recorded import, except those needing the first query', async () => {
    const results = await judge(observed(21507), LAST);
    expect(results).toHaveLength(CHECKS.length);
    // The recording stops when the build ends, before the client's first data request.
    const unjudged = results.filter((r) => r.outcome === null).map((r) => r.check.rule);
    expect(unjudged.sort()).toEqual(['LVL-08', 'OBS-08', 'OBS-10']);
    const failed = results.filter((r) => r.outcome && !r.outcome.pass);
    expect(failed.map((r) => `${r.check.rule}: ${r.outcome!.seen}`)).toEqual([]);
  });

  test('[VV-14] a failure is reported with what was seen, and the other checks still run', async () => {
    const results = await judge(observed(21506), LAST);
    const lost = results.find((r) => r.check.rule === 'OBS-04')!;
    expect(lost.outcome).toEqual({ pass: false, seen: '21,506 returned, 21,507 stored' });
    expect(results.filter((r) => r.outcome?.pass).length).toBeGreaterThan(10);
    // A filtered or narrowed window says nothing about the whole trip: not judged.
    const narrowed = observed(500);
    narrowed.client.window = [1772431200, 1772431800];
    expect(
      (await judge(narrowed, LAST)).find((r) => r.check.rule === 'OBS-04')!.outcome,
    ).toBeNull();
  });
});
