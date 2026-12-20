/**
 * Inspectors for the two binary stores: an SQLite file (the catalogue, a dataset) and a
 * NetCDF file (climatology). Both read only the service's inspect routes, which open the
 * files read-only.
 */
import { useEffect, useRef, useState } from 'react';
import type { VerifyHost } from '../host';
import { netcdf, sql, type NetcdfDoc, type SqlResult } from './backend';
import { useTour, useVisible } from './state';
import { useLoad } from './useLoad';

interface At {
  host: VerifyHost;
  root: string;
  path: string;
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
const cell = (v: unknown) =>
  v === null
    ? '∅'
    : typeof v === 'object'
      ? `${(v as { bytes: number }).bytes} bytes`
      : typeof v === 'number' && !Number.isInteger(v)
        ? String(Number(v.toPrecision(10)))
        : String(v);

function Grid({ result }: { result: SqlResult }) {
  return (
    <div className="ve-grid">
      <table className="ve-facts" data-testid="sql-result">
        <thead>
          <tr>
            {result.columns.map((c, i) => (
              <th key={i}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{cell(v).slice(0, 80)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {result.truncated && <p className="ve-hint">More rows match; only the first are shown.</p>}
    </div>
  );
}

interface TableInfo {
  type: string;
  name: string;
  schema: string | null;
  rows: number | null;
}

async function describeFile({ host, root, path }: At): Promise<TableInfo[]> {
  const listed = await sql(
    host,
    root,
    path,
    "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type DESC, name",
  );
  const found = listed.rows as [string, string, string | null][];
  // Every table is counted by one statement, so the counts are of one moment.
  const tables = found.filter(([type]) => type === 'table').map(([, name]) => name);
  const counts = tables.length
    ? ((
        await sql(
          host,
          root,
          path,
          `SELECT ${tables.map((t) => `(SELECT count(*) FROM ${quoted(t)})`).join(', ')}`,
        )
      ).rows[0] as number[])
    : [];
  return found.map(([type, name, schema]) => ({
    type,
    name,
    schema,
    rows: type === 'table' ? (counts[tables.indexOf(name)] ?? null) : null,
  }));
}

/** A value that follows `value` once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function SqliteView(at: At & { sql?: string | null }) {
  // The file changes while it is open (a job row, a catalogue row, a build's
  // annotations), and not only as the tour moves on: count again at each step, after
  // each burst of messages (reading the file sends none), and whenever Run is pressed.
  const step = useTour((s) => s.step);
  const heard = useSettled(
    useTour((s) => s.events.length),
    300,
  );
  const [asked, setAsked] = useState(0);
  const tables = useLoad(
    () => describeFile(at),
    `sqlite:${at.root}:${at.path}:${step}:${heard}:${asked}`,
    `${at.root}:${at.path}`,
  );
  const [draft, setDraft] = useState('');
  const [statement, setStatement] = useState('');
  const result = useLoad<SqlResult>(
    statement ? () => sql(at.host, at.root, at.path, statement) : null,
    `sql:${at.root}:${at.path}:${statement}:${step}:${asked}`,
    `${at.root}:${at.path}:${statement}`,
  );
  const run = (text: string) => {
    setDraft(text);
    setStatement(text.trim());
    setAsked((n) => n + 1);
  };
  // A statement the tour asked for is run as if the reader had typed it.
  const wanted = at.sql ?? null;
  useEffect(() => {
    if (wanted) run(wanted);
  }, [wanted]);
  const picked = tables.value?.find(
    (t) => statement === `SELECT * FROM ${quoted(t.name)} LIMIT 20`,
  );
  return (
    <div data-testid="sqlite">
      <p className="ve-meta">SQLite file, opened read-only. Press a table to see its first rows.</p>
      {tables.error && <p className="ve-bad">{tables.error}</p>}
      <table className="ve-facts">
        <thead>
          <tr>
            <th>Table or index</th>
            <th>Rows</th>
          </tr>
        </thead>
        <tbody>
          {(tables.value ?? []).map((t) => (
            <tr key={t.name}>
              <td>
                {t.type === 'table' ? (
                  <button
                    type="button"
                    className="ve-open"
                    onClick={() => run(`SELECT * FROM ${quoted(t.name)} LIMIT 20`)}
                  >
                    {t.name}
                  </button>
                ) : (
                  `${t.name} (${t.type})`
                )}
              </td>
              <td data-rows-of={t.name}>{t.rows?.toLocaleString('en-GB') ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {picked?.schema && <pre className="ve-source">{picked.schema}</pre>}
      <form
        className="ve-sql"
        onSubmit={(e) => {
          e.preventDefault();
          run(draft);
        }}
      >
        <textarea
          aria-label="SQL"
          rows={2}
          value={draft}
          placeholder="One read-only statement, for example SELECT count(*) FROM …"
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" disabled={!draft.trim()}>
          Run
        </button>
      </form>
      {result.error && <p className="ve-bad">Refused: {result.error}</p>}
      {result.value && <Grid result={result.value} />}
    </div>
  );
}

/** Dark blue through green to yellow, for a value between 0 and 1. */
function colour(t: number): string {
  const stops = [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ] as const;
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
  const a = stops[Math.floor(x)]!;
  const b = stops[Math.floor(x) + 1]!;
  const f = x - Math.floor(x);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i]! - v) * f)).join(',')})`;
}

const nearest = (axis: number[], v: number) =>
  axis.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(axis[best]! - v) ? i : best), 0);

type Slice = NonNullable<NetcdfDoc['slice']>;

function HeatMap({ slice, mark }: { slice: Slice; mark: { x: number; y: number } | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const grid = (slice.shape.length === 2 ? slice.values : [slice.values]) as (number | null)[][];
  const [rowDim, colDim] =
    slice.dimensions.length === 2 ? slice.dimensions : ['', slice.dimensions[0] ?? ''];
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const finite = grid
    .flat()
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const rowAxis = slice.coordinates[rowDim!];
  const colAxis = slice.coordinates[colDim!];
  // North at the top when the rows are latitudes running south to north.
  const flip = !!rowAxis && rowAxis.length > 1 && rowAxis[0]! < rowAxis.at(-1)!;
  const rowAt = (y: number) => (flip ? rows - 1 - y : y);
  const marked =
    mark && rowAxis && colAxis
      ? { r: nearest(rowAxis, mark.y), c: nearest(colAxis, mark.x) }
      : null;
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const v = grid[rowAt(y)]![x];
        ctx.fillStyle =
          typeof v === 'number' && Number.isFinite(v)
            ? colour((v - min) / (max - min || 1))
            : '#ddd';
        ctx.fillRect(x, y, 1, 1);
      }
    if (marked) {
      ctx.fillStyle = '#ff2d55';
      ctx.fillRect(marked.c, rowAt(marked.r), 1, 1);
    }
  });
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(cols - 1, Math.floor(((e.clientX - box.left) / box.width) * cols));
    const r = rowAt(Math.min(rows - 1, Math.floor(((e.clientY - box.top) / box.height) * rows)));
    const v = grid[r]![x];
    setPicked(
      `${rowDim} ${rowAxis?.[r] ?? r}, ${colDim} ${colAxis?.[x] ?? x}: ${typeof v === 'number' ? v.toFixed(3) : 'no value'}`,
    );
  };
  return (
    <>
      <canvas
        ref={canvas}
        width={cols}
        height={rows}
        className="ve-heat"
        data-testid="heat-map"
        onClick={pick}
      />
      <p className="ve-meta">
        {rows} × {cols} cells · {min.toFixed(2)} (dark) to {max.toFixed(2)} (yellow)
        {marked && ' · the red cell is the one the build read for this trip'}
        <br />
        {picked ?? 'Press a cell to read its value.'}
      </p>
    </>
  );
}

/** The climatology cell the build worker asked for, from its own request in the trace. */
function useBuildCell(): { x: number; y: number } | null {
  const cube = useVisible().find(
    (e) =>
      e.kind === 'http' &&
      e.path === '/collections/climatology/cube' &&
      (e.request as { headers: Record<string, string> }).headers.origin === undefined,
  );
  try {
    const body = JSON.parse((cube?.response as { body: string }).body) as {
      domain: { axes: { x: { values: number[] }; y: { values: number[] } } };
    };
    return { x: body.domain.axes.x.values[0]!, y: body.domain.axes.y.values[0]! };
  } catch {
    return null;
  }
}

export function NetcdfView(at: At) {
  const meta = useLoad(() => netcdf(at.host, at.root, at.path), `nc:${at.root}:${at.path}`);
  const [variable, setVariable] = useState<string | null>(null);
  const [index, setIndex] = useState<Record<string, number>>({});
  const fields = (meta.value?.variables ?? []).filter((v) => v.dimensions.length >= 2);
  const chosen = fields.find((v) => v.name === variable) ?? fields[0];
  // Every dimension but the last two is fixed at one index, so that a plane is left.
  const fixed = chosen ? chosen.dimensions.slice(0, -2) : [];
  const at0 = Object.fromEntries(fixed.map((d) => [d, index[d] ?? 0]));
  const plane = useLoad(
    chosen ? () => netcdf(at.host, at.root, at.path, chosen.name, at0) : null,
    `plane:${at.root}:${at.path}:${chosen?.name}:${JSON.stringify(at0)}`,
  );
  const mark = useBuildCell();
  if (meta.error) return <p className="ve-bad">{meta.error}</p>;
  if (!meta.value) return <p className="ve-empty">Reading the file…</p>;
  const doc = meta.value;
  return (
    <div data-testid="netcdf">
      <p className="ve-meta">
        NetCDF file · {doc.size.toLocaleString('en-GB')} bytes ·{' '}
        {Object.entries(doc.dimensions)
          .map(([d, n]) => `${d} ${n}`)
          .join(' · ')}
        {typeof doc.attributes.title === 'string' && (
          <>
            <br />
            {doc.attributes.title}
          </>
        )}
      </p>
      <table className="ve-facts">
        <thead>
          <tr>
            <th>Variable</th>
            <th>Dimensions</th>
            <th>Type</th>
            <th>Units</th>
          </tr>
        </thead>
        <tbody>
          {doc.variables.map((v) => (
            <tr key={v.name}>
              <td>{v.name}</td>
              <td>{v.dimensions.map((d, i) => `${d} ${v.shape[i]}`).join(' × ')}</td>
              <td>{v.dtype}</td>
              <td>{String(v.attributes.units ?? '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {chosen && (
        <div className="ve-crumbs">
          <select
            aria-label="Variable"
            value={chosen.name}
            onChange={(e) => setVariable(e.target.value)}
          >
            {fields.map((v) => (
              <option key={v.name}>{v.name}</option>
            ))}
          </select>
          {fixed.map((d) => (
            <label key={d}>
              {d}{' '}
              <select
                aria-label={d}
                value={at0[d]}
                onChange={(e) => setIndex({ ...index, [d]: Number(e.target.value) })}
              >
                {[...Array(doc.dimensions[d] ?? 0).keys()].map((i) => (
                  <option key={i} value={i}>
                    {i + 1} of {doc.dimensions[d]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {plane.error && <p className="ve-bad">{plane.error}</p>}
      {plane.value?.slice && <HeatMap slice={plane.value.slice} mark={mark} />}
    </div>
  );
}
