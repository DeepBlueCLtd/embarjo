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
import type { LogEvent } from './state';

export interface Observed {
  /** Events up to the reader's step. */
  events: LogEvent[];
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
  result?: { outcomes: { name: string; outcome: string }[] };
}
const lines = (o: Observed) =>
  o.events
    .filter((e) => e.kind === 'pipe' && e.direction === 'from-worker')
    .map((e) => e.line as Progress);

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
    looks: 'the preview: packs in order with files, span and rows; size, free space, warning',
    test(o) {
      const p = o.preview;
      if (!p) return null;
      const whole = p.packs.every((k) => k.files.length > 0 && k.rows >= 0 && 'time_start' in k);
      return {
        pass:
          whole &&
          sorted(p.packs.map((k) => k.id)) &&
          p.estimated_size_bytes > 0 &&
          p.free_disk_bytes > 0 &&
          typeof p.low_disk_warning === 'boolean' &&
          Array.isArray(p.quarantined),
        seen: `packs ${p.packs.map((k) => k.id).join(', ')}; ${p.quarantined.length} quarantined; ${count(p.estimated_size_bytes)} bytes estimated`,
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
      if (!set || !o.preview || !status || ['accepted', 'queued', 'running'].includes(status))
        return null;
      const same = (set.rows as number) === o.preview.quarantined.length;
      return {
        pass: status === 'successful' && same,
        seen: `${set.rows as number} quarantined at build, ${o.preview.quarantined.length} in the preview; job ${status}`,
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
    test(o) {
      const e = http(o, /^\/collections\/observations[^/]*\/items$/)[0];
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
    },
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
];

export interface Result {
  check: Check;
  outcome: Outcome | null;
}

/** Judge every check whose step the reader has reached. */
export async function judge(o: Observed, step: number): Promise<Result[]> {
  const out: Result[] = [];
  for (const check of CHECKS.filter((c) => c.step <= step)) {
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
