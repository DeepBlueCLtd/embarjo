/**
 * The Arrow inspector: each Arrow answer the client received, decoded into its schema and
 * its rows. Rows are drawn a page at a time, so a large answer costs a tablet no more
 * than a small one.
 */
import { useState } from 'react';
import { PAGE_ROWS, pageRows, pageStart, requestLine, tableOf, type ArrowCapture } from './arrow';
import { openInspector, useTour } from './state';
import { place, PROCESSES, STEPS } from './steps';

const n = (v: number) => v.toLocaleString('en-GB');
const plural = (v: number, one: string) => `${n(v)} ${one}${v === 1 ? '' : 's'}`;

/** A step as a reader knows it: its process and its place in it. */
const where = (step: number) => {
  const process = PROCESSES.find((p) => p.id === STEPS[step]?.process);
  return process ? `${process.title}, step ${place(step).index}` : `step ${step}`;
};

const summary = (c: ArrowCapture) =>
  c.error
    ? 'could not be read as Arrow'
    : `${plural(c.rows, 'row')} × ${plural(c.fields.length, 'column')}`;

function Rows({ capture, row }: { capture: ArrowCapture; row: number }) {
  const table = tableOf(capture.id);
  const [draft, setDraft] = useState('');
  if (!table)
    return (
      <p className="ve-hint" data-testid="arrow-released">
        The rows of this answer are no longer held, to save memory: only the newest answers are kept
        in full. Its schema and counts above are as they were received.
      </p>
    );
  if (capture.rows === 0) return <p className="ve-empty">The answer holds no rows.</p>;
  const start = pageStart(row, capture.rows);
  const rows = pageRows(table, start);
  const last = pageStart(capture.rows - 1, capture.rows);
  const go = (to: number) =>
    openInspector({ tab: 'arrow', id: capture.id, row: pageStart(to, capture.rows) });
  return (
    <>
      <form
        className="ve-pager"
        onSubmit={(e) => {
          e.preventDefault();
          const wanted = Number(draft);
          if (draft.trim() && Number.isFinite(wanted)) go(wanted - 1);
          setDraft('');
        }}
      >
        <button type="button" disabled={start === 0} onClick={() => go(0)}>
          First
        </button>
        <button type="button" disabled={start === 0} onClick={() => go(start - PAGE_ROWS)}>
          Previous
        </button>
        <span data-testid="arrow-range">
          Rows {n(start + 1)} to {n(start + rows.length)} of {n(capture.rows)}
        </span>
        <button type="button" disabled={start >= last} onClick={() => go(start + PAGE_ROWS)}>
          Next
        </button>
        <button type="button" disabled={start >= last} onClick={() => go(last)}>
          Last
        </button>
        <input
          aria-label="Go to row"
          inputMode="numeric"
          placeholder="Go to row"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </form>
      <div className="ve-grid ve-arrow-rows">
        <table className="ve-facts" data-testid="arrow-rows">
          <thead>
            <tr>
              <th>#</th>
              {capture.fields.map((f) => (
                <th key={f.name}>
                  {f.name}
                  <small>{f.type}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={start + i}>
                <td className="ve-rownum">{n(start + i + 1)}</td>
                {r.map((v, j) => (
                  <td key={j} className={v === '∅' ? 've-null' : undefined} title={v}>
                    {v.length > 60 ? `${v.slice(0, 60)}…` : v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ve-hint">Times are UTC. ∅ marks a missing value.</p>
    </>
  );
}

export function ArrowView({ id, row }: { id: string | null; row: number }) {
  const captures = useTour((s) => s.arrow);
  if (captures.length === 0)
    return (
      <p className="ve-empty">
        The client asks for rows as Apache Arrow, a compact binary table. Each such answer is listed
        here and decoded once the tour reaches a query (the last step of the import).
      </p>
    );
  const capture = captures.find((c) => c.id === id) ?? captures.at(-1)!;
  const params = [...new URLSearchParams(capture.query)];
  return (
    <div data-testid="arrow">
      <div className="ve-crumbs">
        <select
          aria-label="Arrow answer"
          value={capture.id}
          onChange={(e) => openInspector({ tab: 'arrow', id: e.target.value })}
        >
          {[...captures].reverse().map((c) => (
            <option key={c.id} value={c.id}>
              {c.time.slice(11, 19)} · {where(c.step)} · {requestLine(c)} · {summary(c)}
            </option>
          ))}
        </select>
      </div>
      <p className="ve-meta" data-testid="arrow-meta">
        {n(capture.bytes)} bytes · {n(capture.batches)} record{' '}
        {capture.batches === 1 ? 'batch' : 'batches'} · {summary(capture)}
        {Object.entries(capture.headers).map(([k, v]) => ` · ${k}: ${v}`)}
        <br />
        {capture.method} <code>{capture.path}</code> → {capture.status}
      </p>
      <details className="ve-params">
        <summary>The request’s {plural(params.length, 'parameter')}</summary>
        <table className="ve-facts">
          <tbody>
            {params.map(([k, v]) => (
              <tr key={k}>
                <th>{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {capture.error ? (
        <p className="ve-bad">The bytes could not be read as an Arrow stream: {capture.error}</p>
      ) : (
        <>
          <details className="ve-params">
            <summary>Schema: {plural(capture.fields.length, 'column')}</summary>
            <table className="ve-facts" data-testid="arrow-schema">
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Type</th>
                  <th>Missing values</th>
                </tr>
              </thead>
              <tbody>
                {capture.fields.map((f) => (
                  <tr key={f.name}>
                    <td>{f.name}</td>
                    <td>{f.type}</td>
                    <td>{f.nulls ? n(f.nulls) : f.nullable ? 'none' : 'not allowed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <Rows key={capture.id} capture={capture} row={row} />
        </>
      )}
    </div>
  );
}

/** Beside the narration: the Arrow answers received on the step the reader is on. */
export function ArrowHere() {
  const step = useTour((s) => s.step);
  const here = useTour((s) => s.arrow).filter((c) => c.step === step);
  if (here.length === 0) return null;
  return (
    <p data-testid="arrow-here">
      {here.map((c) => (
        <span key={c.id}>
          <button
            type="button"
            className="ve-open"
            onClick={() => openInspector({ tab: 'arrow', id: c.id })}
          >
            See the {plural(c.rows, 'row')} that came back as Arrow
          </button>{' '}
          ({n(c.bytes)} bytes from {/\/collections\/([^/]+)\//.exec(c.path)?.[1] ?? c.path}).{' '}
        </span>
      ))}
    </p>
  );
}
