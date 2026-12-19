/** What a step observed, as small tables beside the narration. Nothing here is computed
 * by the page: each value comes from a response or a trace event. */
import type { ReactNode } from 'react';
import { openInspector, useTour, visible, type LogEvent } from './state';

const n = (v: number) => v.toLocaleString('en-GB');
const hms = (iso: string | null) => (iso ? iso.slice(11, 19) : '');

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

export function Facts() {
  const step = useTour((s) => s.step);
  const facts = useTour((s) => s.facts);
  const all = useTour((s) => s.events);
  const touring = useTour((s) => s.touring);
  const events = visible({ events: all, step, touring });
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
          head={['Pack', 'Files', 'From', 'To (UTC)', 'Rows']}
          rows={p.packs.map((k) => [
            k.id,
            k.files.length,
            hms(k.time_start),
            hms(k.time_end),
            n(k.rows),
          ])}
        />
        <p>
          {p.quarantined.length} row(s) would be quarantined. The dataset needs about{' '}
          {n(p.estimated_size_bytes)} bytes and {n(p.free_disk_bytes)} are free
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
    return (
      <>
        <Table
          head={['Pack', 'From', 'To (UTC)', 'Rows']}
          rows={packs.map((k) => [k.id, hms(k.time_start), hms(k.time_end), n(k.rows)])}
        />
        <p>{n(e.rows as number)} rows in all.</p>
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
  return null;
}
