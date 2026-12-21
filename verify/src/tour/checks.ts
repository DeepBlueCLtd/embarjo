/**
 * Live specification checks (decision record 0008): small predicates over what the tour
 * has observed (messages, responses, the client's own state). A check cites one rule of
 * the system specification by ID and never changes the run. A failure is shown with
 * what was seen; the tour goes on.
 *
 * A check judges only what has been shown so far, and answers null while it cannot yet
 * be judged.
 */
import type { JobInfo, Queryables, TripPreview } from '@embarjo/contracts';
import type { Facts, LogEvent } from './state';
import { at, STEPS, type ProcessId } from './steps';

export interface Observed {
  /** Events of the check's own process, on the steps the reader has reached. */
  events: LogEvent[];
  /** What the later processes recorded as they went. */
  facts: Pick<
    Facts,
    | 'refused'
    | 'registration'
    | 'registrationSeconds'
    | 'registry'
    | 'flagged'
    | 'cleared'
    | 'hangSeconds'
    | 'proof'
    | 'matched'
    | 'dataset'
    | 'stored'
    | 'kept'
  >;
  preview: TripPreview | null;
  job: JobInfo | null;
  /** The client's own state, once it has loaded the dataset. */
  client: {
    queryables: Queryables | null;
    datasetStatus: string | null;
    window: [number, number] | null;
    span: [number, number] | null;
    filtered: boolean;
    needs: string[];
    matched: number | null;
    /** The CQL2 expression the view's chips make, or null. */
    cql2: unknown;
    /** The hashes of the trip's source files, as the catalogue lists them. */
    sourceHashes: string[];
  };
}

export interface Outcome {
  pass: boolean;
  /** What was observed, in a few words: shown beside the rule. */
  seen: string;
}

export interface Check {
  /** The rule's ID in the system specification. */
  rule: string;
  /** The specification slice (folder) that states it. */
  slice: string;
  step: number;
  /** What is looked at, never the rule's own text. */
  looks: string;
  test(o: Observed): Outcome | null | Promise<Outcome | null>;
}

const http = (o: Observed, path: string | RegExp, method?: string) =>
  o.events.filter(
    (e) =>
      e.kind === 'http' &&
      (typeof path === 'string' ? e.path === path : path.test(e.path as string)) &&
      (!method || e.method === method),
  );
const worker = (o: Observed, kind: string) =>
  o.events.filter((e) => e.source === 'worker' && e.kind === kind);
const body = <T>(e: LogEvent | undefined): T | null => {
  try {
    return JSON.parse((e!.response as { body: string }).body) as T;
  } catch {
    return null;
  }
};
const headers = (e: LogEvent) => (e.response as { headers: Record<string, string> }).headers;
const sorted = (ids: string[]) => ids.every((id, i) => i === 0 || ids[i - 1]! < id);
const count = (n: number) => n.toLocaleString('en-GB');

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Pack {
  id: string;
  time_start: string | null;
  time_end: string | null;
  rows: number;
}
interface Progress {
  progress?: number;
  stage?: string;
  result?: { outcomes: { name: string; outcome: string; message?: string | null }[] };
}
const lines = (o: Observed) =>
  o.events
    .filter((e) => e.kind === 'pipe' && e.direction === 'from-worker')
    .map((e) => e.line as Progress);

interface Beat {
  beat?: string;
  phase?: string;
}
interface Grid {
  domain?: { domainType: string; axes: { x: { values: number[] } } };
  ranges?: Record<string, unknown>;
}
/** The registration checks, in the order the rule gives them. */
const REGISTRATION_CHECKS = [
  'script exists',
  'required fields',
  'descriptor fields',
  'inputs exist',
  'units known',
  'no duplicate outputs',
  'no dependency cycles',
  'trial run',
];
const observations = (o: Observed) => http(o, /^\/collections\/observations[^/]*\/items$/);

