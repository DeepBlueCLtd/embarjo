import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CHECKS, judge, keyOf, processOf, ruleLink, type Observed } from './checks';
import { BAD_HANG, TURN_RATE } from './models';
import { byCodePoint, caption, orderMoves, pictureAt, type OrderModel } from './order';
import { whyCollection } from './probe';
import { canStart } from './run';
import { useTour, visible, type LogEvent } from './state';
import { at, place, PROCESSES, span, STEPS } from './steps';
import { existsSync } from 'node:fs';
import { storageLine } from './storageProbe';
import { describe as line, placer, stepOf, tapOf, TAPS, type TraceEvent } from './trace';

const LAST = span('import').last;
const upTo = (n: number) => [...Array(n + 1).keys()];

const recorded = (
  JSON.parse(readFileSync(new URL('./fixtures/import-trace.json', import.meta.url), 'utf8')) as {
    events: TraceEvent[];
  }
).events;

describe('verification tour', () => {
  test('[VV-14] the import process has an introduction and eleven steps in order', () => {
    expect(STEPS.map((s) => s.n)).toEqual([...Array(STEPS.length).keys()]);
    expect(span('import')).toEqual({ first: 0, last: 11 });
    for (const s of STEPS) expect(s.narration.length, s.title).toBeGreaterThan(60);
    // Steps of the build are shown from what the worker reported, never performed here.
    expect(
      STEPS.filter((s) => s.process === 'import' && s.mode === 'reveal').map((s) => s.n),
    ).toEqual([4, 5, 6, 7, 8, 9, 10]);
  });

  test('[VV-14] five processes follow one another, each counted from its own first step', () => {
    expect(PROCESSES.map((p) => p.id)).toEqual(['import', 'model', 'hang', 'query', 'storage']);
    expect(place(11)).toEqual({ index: 11, of: 11 });
    let expected = 12;
    for (const p of PROCESSES.slice(1)) {
      const { first, last } = span(p.id);
      expect(first, p.id).toBe(expected);
      expect(place(first)).toEqual({ index: 1, of: last - first + 1 });
      expected = last + 1;
    }
    expect(expected).toBe(STEPS.length);
    // Every step of the later processes has a name, and a name finds its step.
    for (const s of STEPS.filter((x) => x.process !== 'import')) expect(at(s.id!)).toBe(s.n);
    expect(() => at('no-such-step')).toThrow();
  });

  test('[VV-14] another process starts only from an imported trip, and only once', () => {
    const idle = { busy: false };
    expect(canStart('model', { ...idle, visited: upTo(5), step: 5 })).toBe(false);
    expect(canStart('model', { ...idle, visited: upTo(11), step: 11 })).toBe(true);
    expect(canStart('query', { busy: true, visited: upTo(11), step: 11 })).toBe(false);
    // Not from the middle of a process, and not a second time.
    const inModel = [...upTo(11), 12, 13];
    expect(canStart('hang', { ...idle, visited: inModel, step: 13 })).toBe(false);
    const afterModel = upTo(span('model').last);
    expect(canStart('hang', { ...idle, visited: afterModel, step: span('model').last })).toBe(true);
    expect(canStart('model', { ...idle, visited: afterModel, step: span('model').last })).toBe(
      false,
    );
    expect(canStart('import', { ...idle, visited: afterModel, step: span('model').last })).toBe(
      false,
    );
  });

  test('[VV-14] [FR-20] the registrations the page sends are the example scripts’ own descriptors', () => {
    for (const model of [TURN_RATE, BAD_HANG]) {
      const script = readFileSync(
        new URL(`../../../helper/examples/${model.path}`, import.meta.url),
        'utf8',
      );
      const literal = /^DESCRIPTOR = (\{[\s\S]*?^\})/m.exec(script)![1]!;
      // A Python literal of strings, lists and numbers: JSON once trailing commas go.
      expect(JSON.parse(literal.replace(/,(\s*[\]}])/g, '$1'))).toEqual(model.descriptor);
    }
  });

  test('[VV-14] a rebuild’s events are placed on the rebuild’s steps', () => {
    const from = at('model-rebuild');
    const placed = (kind: string) => [
      ...new Set(recorded.filter((e) => e.kind === kind).map((e) => stepOf(e, from))),
    ];
    expect(placed('file')).toEqual([at('model-read')]);
    expect(placed('packs')).toEqual([at('model-read')]);
    expect(placed('model-chunk')).toEqual([at('model-run')]);
    expect(placed('levels')).toEqual([at('model-store')]);
    expect(placed('stored')).toEqual([at('model-store')]);
    const steps = recorded.map((e) => stepOf(e, from));
    expect(Math.min(...steps)).toBe(from);
    expect(Math.max(...steps)).toBe(at('model-store'));
  });

  test('[VV-14] [FR-25] a trial run stays on its step; a hung one is split where the service gave up', () => {
    const pipe = (direction: string, body: object, seq: number): TraceEvent => ({
      seq,
      time: '',
      source: 'service',
      kind: 'pipe',
      direction,
      line: body,
    });
    const trial = [
      pipe('to-worker', { kind: 'trial', exclude: [] }, 1),
      pipe('from-worker', { beat: 'bad_hang', phase: 'start' }, 2),
      pipe('to-worker', { kind: 'trial', exclude: ['bad_hang'] }, 3),
      pipe('from-worker', { beat: 'surface_temp', phase: 'start' }, 4),
      pipe('from-worker', { result: { outcomes: [] } }, 5),
    ];
    const hung = placer();
    expect(trial.map((e) => hung(e, at('hang-register')))).toEqual([
      at('hang-register'),
      at('hang-register'),
      at('hang-kill'),
      at('hang-kill'),
      at('hang-kill'),
    ]);
    // In the model process the trial run belongs to the registration, the build to its steps.
    const model = placer();
    expect(model(trial[0]!, at('model-register'))).toBe(at('model-register'));
    expect(model(trial[1]!, at('model-register'))).toBe(at('model-register'));
    expect(model(pipe('to-worker', { kind: 'build' }, 6), at('model-rebuild'))).toBe(
      at('model-read'),
    );
    expect(
      model(pipe('from-worker', { beat: 'turn_rate', phase: 'start' }, 7), at('model-rebuild')),
    ).toBe(at('model-run'));
    expect(line(trial[2]!)).toBe('service → worker job · trial · without bad_hang');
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
    const reached = (step: number) => visible({ events, visited: upTo(step), touring: true });
    expect(reached(2)).toHaveLength(0);
    expect(reached(5).every((e) => e.step <= 5)).toBe(true);
    expect(reached(5).length).toBeLessThan(reached(7).length);
    expect(reached(10)).toHaveLength(events.length);
    expect(visible({ events, visited: upTo(3), touring: false })).toHaveLength(events.length);
    // A process entered later does not show what a skipped one would have: only steps reached.
    const later = [...upTo(11), at('query-needs')];
    expect(
      visible({
        events: [{ ...events[0]!, step: at('model-run') }],
        visited: later,
        touring: true,
      }),
    ).toHaveLength(0);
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

describe('the run-order illustration', () => {
  const fixtures = JSON.parse(
    readFileSync(new URL('../../../docs/spec/models/fixtures/order.json', import.meta.url), 'utf8'),
  ) as {
    cases: {
      id: string;
      given: { models: OrderModel[] };
      expect: { result?: string[]; error?: string };
    }[];
  };

  test('[VV-14] [FR-22] it gives the order the specification’s fixtures require, and refuses a cycle', () => {
    expect(fixtures.cases.length).toBeGreaterThan(5);
    for (const c of fixtures.cases) {
      const { moves, order } = orderMoves(c.given.models);
      if (c.expect.error) {
        expect(order, c.id).toBeNull();
        expect(moves.at(-1)!.kind, c.id).toBe('cycle');
      } else {
        expect(order, c.id).toEqual(c.expect.result);
        expect(moves.at(-1)!.kind, c.id).toBe('done');
      }
      for (const move of moves) expect(caption(move).length, c.id).toBeGreaterThan(20);
    }
    expect(['a_b', 'a0', 'b'].sort(byCodePoint)).toEqual(['a0', 'a_b', 'b']);
  });

  test('[VV-14] [FR-22] the demo models: the first by name waits for the one it depends on', () => {
    const models: OrderModel[] = [
      { name: 'front_detector', inputs: ['surface_temp__temperature'], outputs: ['gradient'] },
      { name: 'surface_temp', inputs: ['temperature', 'pressure'], outputs: ['temperature'] },
      { name: 'turn_rate', inputs: ['heading'], outputs: ['rate', 'manoeuvre'] },
    ];
    const { moves, order } = orderMoves(models);
    expect(order).toEqual(['surface_temp', 'front_detector', 'turn_rate']);
    expect(moves.map((m) => m.kind)).toEqual([
      'visit',
      'needs',
      'place',
      'resume',
      'place',
      'placed-already',
      'visit',
      'place',
      'done',
    ]);
    expect(caption(moves[1]!)).toBe(
      'front_detector takes surface_temp__temperature, which surface_temp produces. So surface_temp must run first: front_detector waits.',
    );
    expect(caption(moves[2]!)).toBe('surface_temp waits for nothing: it runs 1st.');
    // Meeting a placed model again by name is not a second run, and the caption says so.
    expect(moves[5]).toEqual({ kind: 'placed-already', model: 'surface_temp', position: 1 });
    expect(caption(moves[5]!)).toBe(
      'Next by name: surface_temp. It already has its place (1st), because another model needed it. It is not placed again, and runs only once.',
    );
    expect(order?.filter((name) => name === 'surface_temp')).toHaveLength(1);
    // The picture after each move: who waits, who is placed, which arrow is lit.
    expect(pictureAt(moves, 0)).toEqual({ placed: [], waiting: [], current: null, edge: null });
    expect(pictureAt(moves, 2)).toEqual({
      placed: [],
      waiting: ['front_detector'],
      current: 'surface_temp',
      edge: { model: 'front_detector', from: 'surface_temp' },
    });
    expect(pictureAt(moves, 5)).toMatchObject({
      placed: ['surface_temp', 'front_detector'],
      waiting: [],
    });
    expect(pictureAt(moves, moves.length)).toMatchObject({ placed: order, current: null });
  });
});

describe('live specification checks', () => {
  const events: LogEvent[] = recorded.map((e) => ({ ...e, id: `t${e.seq}`, step: stepOf(e, 3) }));
  const packs = recorded.find((e) => e.kind === 'packs')!;
  const job = recorded.find((e) => e.kind === 'job' && e.status === 'successful')!;
  const facts = useTour.getState().facts;
  const observed = (matched: number): Observed => ({
    events,
    facts,
    preview: {
      folder: '/data/trips/demo-trips/north-atlantic-short',
      packs: (
        packs.packs as { id: string; time_start: string; time_end: string; rows: number }[]
      ).map(({ rows, ...p }) => ({
        ...p,
        estimated_rows: rows,
        files: [`${p.id.toUpperCase()}_0001.csv`],
      })),
      boundaries: [],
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
      cql2: null,
      sourceHashes: [],
    },
  });

  test('[VV-14] every check cites one rule of a specification slice that states it', () => {
    expect(new Set(CHECKS.map(keyOf)).size).toBe(CHECKS.length);
    // Every process has checks of its own.
    expect(new Set(CHECKS.map(processOf))).toEqual(new Set(PROCESSES.map((p) => p.id)));
    for (const c of CHECKS) {
      const slice = new URL(`../../../docs/spec/${c.slice}/README.md`, import.meta.url);
      expect(existsSync(slice), c.slice).toBe(true);
      // The rule is defined in that slice: a list item that starts with its ID in bold.
      expect(readFileSync(slice, 'utf8'), c.rule).toContain(`- **${c.rule} [`);
      expect(ruleLink(c)).toBe(`../docs/spec/${c.slice}/README.html#${c.rule}`);
      expect(c.step).toBeGreaterThan(0);
      expect(c.step).toBeLessThan(STEPS.length);
    }
  });

  test('[VV-14] a check is not judged before its step, nor before its evidence is shown', async () => {
    expect(await judge(observed(21507), 'import', [0])).toHaveLength(0);
    const early = await judge({ ...observed(21507), events: [] }, 'import', upTo(5));
    expect(early.map((r) => r.check.rule)).toContain('IMP-03');
    expect(early.find((r) => r.check.rule === 'IMP-03')!.outcome).toBeNull();
    expect(early.every((r) => r.check.step <= 5)).toBe(true);
  });

  test('[VV-14] the checks pass on the recorded import, except those needing the first query', async () => {
    const results = await judge(observed(21507), 'import', upTo(LAST));
    expect(results).toHaveLength(CHECKS.filter((c) => processOf(c) === 'import').length);
    // The recording stops when the build ends, before the client's first data request,
    // and holds no read of the dataset file.
    const unjudged = results.filter((r) => r.outcome === null).map((r) => r.check.rule);
    expect(unjudged.sort()).toEqual(['IMP-11', 'LVL-08', 'OBS-08', 'OBS-10']);
    const failed = results.filter((r) => r.outcome && !r.outcome.pass);
    expect(failed.map((r) => `${r.check.rule}: ${r.outcome!.seen}`)).toEqual([]);
  });

  test('[VV-14] a failure is reported with what was seen, and the other checks still run', async () => {
    const results = await judge(observed(21506), 'import', upTo(LAST));
    const lost = results.find((r) => r.check.rule === 'OBS-04')!;
    expect(lost.outcome).toEqual({ pass: false, seen: '21,506 returned, 21,507 stored' });
    expect(results.filter((r) => r.outcome?.pass).length).toBeGreaterThan(10);
    // A filtered or narrowed window says nothing about the whole trip: not judged.
    const narrowed = observed(500);
    narrowed.client.window = [1772431200, 1772431800];
    expect(
      (await judge(narrowed, 'import', upTo(LAST))).find((r) => r.check.rule === 'OBS-04')!.outcome,
    ).toBeNull();
  });

  test('[VV-14] [FR-04] the pack rows read from the dataset file are judged against the rows accepted', async () => {
    const accepted = packs.packs as { id: string; rows: number }[];
    const read = (lost: number): Observed => ({
      ...observed(21507),
      facts: {
        ...facts,
        stored: {
          packs: accepted.map((p, i) => ({
            id: p.id,
            rows: p.rows - (i === 0 ? lost : 0),
            first: 0,
            last: 0,
          })),
          shared: 7000,
          sql: '',
        },
      },
    });
    const outcome = async (lost: number) =>
      (await judge(read(lost), 'import', upTo(6))).find((r) => r.check.rule === 'IMP-11')!.outcome;
    expect(await outcome(0)).toMatchObject({ pass: true });
    expect((await outcome(0))!.seen).toContain('7,000 moments');
    // A row that went missing between the worker and the file fails the check.
    expect(await outcome(1)).toMatchObject({ pass: false });
  });

  const all = (process: 'model' | 'hang' | 'query' | 'storage') => upTo(span(process).last);
  const registration = (failed: string | null) => ({
    ok: failed === null,
    checks: [
      'script exists',
      'required fields',
      'descriptor fields',
      'inputs exist',
      'units known',
      'no duplicate outputs',
      'no dependency cycles',
      'trial run',
    ].map((check) => ({ check, ok: check !== failed, reason: check === failed ? 'hung' : null })),
    ...(failed === null
      ? { entry: { name: 'turn_rate', version: '1.0.0', state: 'active', code_hash: '' } }
      : {}),
    stale: failed === null ? [job.dataset as string] : undefined,
  });
  const outcomes = async (o: Observed, process: 'model' | 'hang' | 'query' | 'storage') =>
    Object.fromEntries(
      (await judge(o, process, all(process))).map((r) => [
        `${r.check.rule}@${STEPS[r.check.step]!.id}`,
        r.outcome?.pass ?? null,
      ]),
    );

  test('[VV-14] [FR-20] the registration checks judge the answers the service gave', async () => {
    const base = observed(0);
    const o: Observed = {
      ...base,
      events: [],
      facts: {
        ...facts,
        dataset: job.dataset as string,
        refused: { status: 403, code: 'CommandLineOnly' },
        registration: registration(null),
        flagged: true,
        cleared: true,
        registry: ['surface_temp', 'turn_rate'],
      },
      client: {
        ...base.client,
        queryables: {
          properties: { heading: {}, turn_rate__rate: {}, turn_rate__manoeuvre: {} },
        } as unknown as Observed['client']['queryables'],
      },
    };
    expect(await outcomes(o, 'model')).toMatchObject({
      'JOB-03@model-register': true,
      'MOD-11@model-register': true,
      'MOD-17@model-register': true,
      'CAT-11@model-stale': true,
      'CAT-10@model-read': null,
      'MOD-04@model-seen': true,
      'MOD-17@model-seen': true,
    });
    // A browser that was let in, a flag that did not appear, a build that started by itself.
    const wrong: Observed = {
      ...o,
      events: [{ ...events.find((e) => e.kind === 'job')!, step: at('model-stale') }],
      facts: { ...o.facts, refused: { status: 200, code: '' }, cleared: false },
    };
    expect(await outcomes(wrong, 'model')).toMatchObject({
      'JOB-03@model-register': false,
      'CAT-11@model-stale': false,
      'MOD-17@model-seen': false,
    });
  });

  test('[VV-14] [FR-25] the hung-model checks need the wait, the second run and the refusal', async () => {
    const pipe = (step: string, direction: string, body: object, seq: number): LogEvent => ({
      seq,
      id: `t${seq}`,
      time: '',
      source: 'service',
      kind: 'pipe',
      direction,
      line: body,
      step: at(step),
    });
    const hung = (message: string): LogEvent[] => [
      pipe('hang-register', 'to-worker', { kind: 'trial', exclude: [] }, 1),
      pipe('hang-register', 'from-worker', { beat: 'bad_hang', phase: 'start' }, 2),
      { seq: 3, id: 'c1', time: '', source: 'page', kind: 'host', step: at('hang-kill') },
      pipe('hang-kill', 'to-worker', { kind: 'trial', exclude: ['bad_hang'] }, 4),
      pipe(
        'hang-kill',
        'from-worker',
        { result: { outcomes: [{ name: 'bad_hang', outcome: 'failed', message }] } },
        5,
      ),
    ];
    const o = (seconds: number, message: string): Observed => ({
      ...observed(0),
      events: hung(message),
      facts: {
        ...facts,
        hangSeconds: 6,
        registration: registration('trial run'),
        registrationSeconds: seconds,
        registry: ['surface_temp'],
      },
    });
    const told = 'model bad_hang made no progress for 6 s (hung)';
    expect(await outcomes(o(8.8, told), 'hang')).toEqual({
      'MOD-10@hang-register': true,
      'JOB-11@hang-kill': true,
      'MOD-11@hang-refused': true,
    });
    // Answered before the limit, or failed for another reason: not what the rules say.
    expect((await outcomes(o(2, told), 'hang'))['MOD-10@hang-register']).toBe(false);
    expect((await outcomes(o(8.8, 'ValueError'), 'hang'))['JOB-11@hang-kill']).toBe(false);
  });

  test('[VV-14] [FR-05] the query checks compare the service’s counts with the file’s', async () => {
    const o = (inFile: number): Observed => ({
      ...observed(0),
      events: [],
      facts: {
        ...facts,
        matched: { window: 1707, filter: 547 },
        proof: { sql: '', count: inFile, inWindow: 1707 },
      },
    });
    expect(await outcomes(o(547), 'query')).toMatchObject({
      'OBS-04@query-proof': true,
      'OBS-05@query-proof': true,
      'OBS-01@query-filter': null,
    });
    expect((await outcomes(o(546), 'query'))['OBS-05@query-proof']).toBe(false);
  });

  test('[VV-14] [FR-49] the browser storage checks compare what the browser holds with the view', async () => {
    const chip = { id: 'tour-chip', label: 'Temperature > 11.2', expr: {}, enabled: true };
    const view = { contexts: [{ id: 'ctx-a', window: [0, 600] }], filters: [chip] };
    const put = {
      id: 'c1',
      seq: 1,
      time: '2026-03-02T06:00:01.000Z',
      source: 'storage',
      kind: 'put',
      store: 'savedQueries',
      step: at('store-favourite'),
    } as LogEvent;
    const request = (time: string) => ({
      ...put,
      id: `t${time}`,
      time,
      source: 'service',
      kind: 'http',
    });
    const kept = (over: Partial<Observed['facts']['kept']> = {}) =>
      ({
        ...facts.kept,
        favourite: { id: 'q-1', name: 'Warm water', filters: [chip] },
        chips: JSON.stringify([chip]),
        matched: 547,
        layout: { id: 'user-1', name: 'First ten minutes', readOnly: false, view },
        layoutView: JSON.stringify(view),
        left: '{"contexts":[]}',
        restart: {
          view: '{"contexts":[]}',
          queries: ['Warm water'],
          presets: ['First ten minutes'],
        },
        loaded: {
          chips: JSON.stringify([{ label: chip.label, expr: {}, enabled: true }]),
          ids: ['tour-chip-abc'],
          matched: 547,
        },
        ...over,
      }) as Observed['facts']['kept'];
    const o = (
      over: Partial<Observed['facts']['kept']> = {},
      events: LogEvent[] = [put],
    ): Observed => ({
      ...observed(0),
      events,
      facts: { ...facts, kept: kept(over) },
    });
    expect(await outcomes(o(), 'storage')).toEqual({
      'WSP-13@store-favourite': true,
      'WSP-14@store-favourite': true,
      'WSP-12@store-layout': true,
      'WSP-14@store-restart': true,
      'WSP-13@store-load': true,
    });
    // A request to the service after the write, a view that came back different, a
    // favourite not offered, chips loaded under the saved ids: each is a failure.
    const late = await outcomes(o({}, [put, request('2026-03-02T06:00:02.000Z')]), 'storage');
    expect(late['WSP-14@store-favourite']).toBe(false);
    const early = await outcomes(o({}, [request('2026-03-02T06:00:00.500Z'), put]), 'storage');
    expect(early['WSP-14@store-favourite']).toBe(true);
    expect((await outcomes(o({ left: '{}' }), 'storage'))['WSP-14@store-restart']).toBe(false);
    const none = { view: '{"contexts":[]}', queries: [], presets: ['First ten minutes'] };
    expect((await outcomes(o({ restart: none }), 'storage'))['WSP-14@store-restart']).toBe(false);
    const same = { ...kept().loaded!, ids: ['tour-chip'] };
    expect((await outcomes(o({ loaded: same }), 'storage'))['WSP-13@store-load']).toBe(false);
    expect((await outcomes(o({ layoutView: '{}' }), 'storage'))['WSP-12@store-layout']).toBe(false);
    // Nothing is judged before the browser has been read.
    expect(await outcomes({ ...observed(0), events: [] }, 'storage')).toEqual({
      'WSP-13@store-favourite': null,
      'WSP-14@store-favourite': null,
      'WSP-12@store-layout': null,
      'WSP-14@store-restart': null,
      'WSP-13@store-load': null,
    });
  });

  test('[VV-14] [FR-49] a read or write of browser storage has a tap and a line of text', () => {
    expect(TAPS.map((t) => t.id)).toEqual(['client', 'storage', 'http', 'pipe', 'worker']);
    expect(tapOf({ seq: 1, time: '', source: 'storage', kind: 'put' })).toBe('storage');
    expect(storageLine('put', 'savedQueries', 'q-1', { name: 'Warm water' })).toBe(
      'put savedQueries · q-1 “Warm water” · 21 bytes as JSON',
    );
    expect(storageLine('get', 'kv', 'session', null)).toBe('get kv · session → nothing kept');
    expect(storageLine('get', 'kv', 'session', {})).toBe('get kv · session → found');
    expect(storageLine('getAll', 'presets', null, [{}])).toBe('getAll presets → 1 record');
    expect(storageLine('delete', 'presets', 'user-1', null)).toBe('delete presets · user-1');
  });
});
