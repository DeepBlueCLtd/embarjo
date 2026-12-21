/** What a step observed, as small tables beside the narration. Nothing here is computed
 * by the page: each value comes from a response or a trace event. */
import type { ReactNode } from 'react';
import {
  openInspector,
  useTour,
  useVisible,
  type Facts as Observed,
  type LogEvent,
  type Registration,
} from './state';
import { STEPS } from './steps';

const n = (v: number) => v.toLocaleString('en-GB');
const hms = (iso: string | null) => (iso ? iso.slice(11, 19) : '');

/** Open the dataset file on the rows the pack step counted. */
const datasetRows = (facts: Observed) =>
  openInspector({
    tab: 'files',
    root: 'user',
    path: 'datasets',
    file: `${facts.dataset}.sqlite`,
    line: null,
    sql: facts.stored?.sql ?? null,
  });

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="ve-facts">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const of = (events: LogEvent[], kind: string) => events.filter((e) => e.kind === kind);
const WAITING = <p className="ve-empty">The worker has not reported this stage yet…</p>;

function Checklist({ r }: { r: Registration }) {
  return (
    <Table
      head={['Check', 'Result']}
      rows={r.checks.map((c) => [c.check, c.ok ? 'passed' : `FAILED: ${c.reason ?? ''}`])}
    />
  );
}

const stored = (events: LogEvent[], kind: string, store: string) =>
  events.filter((e) => e.source === 'storage' && e.kind === kind && e.store === store);
const requests = (events: LogEvent[]) => events.filter((e) => e.kind === 'http');
const window10 = (text: string | null) => {
  const view = JSON.parse(text ?? 'null') as {
    contexts: { window: [number, number] | null }[];
    filters: { label: string }[];
  } | null;
  const w = view?.contexts[0]?.window;
  return view
    ? `${w ? `${n(Math.round(w[1] - w[0]))} s window` : 'no window'}, ${view.filters.length ? view.filters.map((f) => f.label).join(' AND ') : 'no filter'}`
    : '';
};

/** What the browser storage process observed on a step. */
function Kept({ id, here }: { id: string; here: LogEvent[] }) {
  const k = useTour((s) => s.facts.kept);
  const open = (store: string, label: string) => (
    <button
      type="button"
      className="ve-open"
      onClick={() => openInspector({ tab: 'storage', store })}
    >
      {label}
    </button>
  );
  if (id === 'store-open' && k.stores)
    return (
      <>
        <Table head={['Store', 'Records']} rows={k.stores.map((s) => [s.name, s.records])} />
        <p data-testid="stores">
          The client read {stored(here, 'getAll', 'presets').length ? 'its' : 'no'} saved layouts
          and favourites and found none. {open('kv', 'Open the database')}
        </p>
      </>
    );
  if (id === 'store-favourite' && k.favourite) {
    const put = stored(here, 'put', 'savedQueries').at(-1);
    const after = put ? requests(here).filter((e) => e.time > put.time).length : null;
    return (
      <p data-testid="favourite">
        Favourite <strong>{k.favourite.name}</strong> holds {k.favourite.filters.length} chip:{' '}
        <code>{k.favourite.filters.map((f) => f.label).join(' AND ')}</code>, which matched{' '}
        {k.matched === null ? '…' : n(k.matched)} rows. Requests to the service after the write:{' '}
        <strong>{after ?? '…'}</strong>. {open('savedQueries', 'Open the record')}
      </p>
    );
  }
  if (id === 'store-layout' && k.layout)
    return (
      <p data-testid="layout">
        Layout <strong>{k.layout.name}</strong> holds a copy of the view: {window10(k.layoutView)}.{' '}
        {open('presets', 'Open the record')}
      </p>
    );
  if (id === 'store-restart' && k.restart)
    return (
      <>
        <Table
          head={['', 'Before closing', 'After starting again']}
          rows={[['View', window10(k.left), window10(k.restart.view)]]}
        />
        <p data-testid="offered">
          Offered favourites: <strong>{k.restart.queries.join(', ') || 'none'}</strong>. Offered
          layouts of the analyst’s own: <strong>{k.restart.presets.join(', ') || 'none'}</strong>.
          The layouts shipped with the app are offered beside them; they are part of the app, not of
          storage. {open('kv', 'Open the saved view')}
        </p>
      </>
    );
  if (id === 'store-load' && k.loaded)
    return (
      <p data-testid="loaded">
        The context now has {k.loaded.ids.length} chip, a copy under a new id. The service reports{' '}
        <strong>{k.loaded.matched === null ? '…' : n(k.loaded.matched)}</strong> rows; before the
        restart the same filter matched {k.matched === null ? '…' : n(k.matched)}.
      </p>
    );
  if (id === 'store-apply' && k.applied)
    return (
      <p data-testid="applied">
        The view is now: <strong>{window10(k.applied.view)}</strong>.{' '}
        {open('presets', 'Open the layout’s record')}
      </p>
    );
  return null;
}