/** Whether a request read raw rows or a level as its window and the packs require. */
function collectionChosen(o: Observed, step?: number): Outcome | null {
  const all = observations(o);
  const e = step === undefined ? all[0] : all.filter((x) => x.step === step).at(-1);
  const packs = o.client.queryables?.properties.pack?.enum?.length;
  if (!e || !packs) return null;
  const [from, to] = (new URLSearchParams(e.query as string).get('datetime') ?? '').split('/');
  const seconds = (Date.parse(to!) - Date.parse(from!)) / 1000;
  const collection = (e.path as string).split('/')[2]!;
  const raw = seconds * packs <= 200_000;
  return {
    pass: raw === (collection === 'observations'),
    seen: `${count(Math.round(seconds))} s × ${packs} packs read from ${collection}`,
  };
}

export const CHECKS: Check[] = [
  {
    rule: 'IMP-16',
    slice: 'import',
    step: 1,
    looks: 'the folder listing the service returned',
    test(o) {
      const doc = body<{ parent: string | null; entries: unknown[]; drives: string[] }>(
        http(o, '/processes/fs-list/execution').at(-1),
      );
      if (!doc) return null;
      return {
        pass: doc.entries.length > 0 && doc.drives.length > 0 && doc.parent !== undefined,
        seen: `${doc.entries.length} entries, parent ${doc.parent ?? 'none'}, roots ${doc.drives.join(' ')}`,
      };
    },
  },
  {
    rule: 'IMP-14',
    slice: 'import',
    step: 2,
    looks:
      'the preview: packs in order with files, span and estimated rows; size, free space, warning',
    test(o) {
      const p = o.preview;
      if (!p) return null;
      const whole = p.packs.every(
        (k) => k.files.length > 0 && k.estimated_rows >= 0 && 'time_start' in k,
      );
      return {
        pass:
          whole &&
          sorted(p.packs.map((k) => k.id)) &&
          p.estimated_size_bytes > 0 &&
          p.free_disk_bytes > 0 &&
          typeof p.low_disk_warning === 'boolean' &&
          Array.isArray(p.boundaries),
        seen: `packs ${p.packs.map((k) => k.id).join(', ')}; ${count(p.packs.reduce((n, k) => n + k.estimated_rows, 0))} rows estimated; ${count(p.estimated_size_bytes)} bytes estimated`,
      };
    },
  },
  {
    rule: 'JOB-04',
    slice: 'jobs',
    step: 3,
    looks: 'the answer to the import request: its status and where the job is',
    test(o) {
      const e = http(o, '/processes/trip-import/execution', 'POST').at(-1);
      const doc = body<{ jobID: string }>(e);
      if (!e || !doc) return null;
      const status = (e.response as { status: number }).status;
      const location = headers(e).location;
      return {
        pass: status === 201 && location === `/jobs/${doc.jobID}`,
        seen: `${status}, Location ${location ?? 'missing'}`,
      };
    },
  },
  {
    rule: 'JOB-05',
    slice: 'jobs',
    step: 3,
    looks: 'the job document in that answer',
    test(o) {
      const doc = body<Record<string, unknown>>(
        http(o, '/processes/trip-import/execution', 'POST').at(-1),
      );
      if (!doc) return null;
      const wanted = [
        'jobID',
        'processID',
        'type',
        'status',
        'progress',
        'message',
        'created',
        'started',
        'finished',
        'dataset',
        'links',
      ];
      const missing = wanted.filter((k) => !(k in doc));
      const rels = ((doc.links as { rel: string }[] | undefined) ?? []).map((l) => l.rel);
      return {
        pass:
          missing.length === 0 &&
          doc.type === 'process' &&
          ['self', 'results'].every((r) => rels.includes(r)),
        seen: missing.length
          ? `missing ${missing.join(', ')}`
          : `all fields; links ${rels.join(', ')}`,
      };
    },
  },
  {
    rule: 'IMP-03',
    slice: 'import',
    step: 5,
    looks: 'each file’s identity as the worker reported it, and the dataset id made from them',
    async test(o) {
      const files = worker(o, 'file');
      const dataset = o.job?.dataset;
      if (files.length === 0 || !dataset) return null;
      const hashes = files.map((e) => e.sha256 as string);
      const hex = hashes.every((h) => /^[0-9a-f]{64}$/.test(h));
      const id = `ds-${(await sha256([...hashes].sort().join('\n'))).slice(0, 16)}`;
      return {
        pass: hex && id === dataset,
        seen: `${files.length} hashes; id from them ${id}, dataset ${dataset}`,
      };
    },
  },
  {
    rule: 'IMP-02',
    slice: 'import',
    step: 6,
    looks: 'the order of the packs the worker stored',
    test(o) {
      const e = worker(o, 'packs')[0];
      if (!e) return null;
      const ids = (e.packs as Pack[]).map((p) => p.id);
      return { pass: sorted(ids), seen: ids.join(', ') };
    },
  },
  {
    rule: 'IMP-11',
    slice: 'import',
    step: 6,
    looks:
      'the rows of each pack in the dataset file, against the rows the worker accepted, and the moments that more than one pack has a row for',
    test(o) {
      const e = worker(o, 'packs')[0];
      const file = o.facts.stored;
      if (!e || !file) return null;
      const accepted = (e.packs as Pack[]).filter((p) => p.rows > 0);
      const kept =
        accepted.length === file.packs.length &&
        accepted.every((p, i) => p.id === file.packs[i]!.id && p.rows === file.packs[i]!.rows);
      return {
        pass: kept,
        seen:
          file.packs.map((p) => `${p.id} ${count(p.rows)}`).join(', ') +
          ` in the file (accepted ${accepted.map((p) => count(p.rows)).join(', ')}); ` +
          `${count(file.shared)} moments with a row from more than one pack`,
      };
    },
  },
  {
    rule: 'IMP-13',
    slice: 'import',
    step: 6,
    looks: 'each pack’s span and rows, against the rows accepted file by file',
    test(o) {
      const e = worker(o, 'packs')[0];
      if (!e) return null;
      const packs = e.packs as Pack[];
      const byFile = new Map<string, number>();
      for (const f of worker(o, 'file'))
        byFile.set(f.pack as string, (byFile.get(f.pack as string) ?? 0) + (f.rows as number));
      const agree = packs.every(
        (p) => p.rows === byFile.get(p.id) && (p.rows === 0 || (p.time_start && p.time_end)),
      );
      return {
        pass: agree && sorted(packs.map((p) => p.id)),
        seen: packs
          .map((p) => `${p.id} ${count(p.rows)} (files ${count(byFile.get(p.id) ?? 0)})`)
          .join('; '),
      };
    },
  },
  {
    rule: 'MOD-06',
    slice: 'models',
    step: 7,
    looks: 'the order in which the models first ran, against what each takes as input',
    test(o) {
      const chunks = worker(o, 'model-chunk');
      if (chunks.length === 0) return null;
      const order = [...new Set(chunks.map((e) => e.model as string))];
      const late: string[] = [];
      for (const e of chunks) {
        for (const input of Object.keys(e.inputs as object)) {
          const from = order.find((m) => input.startsWith(`${m}__`));
          if (from && order.indexOf(from) > order.indexOf(e.model as string))
            late.push(`${e.model as string} before ${from}`);
        }
      }
      return { pass: late.length === 0, seen: late[0] ?? `ran ${order.join(', then ')}` };
    },
  },
  {
    rule: 'LVL-01',
    slice: 'levels',
    step: 9,
    looks: 'the levels the worker built',
    test(o) {
      const e = worker(o, 'levels')[0];
      if (!e) return null;
      const seconds = (e.levels as { seconds: number }[]).map((l) => l.seconds);
      return {
        pass: seconds.join() === '10,60,600,3600',
        seen: `buckets of ${seconds.join(', ')} s`,
      };
    },
  },
  {
    rule: 'JOB-07',
    slice: 'jobs',
    step: 10,
    looks: 'the worker’s progress lines: each names a stage and none goes backwards',
    test(o) {
      const all = lines(o);
      if (!all.some((l) => l.result)) return null;
      const progress = all.filter((l) => l.progress !== undefined);
      const rising = progress.every((l, i) => i === 0 || progress[i - 1]!.progress! <= l.progress!);
      const stages = [...new Set(progress.map((l) => l.stage ?? '?'))];
      return {
        pass: rising && !stages.includes('?') && stages.length > 1,
        seen: `${progress.length} lines; stages ${stages.join(', ')}`,
      };
    },
  },
  {
    rule: 'IMP-10',
    slice: 'import',
    step: 10,
    looks: 'the rows set aside, and how the job ended',
    test(o) {
      const set = worker(o, 'quarantine')[0];
      const status = o.job?.status;
      if (!set || !status || ['accepted', 'queued', 'running'].includes(status)) return null;
      return {
        pass: status === 'successful',
        seen: `${set.rows as number} quarantined at build; job ${status}`,
      };
    },
  },
  {
    rule: 'JOB-09',
    slice: 'jobs',
    step: 11,
    looks: 'the model outcomes, the job and the dataset’s status once the client reloads it',
    test(o) {
      const outcomes = lines(o).find((l) => l.result)?.result?.outcomes;
      if (!outcomes || !o.client.datasetStatus || !o.job) return null;
      const ok = outcomes.every((m) => m.outcome === 'ok');
      return {
        pass: ok && o.job.status === 'successful' && o.client.datasetStatus === 'ready',
        seen: `models ${outcomes.map((m) => m.outcome).join(', ')}; job ${o.job.status}; dataset ${o.client.datasetStatus}`,
      };
    },
  },
  {
    rule: 'IMP-18',
    slice: 'import',
    step: 11,
    looks: 'the climatology parameters the dataset now offers',
    test(o) {
      const names = Object.keys(o.client.queryables?.properties ?? {});
      if (names.length === 0) return null;
      const clim = names.filter((n) => n.startsWith('climatology__'));
      const values = clim.filter((n) => !n.endsWith('_anomaly'));
      return {
        pass: values.length > 0 && values.every((n) => clim.includes(`${n}_anomaly`)),
        seen: clim.join(', ') || 'none',
      };
    },
  },
  {
    rule: 'OBS-10',
    slice: 'observations',
    step: 11,
    looks: 'the client’s first data request, against what the panels declared',
    test(o) {
      const e = http(o, /^\/collections\/observations[^/]*\/items$/)[0];
      if (!e || o.client.needs.length === 0) return null;
      const query = new URLSearchParams(e.query as string);
      const asked = query.get('properties') ?? '';
      return {
        pass:
          asked === [...o.client.needs].sort().join(',') &&
          query.get('f') === 'arrow' &&
          query.get('limit') === '200000',
        seen: `properties ${asked}; f ${query.get('f')}; limit ${query.get('limit')}`,
      };
    },
  },
  {
    rule: 'LVL-08',
    slice: 'levels',
    step: 11,
    looks: 'the collection that request read, for the window and the number of packs',
    test: (o) => collectionChosen(o),
  },
  {
    rule: 'OBS-08',
    slice: 'observations',
    step: 11,
    looks: 'the media type of the answer',
    test(o) {
      const e = http(o, /^\/collections\/observations[^/]*\/items$/)[0];
      if (!e) return null;
      const type = headers(e)['content-type'] ?? 'missing';
      return { pass: type.startsWith('application/vnd.apache.arrow.stream'), seen: type };
    },
  },
  {
    rule: 'OBS-04',
    slice: 'observations',
    step: 11,
    looks: 'the rows returned for a window over the whole trip, against the rows stored',
    test(o) {
      const packs = worker(o, 'packs')[0];
      const { window, span, matched, filtered } = o.client;
      // Only a window that is exactly the trip, unfiltered, must return every stored row.
      if (!packs || !window || !span || matched === null || filtered) return null;
      if (window[0] !== span[0] || window[1] !== span[1]) return null;
      const stored = packs.rows as number;
      return {
        pass: matched === stored,
        seen: `${count(matched)} returned, ${count(stored)} stored`,
      };
    },
  },
  {
    rule: 'JOB-03',
    slice: 'jobs',
    step: at('model-register'),
    looks: 'the answer to a registration sent with a browser’s Origin header',
    test(o) {
      const r = o.facts.refused;
      if (!r) return null;
      return {
        pass: r.status === 403 && r.code === 'CommandLineOnly',
        seen: `${r.status} ${r.code}`,
      };
    },
  },
  {
    rule: 'MOD-11',
    slice: 'models',
    step: at('model-register'),
    looks: 'the checks the registration reported, their order, and what it recorded',
    test(o) {
      const r = o.facts.registration;
      if (!r) return null;
      const names = r.checks.map((c) => c.check);
      const failed = r.checks.filter((c) => !c.ok).map((c) => c.check);
      return {
        pass:
          r.ok && names.join('|') === REGISTRATION_CHECKS.join('|') && r.entry?.state === 'active',
        seen: failed.length
          ? `failed: ${failed.join(', ')}`
          : `${names.length} checks passed, ending with ${names.at(-1)}; entry ${r.entry?.state ?? 'missing'}`,
      };
    },
  },
  {
    rule: 'MOD-17',
    slice: 'models',
    step: at('model-register'),
    looks: 'the datasets the registration reported as stale, against the model’s input',
    test(o) {
      const r = o.facts.registration;
      const parameters = Object.keys(o.client.queryables?.properties ?? {});
      if (!r?.stale || !o.facts.dataset || parameters.length === 0) return null;
      // The model takes the heading, and the trip has one: it must be reported.
      return {
        pass: parameters.includes('heading') && r.stale.includes(o.facts.dataset),
        seen: `stale: ${r.stale.join(', ') || 'none'}`,
      };
    },
  },
  {
    rule: 'CAT-11',
    slice: 'catalogue',
    step: at('model-stale'),
    looks: 'the flag in the catalogue the client reloaded, and whether any build started',
    test(o) {
      if (o.facts.flagged === null) return null;
      const builds = o.events.filter((e) => e.kind === 'job' && e.step <= at('model-stale'));
      return {
        pass: o.facts.flagged && builds.length === 0,
        seen: `stale ${String(o.facts.flagged)}; ${builds.length} job messages before the analyst asked`,
      };
    },
  },
  {
    rule: 'CAT-10',
    slice: 'catalogue',
    step: at('model-read'),
    looks: 'the files the worker read for the rebuild, against the trip’s source files',
    test(o) {
      const read = worker(o, 'file').map((e) => e.sha256 as string);
      if (read.length === 0 || o.client.sourceHashes.length === 0) return null;
      const same = [...read].sort().join() === [...o.client.sourceHashes].sort().join();
      return {
        pass: same,
        seen: `${read.length} files read and hashed; ${same ? 'the same' : 'NOT the same'} as the ${o.client.sourceHashes.length} imported`,
      };
    },
  },
  {
    rule: 'MOD-16',
    slice: 'models',
    step: at('model-run'),
    looks: 'the models that ran in the rebuild, against the registry’s active ones',
    test(o) {
      const ran = [...new Set(worker(o, 'model-chunk').map((e) => e.model as string))];
      if (ran.length === 0 || o.facts.registry.length === 0) return null;
      return {
        pass:
          [...ran].sort().join() === [...o.facts.registry].sort().join() &&
          ran.includes('turn_rate'),
        seen: `ran ${ran.join(', ')}; registry holds ${o.facts.registry.join(', ')}`,
      };
    },
  },
  {
    rule: 'MOD-09',
    slice: 'models',
    step: at('model-store'),
    looks: 'the outcome the worker returned for each model',
    test(o) {
      const outcomes = lines(o).find((l) => l.result)?.result?.outcomes;
      if (!outcomes) return null;
      return {
        pass: outcomes.length > 0 && outcomes.every((m) => m.outcome === 'ok'),
        seen: outcomes.map((m) => `${m.name} ${m.outcome}`).join(', '),
      };
    },
  },
  {
    rule: 'MOD-04',
    slice: 'models',
    step: at('model-seen'),
    looks: 'the names of the new parameters the trip now offers',
    test(o) {
      const names = Object.keys(o.client.queryables?.properties ?? {});
      if (o.facts.cleared === null || names.length === 0) return null;
      const own = names.filter((n) => n.startsWith('turn_rate'));
      return {
        pass: own.sort().join() === 'turn_rate__manoeuvre,turn_rate__rate',
        seen: own.join(', ') || 'none',
      };
    },
  },
  {
    rule: 'MOD-17',
    slice: 'models',
    step: at('model-seen'),
    looks: 'the flag in the catalogue once the trip is built with the registry as it stands',
    test(o) {
      if (o.facts.cleared === null) return null;
      return { pass: o.facts.cleared, seen: `stale ${String(!o.facts.cleared)}` };
    },
  },
  {
    rule: 'MOD-10',
    slice: 'models',
    step: at('hang-register'),
    looks: 'the worker’s last beat before the service gave up, and how long the service waited',
    test(o) {
      const waited = o.facts.registrationSeconds;
      const first = o.events.filter((e) => e.kind === 'pipe' && e.step === at('hang-register'));
      const beats = first.map((e) => e.line as Beat).filter((l) => l.beat !== undefined);
      const last = beats.at(-1);
      if (waited === null || !last) return null;
      return {
        pass: last.beat === 'bad_hang' && last.phase === 'start' && waited >= o.facts.hangSeconds,
        seen: `last beat: ${last.beat} ${last.phase}; answered after ${waited.toFixed(1)} s (limit ${o.facts.hangSeconds} s)`,
      };
    },
  },
  {
    rule: 'JOB-11',
    slice: 'jobs',
    step: at('hang-kill'),
    looks: 'the second job the service gave a worker, and the outcome recorded for the model',
    test(o) {
      const sent = o.events.filter((e) => e.kind === 'pipe' && e.direction === 'to-worker');
      const again = sent[1]?.line as { exclude?: string[] } | undefined;
      const outcome = lines(o)
        .find((l) => l.result)
        ?.result?.outcomes.find((m) => m.name === 'bad_hang');
      if (!again || !outcome) return null;
      const ended = o.events.some((e) => e.source === 'page' && e.kind === 'host');
      return {
        pass:
          ended &&
          (again.exclude ?? []).includes('bad_hang') &&
          outcome.outcome === 'failed' &&
          /made no progress .*\(hung\)/.test(outcome.message ?? ''),
        seen: `worker ${ended ? 'ended' : 'NOT ended'}; second run without ${(again.exclude ?? []).join(', ') || 'nothing'}; ${outcome.outcome}: ${outcome.message ?? ''}`,
      };
    },
  },
  {
    rule: 'MOD-11',
    slice: 'models',
    step: at('hang-refused'),
    looks: 'the registration’s answer, and the registry afterwards',
    test(o) {
      const r = o.facts.registration;
      if (!r || o.facts.registry.length === 0) return null;
      const failed = r.checks.filter((c) => !c.ok).map((c) => c.check);
      return {
        pass:
          !r.ok &&
          failed.join() === 'trial run' &&
          r.entry === undefined &&
          !o.facts.registry.includes('bad_hang'),
        seen: `ok ${String(r.ok)}; failed: ${failed.join(', ') || 'none'}; registry holds ${o.facts.registry.join(', ')}`,
      };
    },
  },
  {
    rule: 'LVL-08',
    slice: 'levels',
    step: at('query-window'),
    looks: 'the collection the request for the narrowed window read',
    test: (o) => collectionChosen(o, at('query-window')),
  },
  {
    rule: 'OBS-01',
    slice: 'observations',
    step: at('query-filter'),
    looks: 'how the filtered request was sent, against the expression the view’s chips make',
    test(o) {
      const e = observations(o)
        .filter((x) => x.step === at('query-filter'))
        .at(-1);
      if (!e || !o.client.cql2) return null;
      const request = e.request as { body: string | null };
      const query = new URLSearchParams(e.query as string);
      let sent: unknown = null;
      try {
        sent = JSON.parse(request.body ?? 'null');
      } catch {
        /* judged below */
      }
      return {
        pass:
          e.method === 'POST' &&
          query.get('filter-lang') === 'cql2-json' &&
          JSON.stringify(sent) === JSON.stringify(o.client.cql2),
        seen: `${e.method as string}, filter-lang ${query.get('filter-lang') ?? 'missing'}, body ${request.body ?? 'missing'}`,
      };
    },
  },
  {
    rule: 'OBS-04',
    slice: 'observations',
    step: at('query-proof'),
    looks:
      'the rows the service told the client are in the narrowed window, against a count made on the file',
    test(o) {
      const matched = o.facts.matched.window;
      if (matched === null || !o.facts.proof) return null;
      return {
        pass: matched === o.facts.proof.inWindow,
        seen: `service ${count(matched)}, file ${count(o.facts.proof.inWindow)}`,
      };
    },
  },
  {
    rule: 'OBS-05',
    slice: 'observations',
    step: at('query-proof'),
    looks:
      'the rows the service told the client matched the filter, against a count made on the file',
    test(o) {
      const matched = o.facts.matched.filter;
      if (matched === null || !o.facts.proof) return null;
      return {
        pass: matched === o.facts.proof.count,
        seen: `service ${count(matched)}, file ${count(o.facts.proof.count)}`,
      };
    },
  },
  {
    rule: 'REF-08',
    slice: 'reference-data',
    step: at('query-map'),
    looks: 'the answer to the map’s request: its kind, its ranges and where its grid starts',
    test(o) {
      const e = http(o, '/collections/climatology/cube').at(-1);
      const doc = body<Grid>(e);
      if (!e || !doc) return null;
      const west = Number((new URLSearchParams(e.query as string).get('bbox') ?? '').split(',')[0]);
      const ranges = Object.keys(doc.ranges ?? {});
      const x = doc.domain?.axes.x.values ?? [];
      return {
        pass:
          doc.domain?.domainType === 'Grid' &&
          ranges.join() === 'temperature' &&
          x[0] === Math.floor(west) + 0.5 &&
          x.every((v, i) => i === 0 || v - x[i - 1]! === 1),
        seen: `${doc.domain?.domainType ?? 'no domain'}; ranges ${ranges.join(', ')}; x from ${x[0]} in steps of 1 (west ${west})`,
      };
    },
  },
  {
    rule: 'WSP-13',
    slice: 'workspace',
    step: at('store-favourite'),
    looks: 'the favourite as the browser holds it, against the context’s chips when it was saved',
    test(o) {
      const { favourite, chips } = o.facts.kept;
      if (!favourite || chips === null) return null;
      return {
        pass: favourite.name.length > 0 && JSON.stringify(favourite.filters) === chips,
        seen: `“${favourite.name}” holds ${favourite.filters.map((f) => f.label).join(' AND ')}; the context had ${(JSON.parse(chips) as { label: string }[]).map((f) => f.label).join(' AND ')}`,
      };
    },
  },
  {
    rule: 'WSP-14',
    slice: 'workspace',
    step: at('store-favourite'),
    looks: 'where the favourite was written, and what was sent to the service after that write',
    test(o) {
      const here = o.events.filter((e) => e.step === at('store-favourite'));
      const put = here.find(
        (e) => e.source === 'storage' && e.kind === 'put' && e.store === 'savedQueries',
      );
      if (!put || !o.facts.kept.favourite) return null;
      const after = here.filter((e) => e.kind === 'http' && e.time > put.time);
      return {
        pass: after.length === 0,
        seen: `written to the browser’s ${put.store as string} store; ${after.length} request(s) to the service followed`,
      };
    },
  },
  {
    rule: 'WSP-12',
    slice: 'workspace',
    step: at('store-layout'),
    looks: 'the analyst’s layout as the browser holds it, against the view when it was saved',
    test(o) {
      const { layout, layoutView } = o.facts.kept;
      if (!layout || layoutView === null) return null;
      const same = JSON.stringify(layout.view) === layoutView;
      return {
        pass: same && layout.readOnly === false,
        seen: `“${layout.name}” ${same ? 'holds the whole view' : 'differs from the view'}, ${layout.readOnly ? 'read-only' : 'the analyst’s own'}`,
      };
    },
  },
  {
    rule: 'WSP-14',
    slice: 'workspace',
    step: at('store-restart'),
    looks: 'the view after the client started again, against the view the analyst left',
    test(o) {
      const { left, restart, favourite, layout } = o.facts.kept;
      if (left === null || !restart || !favourite || !layout) return null;
      const offered =
        restart.queries.includes(favourite.name) && restart.presets.includes(layout.name);
      return {
        pass: restart.view === left && offered,
        seen: `the view is ${restart.view === left ? 'the same' : 'different'}; offered ${[...restart.queries, ...restart.presets].join(', ') || 'nothing'}`,
      };
    },
  },
  {
    rule: 'WSP-13',
    slice: 'workspace',
    step: at('store-load'),
    looks: 'the context’s chips after the favourite was loaded, against the favourite',
    test(o) {
      const { loaded, favourite, matched } = o.facts.kept;
      if (!loaded || !favourite) return null;
      const saved = favourite.filters.map(({ id: _id, ...rest }) => rest);
      const fresh = loaded.ids.every((id) => !favourite.filters.some((f) => f.id === id));
      return {
        pass: loaded.chips === JSON.stringify(saved) && fresh && loaded.matched === matched,
        seen: `${loaded.ids.length} chip(s), ${loaded.chips === JSON.stringify(saved) ? 'equal to the saved ones' : 'not the saved ones'}, ${fresh ? 'under new ids' : 'under the saved ids'}; ${loaded.matched === null ? 'no' : count(loaded.matched)} rows matched, ${matched === null ? 'no' : count(matched)} before`,
      };
    },
  },
];

export interface Result {
  check: Check;
  outcome: Outcome | null;
}

export const processOf = (c: Check): ProcessId => STEPS[c.step]!.process;
export const keyOf = (c: Check) => `${c.rule}@${c.step}`;

/** Judge the checks of one process whose steps the reader has reached. */
export async function judge(o: Observed, process: ProcessId, visited: number[]): Promise<Result[]> {
  const out: Result[] = [];
  for (const check of CHECKS.filter((c) => processOf(c) === process && visited.includes(c.step))) {
    let outcome: Outcome | null;
    try {
      outcome = await check.test(o);
    } catch (e) {
      outcome = { pass: false, seen: `the check itself failed: ${String(e)}` };
    }
    out.push({ check, outcome });
  }
  return out;
}

/** Where a rule's text is on the project site, from the verification page. */
export const ruleLink = (c: Check) => `../docs/spec/${c.slice}/README.html#${c.rule}`;