export function Facts() {
  const step = useTour((s) => s.step);
  const facts = useTour((s) => s.facts);
  const events = useVisible();
  const message = (e: LogEvent | undefined, label: string) =>
    e && (
      <button
        type="button"
        className="ve-open"
        onClick={() => openInspector({ tab: 'message', id: e.id })}
      >
        {label}
      </button>
    );

  if (step === 1 && facts.folder)
    return (
      <p>
        Folder <code>{facts.folder}</code> holds {facts.files.length} files.
      </p>
    );
  if (step === 2 && facts.preview) {
    const p = facts.preview;
    return (
      <>
        <Table
          head={['Pack', 'Files', 'From', 'To (UTC)', 'Rows (estimated)']}
          rows={p.packs.map((k) => [
            k.id,
            k.files.length,
            hms(k.time_start),
            hms(k.time_end),
            n(k.estimated_rows),
          ])}
        />
        <p>
          Only the start and end of each file was read; rows are checked by the import. The dataset
          needs about {n(p.estimated_size_bytes)} bytes and {n(p.free_disk_bytes)} are free
          {p.low_disk_warning ? ': low disk warning.' : ', so there is no low disk warning.'}
        </p>
      </>
    );
  }
  if (step === 3 && facts.job)
    return (
      <p data-testid="job">
        Job <code>{facts.job.jobID}</code> for dataset <code>{facts.job.dataset}</code>:{' '}
        <strong>{facts.job.status}</strong>, {facts.job.progress}%, {facts.job.message}
      </p>
    );
  if (step === 4) {
    const sent = events.find((e) => e.kind === 'pipe' && e.direction === 'to-worker');
    if (!sent) return WAITING;
    const line = sent.line as { models: string[]; climatology_version: string; out: string };
    return (
      <p>
        The job names {line.models.length} model(s) ({line.models.join(', ')}), climatology{' '}
        <code>{line.climatology_version}</code> and the file to write.{' '}
        {message(sent, 'Open the line')}
      </p>
    );
  }
  if (step === 5) {
    const read = of(events, 'file');
    const bad = of(events, 'quarantine')[0];
    if (read.length === 0) return WAITING;
    return (
      <>
        <Table
          head={['Pack', 'File', 'Rows', 'SHA-256']}
          rows={read.map((e) => [
            e.pack as string,
            e.name as string,
            n(e.rows as number),
            (e.sha256 as string).slice(0, 12) + '…',
          ])}
        />
        {bad &&
          (bad.first as { file: string; line: number; reason: string }[]).map((q) => (
            <p key={q.file + q.line} className="ve-bad">
              Quarantined: {q.file} line {q.line}: {q.reason}
            </p>
          ))}
      </>
    );
  }
  if (step === 6) {
    const e = of(events, 'packs')[0];
    if (!e) return WAITING;
    const packs = e.packs as { id: string; time_start: string; time_end: string; rows: number }[];
    const file = facts.stored;
    const inFile = (id: string) => file?.packs.find((p) => p.id === id)?.rows;
    return (
      <>
        <Table
          head={['Pack', 'From', 'To (UTC)', 'Rows accepted', 'Rows in the file']}
          rows={packs.map((k) => [
            k.id,
            hms(k.time_start),
            hms(k.time_end),
            n(k.rows),
            file ? n(inFile(k.id) ?? 0) : '…',
          ])}
        />
        <p data-testid="pack-rows">
          {n(e.rows as number)} rows in all.
          {file && (
            <>
              {' '}
              At {n(file.shared)} moments more than one pack has a reading; each is still a row of
              its own.{' '}
              <button type="button" className="ve-open" onClick={() => datasetRows(facts)}>
                Open the rows around the first
              </button>
            </>
          )}
        </p>
      </>
    );
  }
  if (step === 7) {
    const chunks = of(events, 'model-chunk');
    const beats = events.filter(
      (e) => e.kind === 'pipe' && (e.line as { beat?: string }).beat !== undefined,
    );
    if (chunks.length === 0) return WAITING;
    return (
      <>
        <Table
          head={['Model', 'Rows in', 'Outputs', 'Annotations']}
          rows={chunks.map((e) => [
            e.model as string,
            n(e.rows as number),
            Object.keys(e.outputs as object).join(', '),
            e.annotations as number,
          ])}
        />
        <p>
          {chunks.length} chunks (one per model and pack) and {beats.length} beats.
        </p>
      </>
    );
  }
  if (step === 8) {
    const e = of(events, 'climatology')[0];
    const cube = events.find(
      (x) => x.kind === 'http' && x.path === '/collections/climatology/cube',
    );
    if (!e) return WAITING;
    return (
      <p>
        Climatology <code>{e.version as string}</code>, read from <code>{e.url as string}</code>.{' '}
        {message(cube, 'Open the worker’s request')}
      </p>
    );
  }
  if (step === 9) {
    const e = of(events, 'levels')[0];
    if (!e) return WAITING;
    return (
      <Table
        head={['Bucket', 'Buckets']}
        rows={(e.levels as { seconds: number; buckets: number }[]).map((l) => [
          `${l.seconds} s`,
          n(l.buckets),
        ])}
      />
    );
  }
  if (step === 10) {
    const e = of(events, 'stored')[0];
    if (!e) return WAITING;
    return (
      <p data-testid="stored">
        {n(e.rows as number)} rows in {n(e.bytes as number)} bytes. Job status:{' '}
        <strong>{facts.job?.status}</strong>.
      </p>
    );
  }
  const id = STEPS[step]!.id;
  const here = events.filter((e) => e.step === step);
  const pipes = (list: LogEvent[]) => list.filter((e) => e.kind === 'pipe');
  if (id === 'model-script' || id === 'hang-script')
    return facts.registry.length > 0 ? (
      <p>The registry holds {facts.registry.join(', ')}. This script is not among them.</p>
    ) : null;
  if (id === 'model-register' && facts.registration)
    return (
      <>
        {facts.refused && (
          <p>
            Sent as a browser would: <strong>{facts.refused.status}</strong>{' '}
            <code>{facts.refused.code}</code>. Sent as the command-line tool:
          </p>
        )}
        <Checklist r={facts.registration} />
        <p data-testid="registered">
          Recorded as <strong>{facts.registration.entry?.state ?? 'nothing'}</strong>. Datasets now
          stale: {facts.registration.stale?.join(', ') || 'none'}.
        </p>
      </>
    );
  if (id === 'model-stale' && facts.flagged !== null)
    return (
      <p data-testid="flagged">
        The catalogue says the trip is <strong>{facts.flagged ? 'stale' : 'not stale'}</strong>. Job
        messages since the registration: {events.filter((e) => e.kind === 'job').length}.
      </p>
    );
  if (id === 'model-rebuild' && facts.job)
    return (
      <p>
        Job <code>{facts.job.jobID}</code> ({facts.job.processID}):{' '}
        <strong>{facts.job.status}</strong>, {facts.job.progress}%, {facts.job.message}
      </p>
    );
  if (id === 'model-read') {
    const read = of(here, 'file');
    if (read.length === 0) return WAITING;
    return (
      <Table
        head={['Pack', 'File', 'Rows', 'SHA-256']}
        rows={read.map((e) => [
          e.pack as string,
          e.name as string,
          n(e.rows as number),
          (e.sha256 as string).slice(0, 12) + '…',
        ])}
      />
    );
  }
  if (id === 'model-run') {
    const chunks = of(here, 'model-chunk');
    if (chunks.length === 0) return WAITING;
    const models = [...new Set(chunks.map((e) => e.model as string))];
    return (
      <Table
        head={['Model', 'Chunks', 'Rows in', 'Outputs']}
        rows={models.map((m) => {
          const own = chunks.filter((e) => e.model === m);
          return [
            m,
            own.length,
            n(own.reduce((sum, e) => sum + (e.rows as number), 0)),
            Object.keys(own[0]!.outputs as object).join(', '),
          ];
        })}
      />
    );
  }
  if (id === 'model-store') {
    const e = of(here, 'stored')[0];
    if (!e) return WAITING;
    return (
      <p data-testid="rebuilt">
        {n(e.rows as number)} rows in {n(e.bytes as number)} bytes. Job status:{' '}
        <strong>{facts.job?.status}</strong>.
      </p>
    );
  }
  if (id === 'model-seen' && facts.cleared !== null)
    return (
      <p data-testid="cleared">
        The catalogue says the trip is{' '}
        <strong>{facts.cleared ? 'not stale' : 'still stale'}</strong>.
      </p>
    );
  if (id === 'hang-register') {
    const beats = pipes(here)
      .map((e) => e.line as { beat?: string; phase?: string })
      .filter((l) => l.beat !== undefined);
    const last = beats.at(-1);
    if (!facts.registration)
      return (
        <p className="ve-empty">
          Waiting for the service to answer (the hang limit is {facts.hangSeconds} s)…
        </p>
      );
    return (
      <p data-testid="hung">
        The worker’s last beat was{' '}
        <strong>{last ? `${last.beat} ${last.phase}` : 'not seen'}</strong>. The service answered
        after {facts.registrationSeconds?.toFixed(1)} s.
      </p>
    );
  }
  if (id === 'hang-kill') {
    const sent = pipes(here).filter((e) => e.direction === 'to-worker')[0];
    const ended = here.find((e) => e.source === 'page');
    if (!sent) return WAITING;
    const line = sent.line as { models: string[]; exclude: string[] };
    return (
      <p>
        {ended ? 'The page ended the worker’s interpreter and started a fresh one. ' : ''}
        The second trial names {line.models.length} models and leaves out{' '}
        <strong>{line.exclude.join(', ')}</strong>. {message(sent, 'Open the line')}
      </p>
    );
  }
  if (id === 'hang-refused' && facts.registration)
    return (
      <>
        <Checklist r={facts.registration} />
        <p data-testid="refused">
          Registered: <strong>{facts.registration.ok ? 'yes' : 'no'}</strong>. The registry holds{' '}
          {facts.registry.join(', ')}.
        </p>
      </>
    );
  if (id === 'query-proof' && facts.proof)
    return (
      <>
        <pre className="ve-source">{facts.proof.sql}</pre>
        <p data-testid="proof">
          The file holds <strong>{n(facts.proof.count)}</strong> such rows; the service reported{' '}
          <strong>{facts.matched.filter === null ? '…' : n(facts.matched.filter)}</strong>. Without
          the filter the window holds {n(facts.proof.inWindow)}.
        </p>
      </>
    );
  if (id?.startsWith('store-')) return <Kept id={id} here={here} />;
  if (id === 'query-map') {
    const cube = here.find((e) => e.kind === 'http' && e.path === '/collections/climatology/cube');
    return cube ? <p>{message(cube, 'Open the map’s request and its answer')}</p> : null;
  }
  return null;
}
